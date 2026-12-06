import { describe, expect, it } from "bun:test";
import {
  buildRealtimeCacheKey,
  getCachedRealtimeValue,
  invalidateRealtimeCacheKey,
  setRealtimeCacheRedisForTests,
  withRealtimeCache,
} from "@/features/realtime/cache";
import { getOpenMeteoWeather } from "@/features/realtime/providers/open-meteo";
import { getFrankfurterExchangeRate } from "@/features/realtime/providers/frankfurter";
import { setRealtimeJsonTransportForTests } from "@/features/realtime/http";
import { setProviderPolicyRedisForTests } from "@/features/tools/utils/provider-policy";
import { RealtimeProviderError } from "@/features/realtime/types";
import { getRegisteredChatTools } from "@/features/tools/utils/tool-registry";
import { prisma } from "@/lib/db";

describe("Phase 1: Real-Time Contracts, Cache, Weather, Currency & Tool Registry", () => {
  it("handles Redis cache hit, miss, invalidation, malformed JSON, and fail-open errors", async () => {
    const store = new Map<string, string>();
    setRealtimeCacheRedisForTests({
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string) => {
        store.set(k, v);
        return "OK";
      },
      del: async (k: string) => {
        store.delete(k);
        return 1;
      },
    } as never);

    try {
      const k1 = buildRealtimeCacheKey("frankfurter", "latest", "user_a", { from: "USD", to: "INR" });
      const k2 = buildRealtimeCacheKey("frankfurter", "latest", "user_b", { from: "USD", to: "INR" });
      expect(k1).not.toBe(k2);

      let fetches = 0;
      const miss = await withRealtimeCache(k1, 60, async () => {
        fetches += 1;
        return { rate: 84.5 };
      });
      expect(miss.cacheHit).toBe(false);
      expect(miss.value).toEqual({ rate: 84.5 });

      const hit = await withRealtimeCache(k1, 60, async () => {
        fetches += 1;
        return { rate: 99 };
      });
      expect(hit.cacheHit).toBe(true);
      expect(hit.value).toEqual({ rate: 84.5 });
      expect(fetches).toBe(1);

      await invalidateRealtimeCacheKey(k1);
      expect(await getCachedRealtimeValue(k1)).toBeNull();

      // Malformed cache entry -> fail-open (returns null)
      store.set(k1, "{not-valid-json");
      expect(await getCachedRealtimeValue(k1)).toBeNull();

      // Redis outage -> fail-open
      setRealtimeCacheRedisForTests({
        get: async () => {
          throw new Error("Redis down");
        },
        set: async () => {
          throw new Error("Redis down");
        },
        del: async () => {
          throw new Error("Redis down");
        },
      } as never);
      const fallback = await withRealtimeCache(k1, 60, async () => ({ rate: 85 }));
      expect(fallback.cacheHit).toBe(false);
      expect(fallback.value).toEqual({ rate: 85 });
    } finally {
      setRealtimeCacheRedisForTests(null);
    }
  });

  it("isolates a departing caller and cancels shared work once all callers leave", async () => {
    let writes = 0;
    setRealtimeCacheRedisForTests({
      get: async () => null,
      set: async () => { writes++; return "OK"; },
      del: async () => 0,
    } as never);
    try {
      const first = new AbortController();
      let calls = 0;
      let upstream: AbortSignal | undefined;
      let finish!: (value: string) => void;
      const fetcher = (signal?: AbortSignal) => {
        calls++;
        upstream = signal;
        return new Promise<string>((resolve) => { finish = resolve; });
      };
      const abandoned = withRealtimeCache("shared-cancellation", 60, fetcher, { signal: first.signal });
      const sibling = withRealtimeCache("shared-cancellation", 60, fetcher);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      first.abort();
      await expect(abandoned).rejects.toMatchObject({ name: "AbortError" });
      expect(upstream?.aborted).toBe(false);
      finish("shared result");
      expect((await sibling).value).toBe("shared result");
      expect(calls).toBe(1);
      expect(writes).toBe(1);

      const only = new AbortController();
      const cancelled = withRealtimeCache("all-cancelled", 60, fetcher, { signal: only.signal });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      only.abort();
      await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
      expect(upstream?.aborted).toBe(true);
      finish("discarded");
      expect((await withRealtimeCache("all-cancelled", 60, async () => "new result")).value).toBe("new result");
      expect(writes).toBe(2);
    } finally {
      setRealtimeCacheRedisForTests(null);
    }
  });

  it("validates Open-Meteo coordinates, returns cached forecast, and enforces licensing gate", async () => {
    await expect(
      getOpenMeteoWeather({ latitude: 95, longitude: 0 }, { userId: "u1", requestId: "r1" })
    ).rejects.toBeInstanceOf(RealtimeProviderError);

    // Provider failure with no cached fallback must reject (not resolve).
    // Use an empty cache + failing transport so this does not depend on
    // shared Redis state or network reachability.
    setRealtimeCacheRedisForTests({
      get: async () => null,
      set: async () => "OK",
      del: async () => 1,
    } as never);
    // Stub provider-policy Redis too, so the guard does not depend on
    // distributed infrastructure; concurrency + circuit breaker read as empty.
    setProviderPolicyRedisForTests({
      eval: async () => 1,
      zrem: async () => 1,
      get: async () => null,
      set: async () => "OK",
      del: async () => 1,
      incr: async () => 1,
      pexpire: async () => 1,
    } as never);
    setRealtimeJsonTransportForTests(async () => {
      throw new Error("network unavailable");
    });
    // Stub the external-usage ledger so no real database is needed.
    const origUpsert = prisma.externalApiUsage.upsert;
    prisma.externalApiUsage.upsert = (async () => ({})) as never;
    try {
      await expect(
        getOpenMeteoWeather({ latitude: 28.6, longitude: 77.2 }, { userId: "u1", requestId: "r2" })
      ).rejects.toThrow();
    } finally {
      setRealtimeJsonTransportForTests(null);
      setProviderPolicyRedisForTests(null);
      prisma.externalApiUsage.upsert = origUpsert;
    }

    // Cached hit returns normalized forecast with freshness: "cached"
    const key = buildRealtimeCacheKey("open-meteo", "forecast", "public", {
      apiVersion: 2,
      lat: 28.6,
      lon: 77.2,
      timezone: "auto",
      forecastDays: 3,
    });
    const store = new Map<string, string>([
      [
        key,
        JSON.stringify({
          value: {
            latitude: 28.6,
            longitude: 77.2,
            timezone: "Asia/Kolkata",
            current: {
              time: "2026-11-27T12:00:00+05:30",
              temperatureC: 24,
              feelsLikeC: 23,
              humidityPercent: 45,
              windSpeedKmh: 8,
              windDirectionDeg: 180,
              precipitationMm: 0,
              snowfallCm: null,
              cloudCoverPercent: null,
              weatherCode: 0,
            },
            hourly: [],
            daily: [],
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
      const res = await getOpenMeteoWeather(
        { latitude: 28.6, longitude: 77.2 },
        { userId: "u1", requestId: "r3" }
      );
      expect(res.provider).toBe("open-meteo");
      expect(res.freshness).toBe("cached");
      expect(res.cacheStatus).toBe("HIT");
      expect(res.data.current.temperatureC).toBe(24);
    } finally {
      setRealtimeCacheRedisForTests(null);
    }
  });

  it("validates Frankfurter currency inputs and returns reference-rate metadata", async () => {
    await expect(
      getFrankfurterExchangeRate({ from: "US", to: "INR" }, { userId: "u1", requestId: "r1" })
    ).rejects.toThrow("Currency codes must be 3-letter ISO codes");

    await expect(
      getFrankfurterExchangeRate(
        { from: "USD", to: "INR", amount: -5 },
        { userId: "u1", requestId: "r2" }
      )
    ).rejects.toThrow("Amount must be a non-negative finite number");

    await expect(
      getFrankfurterExchangeRate(
        { from: "USD", to: "INR", date: "not-a-date" },
        { userId: "u1", requestId: "r3" }
      )
    ).rejects.toThrow("Date must be YYYY-MM-DD");

    const key = buildRealtimeCacheKey("frankfurter", "latest", "public", {
      apiVersion: 2,
      from: "USD",
      to: "INR",
      datePath: "latest",
    });
    const store = new Map<string, string>([
      [
        key,
        JSON.stringify({
          value: { base: "USD", target: "INR", rate: 84.5, rateDate: "2026-11-26" },
          cachedAt: new Date().toISOString(),
          ttlSeconds: 3600,
        }),
      ],
    ]);
    setRealtimeCacheRedisForTests({
      get: async (k: string) => store.get(k) ?? null,
      set: async () => "OK",
      del: async () => 1,
    } as never);

    try {
      const res = await getFrankfurterExchangeRate(
        { from: "usd", to: "inr", amount: 10 },
        { userId: "u1", requestId: "r4" }
      );
      expect(res.data.convertedAmount).toBe(845);
      expect(res.freshness).toBe("cached");
      expect(res.warnings[0]).toContain("not live intraday FX trading prices");
    } finally {
      setRealtimeCacheRedisForTests(null);
    }
  });

  it("registers get_weather and convert_currency in getRegisteredChatTools and enforces userId", async () => {
    const tools = getRegisteredChatTools();
    expect(Object.keys(tools)).toContain("get_weather");
    expect(Object.keys(tools)).toContain("convert_currency");

    const unauthWeather = await tools.get_weather.execute!(
      { latitude: 28.6, longitude: 77.2 },
      { toolCallId: "t1", messages: [], context: {} as never }
    );
    expect(unauthWeather).toEqual({ error: "Unauthorized tool context" });

    const unauthFx = await tools.convert_currency.execute!(
      { from: "USD", to: "INR" },
      { toolCallId: "t2", messages: [], context: {} as never }
    );
    expect(unauthFx).toEqual({ error: "Unauthorized tool context" });
  });
});
