import { searchWithTavily } from "./tavily";
import {
  RealtimeProviderError,
  type NormalizedRealtimeResult,
  type RealtimeProviderRequest,
} from "../types";

const MATCH_ID_RE = /^[A-Za-z0-9_:\s-]{3,120}$/;

export interface NormalizedCricketSourceItem {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  publishedDate?: string;
}

export async function getCricketMatches(
  input: { status?: "live" | "upcoming" | "completed" | "all"; search?: string },
  ctx: RealtimeProviderRequest
): Promise<
  NormalizedRealtimeResult<{
    statusFilter: string;
    query: string;
    sources: NormalizedCricketSourceItem[];
    total: number;
  }>
> {
  const statusFilter = input.status ?? "all";
  const search = input.search?.trim() ?? "";
  const statusTerm =
    statusFilter === "live"
      ? "live cricket score"
      : statusFilter === "upcoming"
        ? "upcoming cricket fixtures schedule"
        : statusFilter === "completed"
          ? "recent cricket match results"
          : "cricket scores fixtures results";
  const query = [search, statusTerm].filter(Boolean).join(" ").slice(0, 280);

  const res = await searchWithTavily(
    {
      query,
      topic: statusFilter === "live" || statusFilter === "completed" ? "news" : "general",
      searchDepth: "basic",
      maxResults: 6,
    },
    ctx
  );

  return {
    provider: "tavily",
    operation: "cricket_matches",
    data: {
      statusFilter,
      query,
      sources: res.data.results,
      total: res.data.results.length,
    },
    source: res.source,
    retrievedAt: res.retrievedAt,
    freshness: statusFilter === "live" && res.data.results.length > 0 ? "live" : "reference",
    cacheStatus: res.cacheStatus,
    warnings:
      res.data.results.length === 0
        ? ["No matching cricket fixtures or live scores found via web research."]
        : res.warnings,
  };
}

export async function getCricketMatchScorecard(
  matchId: string,
  ctx: RealtimeProviderRequest
): Promise<
  NormalizedRealtimeResult<{
    matchQuery: string;
    sources: NormalizedCricketSourceItem[];
  }>
> {
  const cleanId = matchId.trim();
  if (!MATCH_ID_RE.test(cleanId)) {
    throw new RealtimeProviderError("INVALID_INPUT", "tavily", "Invalid cricket match query", {
      transient: false,
    });
  }

  const query = `${cleanId} cricket scorecard innings runs wickets`.slice(0, 280);
  const res = await searchWithTavily(
    {
      query,
      topic: "news",
      searchDepth: "basic",
      maxResults: 5,
    },
    ctx
  );

  return {
    provider: "tavily",
    operation: "cricket_scorecard",
    data: {
      matchQuery: cleanId,
      sources: res.data.results,
    },
    source: res.source,
    retrievedAt: res.retrievedAt,
    freshness: "reference",
    cacheStatus: res.cacheStatus,
    warnings:
      res.data.results.length === 0
        ? ["Detailed scorecard could not be verified from available sources."]
        : res.warnings,
  };
}
