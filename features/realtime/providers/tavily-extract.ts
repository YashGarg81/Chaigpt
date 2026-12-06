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
import { normalizeUrlForDedupe } from "./tavily";

const TAVILY_HOST = "api.tavily.com";
const TAVILY_EXTRACT_TTL_SECONDS = 600;
const MAX_EXTRACT_URLS = 3;
const MAX_CONTENT_PER_PAGE_CHARS = 6_000;
const MAX_TOTAL_CONTENT_CHARS = 15_000;

export interface TavilyExtractInput {
  urls: string[];
  extractDepth?: "basic" | "advanced";
}

export interface ExtractedPageItem {
  url: string;
  content: string;
  truncated: boolean;
}

export interface NormalizedExtractData {
  extracted: ExtractedPageItem[];
  failedUrls: string[];
}

interface TavilyExtractApiResponse {
  results?: Array<{
    url?: string;
    raw_content?: string;
  }>;
  failed_results?: Array<{
    url?: string;
    error?: string;
  }>;
}

export async function extractWithTavily(
  input: TavilyExtractInput,
  ctx: RealtimeProviderRequest
): Promise<NormalizedRealtimeResult<NormalizedExtractData>> {
  const apiKey = process.env.TAVILY_API_KEY?.trim();
  if (!apiKey) {
    throw new RealtimeProviderError(
      "AUTH_CONFIG_ERROR",
      "tavily",
      "TAVILY_API_KEY is not configured",
      { transient: false }
    );
  }

  const validUrls: string[] = [];
  const requestedNormalized = new Set<string>();
  for (const rawUrl of input.urls ?? []) {
    if (validUrls.length >= MAX_EXTRACT_URLS) break;
    if (typeof rawUrl !== "string" || !isSafePublicUrl(rawUrl)) continue;
    const norm = normalizeUrlForDedupe(rawUrl);
    if (!norm || requestedNormalized.has(norm)) continue;
    requestedNormalized.add(norm);
    validUrls.push(rawUrl);
  }

  if (validUrls.length === 0) {
    throw new RealtimeProviderError(
      "INVALID_INPUT",
      "tavily",
      "No valid public HTTPS URLs provided for extraction",
      { transient: false }
    );
  }

  const extractDepth = input.extractDepth === "advanced" ? "advanced" : "basic";
  // Basic extract: ~1 credit per 5 URLs ($0.008/credit -> ~$0.0016/URL); advanced: 2x
  const estimatedCostUsd =
    extractDepth === "advanced"
      ? Number((validUrls.length * 0.0032).toFixed(4))
      : Number((validUrls.length * 0.0016).toFixed(4));

  const cacheKey = buildRealtimeCacheKey("tavily", "extract", "public", {
    urls: Array.from(requestedNormalized).sort(),
    extractDepth,
  });

  const { value, cacheHit, cachedAt } = await withRealtimeCache<NormalizedExtractData>(
    cacheKey,
    TAVILY_EXTRACT_TTL_SECONDS,
    async (signal) => {
      const raw = await executeGuardedProviderPostJson<TavilyExtractApiResponse>({
        policy: PROVIDER_POLICIES.tavily,
        operation: "extract",
        url: `https://${TAVILY_HOST}/extract`,
        allowedHostnames: [TAVILY_HOST],
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        body: {
          urls: validUrls,
          extract_depth: extractDepth,
          format: "markdown",
        },
        costStatus: "ESTIMATED",
        costUsd: estimatedCostUsd,
        ctx: { ...ctx, signal },
      });

      if (!raw || !Array.isArray(raw.results)) {
        throw new RealtimeProviderError(
          "INVALID_RESPONSE",
          "tavily",
          "Invalid response structure from Tavily Extract"
        );
      }

      const extracted: ExtractedPageItem[] = [];
      let totalChars = 0;

      for (const item of raw.results) {
        if (!item?.url || !isSafePublicUrl(item.url)) continue;
        const norm = normalizeUrlForDedupe(item.url);
        // Reject unexpected URLs not in the requested set
        if (!norm || !requestedNormalized.has(norm)) continue;

        const clean = sanitizeUntrustedText(item.raw_content || "");
        if (!clean) continue;

        const remaining = MAX_TOTAL_CONTENT_CHARS - totalChars;
        if (remaining <= 0) break;

        const cap = Math.min(MAX_CONTENT_PER_PAGE_CHARS, remaining);
        const truncated = clean.length > cap;
        const content = clean.slice(0, cap);
        totalChars += content.length;

        extracted.push({ url: item.url, content, truncated });
      }

      const failedUrls = (raw.failed_results ?? [])
        .map((f) => f?.url)
        .filter((u): u is string => typeof u === "string");

      return { extracted, failedUrls };
    },
    { signal: ctx.signal, providerId: "tavily" }
  );

  return {
    provider: "tavily",
    operation: "extract",
    data: value,
    source: {
      name: "Tavily Extract",
      url: "https://docs.tavily.com/documentation/api-reference/endpoint/extract",
    },
    retrievedAt: cachedAt ?? new Date().toISOString(),
    freshness: cacheHit ? "cached" : "live",
    cacheStatus: cacheHit ? "HIT" : "MISS",
    warnings: [],
    metadata: { extractDepth, requestedCount: validUrls.length },
  };
}
