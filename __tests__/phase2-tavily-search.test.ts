import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { setRealtimeJsonTransportForTests } from "@/features/realtime/http";
import { setProviderPolicyRedisForTests } from "@/features/tools/utils/provider-policy";
import { prisma } from "@/lib/db";
import {
  buildRealtimeCacheKey,
  setRealtimeCacheRedisForTests,
} from "@/features/realtime/cache";
import {
  deduplicateAndFilterSearchResults,
  normalizeUrlForDedupe,
  searchWithTavily,
} from "@/features/realtime/providers/tavily";
import { extractWithTavily } from "@/features/realtime/providers/tavily-extract";
import { RealtimeProviderError } from "@/features/realtime/types";
import { getRegisteredChatTools } from "@/features/tools/utils/tool-registry";

describe("Phase 2: Tavily AI Web Search Adapter & Security", () => {
  let originalUsageUpsert: typeof prisma.externalApiUsage.upsert;

  beforeEach(() => {
    originalUsageUpsert = prisma.externalApiUsage.upsert;
    prisma.externalApiUsage.upsert = (async () => ({})) as never;
    setRealtimeCacheRedisForTests({
      get: async () => null,
      set: async () => "OK",
      del: async () => 1,
    } as never);
  });

  afterEach(() => {
    setRealtimeCacheRedisForTests(null);
    prisma.externalApiUsage.upsert = originalUsageUpsert;
  });

  it("supports keyless mode when TAVILY_API_KEY is missing", async () => {
    const prev = process.env.TAVILY_API_KEY;
    delete process.env.TAVILY_API_KEY;
    setProviderPolicyRedisForTests({
      eval: (async () => 1) as never,
      zrem: async () => 1,
      get: (async () => null) as never,
      set: async () => "OK",
      del: async () => 1,
      incr: async () => 1,
      pexpire: async () => 1,
    });
    setRealtimeJsonTransportForTests(async () => ({
      results: [
        {
          title: "Keyless AI News",
          url: "https://example.com/ai-news",
          content: "Keyless Tavily search result",
        },
      ],
    }));
    try {
      const res = await searchWithTavily({ query: "latest AI news" }, { userId: "u1", requestId: "r1" });
      expect(res.provider).toBe("tavily");
      expect(res.data.results).toHaveLength(1);
    } finally {
      setRealtimeJsonTransportForTests(null);
      setProviderPolicyRedisForTests(null);
      if (prev !== undefined) process.env.TAVILY_API_KEY = prev;
    }
  });

  it("throws INVALID_INPUT for empty query", async () => {
    const prev = process.env.TAVILY_API_KEY;
    process.env.TAVILY_API_KEY = "tvly-test-key";
    try {
      await expect(
        searchWithTavily({ query: "   " }, { userId: "u1", requestId: "r2" })
      ).rejects.toBeInstanceOf(RealtimeProviderError);
    } finally {
      if (prev !== undefined) process.env.TAVILY_API_KEY = prev;
      else delete process.env.TAVILY_API_KEY;
    }
  });

  it("returns cached normalized results with freshness='cached' and cacheStatus='HIT'", async () => {
    const prev = process.env.TAVILY_API_KEY;
    process.env.TAVILY_API_KEY = "tvly-test-key";
    const key = buildRealtimeCacheKey("tavily", "search", "public", {
      query: "Next.js 16 release",
      maxResults: 5,
      searchDepth: "basic",
      topic: "general",
    });

    const store = new Map<string, string>([
      [
        key,
        JSON.stringify({
          value: {
            query: "Next.js 16 release",
            results: [
              {
                title: "Next.js 16",
                url: "https://nextjs.org/blog/next-16",
                domain: "nextjs.org",
                snippet: "Release notes for Next.js 16.",
                publishedDate: "2026-10-01",
              },
            ],
          },
          cachedAt: new Date().toISOString(),
          ttlSeconds: 300,
        }),
      ],
    ]);

    setRealtimeCacheRedisForTests({
      get: async (k: string) => store.get(k) ?? null,
      set: async () => "OK",
      del: async () => 1,
    } as never);

    try {
      const res = await searchWithTavily(
        { query: "Next.js 16 release" },
        { userId: "u1", requestId: "r3" }
      );
      expect(res.provider).toBe("tavily");
      expect(res.freshness).toBe("cached");
      expect(res.cacheStatus).toBe("HIT");
      expect(res.data.results[0].url).toBe("https://nextjs.org/blog/next-16");
    } finally {
      setRealtimeCacheRedisForTests(null);
      if (prev !== undefined) process.env.TAVILY_API_KEY = prev;
      else delete process.env.TAVILY_API_KEY;
    }
  });

  it("preserves web_search tool execution when TAVILY_API_KEY is not configured", async () => {
    const prev = process.env.TAVILY_API_KEY;
    delete process.env.TAVILY_API_KEY;
    try {
      const tools = getRegisteredChatTools({ userId: "u1", conversationId: "c1" });
      const emptyRes = await tools.web_search.execute!(
        { query: "   " },
        { toolCallId: "t1", messages: [], context: {} as never }
      );
      expect(emptyRes).toEqual({ error: "Invalid search query", results: [] });
    } finally {
      if (prev !== undefined) process.env.TAVILY_API_KEY = prev;
    }
  });

  it("deduplicates URLs by hostname case, default :443 port, and fragment while preserving query/path and order", () => {
    expect(normalizeUrlForDedupe("https://EXAMPLE.COM:443/docs?page=2#sec")).toBe(
      "https://example.com/docs?page=2"
    );
    expect(normalizeUrlForDedupe("not-a-url")).toBeNull();

    const deduped = deduplicateAndFilterSearchResults(
      [
        { title: "First", url: "https://nextjs.org/blog/next-16#top", content: "A" },
        { title: "DupCase", url: "https://NEXTJS.ORG:443/blog/next-16#other", content: "B" },
        { title: "Unsafe", url: "https://127.0.0.1/admin", content: "C" },
        { title: "DistinctQuery", url: "https://nextjs.org/blog/next-16?tab=api", content: "D" },
        { title: "DistinctPath", url: "https://nextjs.org/docs", content: "E" },
      ],
      2
    );

    expect(deduped.map((r) => r.title)).toEqual(["First", "DistinctQuery"]);
    expect(deduped[0].url).toBe("https://nextjs.org/blog/next-16#top");
  });

  it("validates Tavily Extract inputs, cache hit/miss, and rejects missing key", async () => {
    const prev = process.env.TAVILY_API_KEY;
    delete process.env.TAVILY_API_KEY;
    try {
      await expect(
        extractWithTavily({ urls: ["https://nextjs.org/blog/next-16"] }, { userId: "u1", requestId: "e1" })
      ).rejects.toMatchObject({ code: "AUTH_CONFIG_ERROR" });

      process.env.TAVILY_API_KEY = "tvly-test-key";
      await expect(
        extractWithTavily({ urls: ["http://127.0.0.1/secret"] }, { userId: "u1", requestId: "e2" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      const key = buildRealtimeCacheKey("tavily", "extract", "public", {
        urls: ["https://nextjs.org/blog/next-16"],
        extractDepth: "basic",
      });
      const store = new Map<string, string>([
        [
          key,
          JSON.stringify({
            value: {
              extracted: [{ url: "https://nextjs.org/blog/next-16", content: "# Next.js 16", truncated: false }],
              failedUrls: [],
            },
            cachedAt: new Date().toISOString(),
            ttlSeconds: 600,
          }),
        ],
      ]);
      setRealtimeCacheRedisForTests({
        get: async (k: string) => store.get(k) ?? null,
        set: async () => "OK",
        del: async () => 1,
      } as never);

      try {
        const res = await extractWithTavily(
          { urls: ["https://nextjs.org/blog/next-16"] },
          { userId: "u1", requestId: "e3" }
        );
        expect(res.provider).toBe("tavily");
        expect(res.operation).toBe("extract");
        expect(res.freshness).toBe("cached");
        expect(res.cacheStatus).toBe("HIT");
        expect(res.data.extracted[0].content).toBe("# Next.js 16");
      } finally {
        setRealtimeCacheRedisForTests(null);
      }
    } finally {
      if (prev !== undefined) process.env.TAVILY_API_KEY = prev;
      else delete process.env.TAVILY_API_KEY;
    }
  });
});
