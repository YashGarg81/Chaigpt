import { sanitizeUntrustedText } from "@/features/context/utils/security";
import { isSafePublicUrl } from "@/features/search/utils/web-search";
import { PROVIDER_POLICIES } from "@/features/tools/utils/provider-policy";
import { buildRealtimeCacheKey, withRealtimeCache } from "../cache";
import { executeGuardedProviderPostJson } from "../http";
import {
  RealtimeProviderError,
  type NormalizedRealtimeResult,
  type RealtimeProviderRequest,
} from "../types";

const TAVILY_HOST = "api.tavily.com";
const TAVILY_CACHE_TTL_SECONDS = 300;

/**
 * Normalizes a URL for deduplication: lowercases hostname, strips default :443 port
 * and fragment (#...), while preserving path and meaningful query parameters.
 * Returns null for malformed URLs.
 */
export function normalizeUrlForDedupe(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    parsed.hostname = parsed.hostname.toLowerCase();
    if (parsed.protocol === "https:" && parsed.port === "443") {
      parsed.port = "";
    }
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return null;
  }
}

export function deduplicateAndFilterSearchResults(
  items: TavilyApiResponse["results"],
  maxResults: number
): NormalizedSearchResultItem[] {
  const seen = new Set<string>();
  const results: NormalizedSearchResultItem[] = [];

  for (const item of items ?? []) {
    if (results.length >= maxResults) break;
    if (!item?.url || !isSafePublicUrl(item.url)) continue;
    const normalized = normalizeUrlForDedupe(item.url);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);

    const domain = new URL(item.url).hostname.toLowerCase();
    results.push({
      title: sanitizeUntrustedText(item.title || domain).slice(0, 160),
      url: item.url,
      domain,
      snippet: sanitizeUntrustedText(item.content || "").slice(0, 500),
      ...(item.published_date ? { publishedDate: String(item.published_date) } : {}),
    });
  }

  return results;
}

export interface TavilySearchInput {
  query: string;
  maxResults?: number;
  searchDepth?: "basic" | "advanced";
  topic?: "general" | "news";
}

export interface NormalizedSearchResultItem {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  publishedDate?: string;
}

export interface NormalizedSearchData {
  query: string;
  results: NormalizedSearchResultItem[];
}

interface TavilyApiResponse {
  query?: string;
  results?: Array<{
    title?: string;
    url?: string;
    content?: string;
    published_date?: string;
  }>;
}

export async function searchWithTavily(
  input: TavilySearchInput,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<NormalizedSearchData>> {
  const apiKey = process.env.TAVILY_API_KEY?.trim();
  if (!apiKey) {
    throw new RealtimeProviderError(
      "AUTH_CONFIG_ERROR",
      "tavily",
      "TAVILY_API_KEY is not configured",
      { transient: false }
    );
  }

  const query = typeof input.query === "string" ? input.query.trim().slice(0, 300) : "";
  if (!query) {
    throw new RealtimeProviderError("INVALID_INPUT", "tavily", "Search query is required", {
      transient: false,
    });
  }

  const maxResults = Math.min(10, Math.max(1, Math.floor(input.maxResults ?? 5)));
  const searchDepth = input.searchDepth === "advanced" ? "advanced" : "basic";
  const topic = input.topic === "news" ? "news" : "general";
  const estimatedCostUsd = searchDepth === "advanced" ? 0.016 : 0.008;

  const cacheKey = buildRealtimeCacheKey("tavily", "search", "public", {
    query,
    maxResults,
    searchDepth,
    topic,
  });

  const { value, cacheHit, cachedAt } = await withRealtimeCache<NormalizedSearchData>(
    cacheKey,
    TAVILY_CACHE_TTL_SECONDS,
    async () => {
      const raw = await executeGuardedProviderPostJson<TavilyApiResponse>({
        policy: PROVIDER_POLICIES.tavily,
        operation: "search",
        url: `https://${TAVILY_HOST}/search`,
        allowedHostnames: [TAVILY_HOST],
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        body: {
          query,
          search_depth: searchDepth,
          max_results: maxResults,
          topic,
        },
        costStatus: "ESTIMATED",
        costUsd: estimatedCostUsd,
        ctx,
      });

      if (!raw || !Array.isArray(raw.results)) {
        throw new RealtimeProviderError(
          "INVALID_RESPONSE",
          "tavily",
          "Invalid response structure from Tavily"
        );
      }

      const results = deduplicateAndFilterSearchResults(raw.results, maxResults);

      return { query, results };
    }
  );

  return {
    provider: "tavily",
    operation: "search",
    data: value,
    source: {
      name: "Tavily AI Search",
      url: "https://tavily.com/",
    },
    retrievedAt: cachedAt ?? new Date().toISOString(),
    freshness: cacheHit ? "cached" : "live",
    cacheStatus: cacheHit ? "HIT" : "MISS",
    warnings: [],
    metadata: { searchDepth, topic },
  };
}
