import { searchWithTavily, type NormalizedSearchResultItem } from "@/features/realtime/providers/tavily";
import type { RealtimeProviderRequest } from "@/features/realtime/types";

export interface SearchProvider { search(query: string, options: { maxResults: number; signal?: AbortSignal }): Promise<NormalizedSearchResultItem[]>; }
export function createTavilySearchProvider(ctx: RealtimeProviderRequest): SearchProvider {
  return { async search(query, options) { const result = await searchWithTavily({ query, maxResults: options.maxResults, searchDepth: "advanced" }, { ...ctx, signal: options.signal ?? ctx.signal }); return result.data.results; } };
}
