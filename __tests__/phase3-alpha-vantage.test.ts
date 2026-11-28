import { describe, expect, it } from "bun:test";
import {
  buildRealtimeCacheKey,
  setRealtimeCacheRedisForTests,
} from "@/features/realtime/cache";
import {
  getStockDailyHistory,
  getStockQuote,
  searchStockSymbols,
} from "@/features/realtime/providers/alpha-vantage";
import { getRegisteredChatTools } from "@/features/tools/utils/tool-registry";

describe("Phase 3: Alpha Vantage Financial Markets Adapter & Tools", () => {
  it("throws AUTH_CONFIG_ERROR when ALPHAVANTAGE_API_KEY is missing", async () => {
    const prev = process.env.ALPHAVANTAGE_API_KEY;
    delete process.env.ALPHAVANTAGE_API_KEY;
    try {
      await expect(
        getStockQuote("IBM", { userId: "u1", requestId: "av_1" })
      ).rejects.toMatchObject({
        code: "AUTH_CONFIG_ERROR",
        provider: "alpha-vantage",
        transient: false,
      });
    } finally {
      if (prev !== undefined) process.env.ALPHAVANTAGE_API_KEY = prev;
    }
  });

  it("validates ticker symbols and search keywords", async () => {
    const prev = process.env.ALPHAVANTAGE_API_KEY;
    process.env.ALPHAVANTAGE_API_KEY = "test-av-key";
    try {
      await expect(
        getStockQuote("INVALID SYMBOL!", { userId: "u1", requestId: "av_2" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      await expect(
        searchStockSymbols("   ", 5, { userId: "u1", requestId: "av_3" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    } finally {
      if (prev !== undefined) process.env.ALPHAVANTAGE_API_KEY = prev;
      else delete process.env.ALPHAVANTAGE_API_KEY;
    }
  });

  it("isolates cache keys across symbols and operations without containing API keys", () => {
    const k1 = buildRealtimeCacheKey("alpha-vantage", "global_quote", "public", { symbol: "IBM" });
    const k2 = buildRealtimeCacheKey("alpha-vantage", "global_quote", "public", { symbol: "AAPL" });
    const k3 = buildRealtimeCacheKey("alpha-vantage", "time_series_daily", "public", { symbol: "IBM", limit: 10 });
    expect(k1).not.toBe(k2);
    expect(k1).not.toBe(k3);
    expect(k1).not.toContain("KBB803");
  });

  it("returns cached symbol search, global quote, and daily history with reference/cached freshness", async () => {
    const prev = process.env.ALPHAVANTAGE_API_KEY;
    process.env.ALPHAVANTAGE_API_KEY = "test-av-key";

    const searchKey = buildRealtimeCacheKey("alpha-vantage", "symbol_search", "public", {
      keywords: "ibm",
      limit: 5,
    });
    const quoteKey = buildRealtimeCacheKey("alpha-vantage", "global_quote", "public", {
      symbol: "IBM",
    });
    const histKey = buildRealtimeCacheKey("alpha-vantage", "time_series_daily", "public", {
      symbol: "IBM",
      limit: 2,
    });

    const store = new Map<string, string>([
      [
        searchKey,
        JSON.stringify({
          value: {
            keywords: "ibm",
            matches: [
              {
                symbol: "IBM",
                name: "International Business Machines",
                type: "Equity",
                region: "United States",
                currency: "USD",
                matchScore: 1.0,
              },
            ],
          },
          cachedAt: "2026-11-27T12:00:00.000Z",
          ttlSeconds: 86400,
        }),
      ],
      [
        quoteKey,
        JSON.stringify({
          value: {
            symbol: "IBM",
            price: 225.5,
            open: 224.0,
            high: 226.2,
            low: 223.8,
            volume: 3500000,
            latestTradingDay: "2026-11-26",
            previousClose: 224.5,
            change: 1.0,
            changePercent: 0.4454,
          },
          cachedAt: "2026-11-27T12:00:00.000Z",
          ttlSeconds: 180,
        }),
      ],
      [
        histKey,
        JSON.stringify({
          value: {
            symbol: "IBM",
            bars: [
              { date: "2026-11-26", open: 224, high: 226.2, low: 223.8, close: 225.5, volume: 3500000 },
              { date: "2026-11-25", open: 222, high: 225, low: 221.5, close: 224.5, volume: 3100000 },
            ],
            summary: {
              latestClose: 225.5,
              earliestClose: 224.5,
              absoluteChange: 1.0,
              percentChange: 0.45,
              periodHigh: 226.2,
              periodLow: 223.8,
            },
          },
          cachedAt: "2026-11-27T12:00:00.000Z",
          ttlSeconds: 21600,
        }),
      ],
    ]);

    setRealtimeCacheRedisForTests({
      get: async (k: string) => store.get(k) ?? null,
      set: async () => "OK",
      del: async () => 1,
    } as never);

    try {
      const s = await searchStockSymbols("ibm", 5, { userId: "u1", requestId: "av_s" });
      expect(s.freshness).toBe("cached");
      expect(s.data.matches[0].symbol).toBe("IBM");

      const q = await getStockQuote("ibm", { userId: "u1", requestId: "av_q" });
      expect(q.freshness).toBe("cached");
      expect(q.data.price).toBe(225.5);

      const h = await getStockDailyHistory("ibm", 2, { userId: "u1", requestId: "av_h" });
      expect(h.freshness).toBe("cached");
      expect(h.data.summary.absoluteChange).toBe(1.0);
    } finally {
      setRealtimeCacheRedisForTests(null);
      if (prev !== undefined) process.env.ALPHAVANTAGE_API_KEY = prev;
      else delete process.env.ALPHAVANTAGE_API_KEY;
    }
  });

  it("registers stock tools in getRegisteredChatTools, enforces userId, and sets doNotFabricate on failure", async () => {
    const tools = getRegisteredChatTools();
    expect(Object.keys(tools)).toContain("search_stock_symbols");
    expect(Object.keys(tools)).toContain("get_stock_quote");
    expect(Object.keys(tools)).toContain("get_stock_daily_history");

    const unauth = await tools.get_stock_quote.execute!(
      { symbol: "IBM" },
      { toolCallId: "t1", messages: [], context: {} as never }
    );
    expect(unauth).toEqual({ error: "Unauthorized tool context" });

    const prev = process.env.ALPHAVANTAGE_API_KEY;
    delete process.env.ALPHAVANTAGE_API_KEY;
    try {
      const authedTools = getRegisteredChatTools({ userId: "u1", conversationId: "c1" });
      const failRes = await authedTools.get_stock_quote.execute!(
        { symbol: "IBM" },
        { toolCallId: "t2", messages: [], context: {} as never }
      );
      expect(failRes).toMatchObject({ doNotFabricate: true });
    } finally {
      if (prev !== undefined) process.env.ALPHAVANTAGE_API_KEY = prev;
    }
  });
});
