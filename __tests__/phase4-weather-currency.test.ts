import { describe, expect, it } from "bun:test";
import {
  buildRealtimeCacheKey,
  getCachedRealtimeValue,
  setRealtimeCacheClockForTests,
  setRealtimeCacheRedisForTests,
  withRealtimeCache,
} from "@/features/realtime/cache";
import {
  describeWmoWeatherCode,
  geocodeWeatherLocation,
  getOpenMeteoWeather,
  normalizeOpenMeteoGeocodingResponse,
  normalizeOpenMeteoResponse,
} from "@/features/realtime/providers/open-meteo";
import {
  getFrankfurterExchangeRate,
  normalizeFrankfurterRate,
} from "@/features/realtime/providers/frankfurter";
import { classifyRealtimeProviderTransportError } from "@/features/realtime/http";
import { getRegisteredChatTools } from "@/features/tools/utils/tool-registry";
import { RealtimeProviderError } from "@/features/realtime/types";
import { setRealtimeJsonTransportForTests } from "@/features/realtime/http";
import { setProviderPolicyRedisForTests } from "@/features/tools/utils/provider-policy";
import { prisma } from "@/lib/db";

const unix = (timestamp: string) => Date.parse(timestamp) / 1000;

describe("Phase 4-W: Weather Geocoding, WMO Codes & Currency Formatting", () => {
  it("maps WMO weather codes deterministically", () => {
    expect(describeWmoWeatherCode(0)).toBe("Clear sky");
    expect(describeWmoWeatherCode(61)).toBe("Slight rain");
    expect(describeWmoWeatherCode(56)).toBe("Light freezing drizzle");
    expect(describeWmoWeatherCode(67)).toBe("Heavy freezing rain");
    expect(describeWmoWeatherCode(77)).toBe("Snow grains");
    expect(describeWmoWeatherCode(86)).toBe("Heavy snow showers");
    expect(describeWmoWeatherCode(95)).toBe("Thunderstorm");
    expect(describeWmoWeatherCode(99)).toBe("Thunderstorm with heavy hail");
    expect(describeWmoWeatherCode(null)).toBe("Unknown");
  });

  it("keeps precipitation probability separate from amount and normalizes other weather fields", () => {
    const result = normalizeOpenMeteoResponse(
      {
        timezone: "Asia/Kolkata",
        current: {
          time: unix("2026-11-29T04:30:00Z"),
          temperature_2m: 24,
          precipitation: 2,
          snowfall: 0.2,
          cloud_cover: 85,
          wind_speed_10m: -1,
          wind_direction_10m: 360,
        },
        daily: {
          time: [unix("2026-11-28T18:30:00Z")],
          precipitation_sum: [4.5],
          precipitation_probability_max: [80],
          snowfall_sum: [0.3],
        },
        hourly: {
          time: [unix("2026-11-29T04:30:00Z")],
          precipitation: [1.25],
          precipitation_probability: [70],
          snowfall: [2.5],
          cloud_cover: [60],
          wind_speed_10m: [10],
          wind_direction_10m: [359],
        },
      },
      { latitude: 28.6, longitude: 77.2 },
      "auto"
    );

    expect(result.current).toMatchObject({
      precipitationMm: 2,
      snowfallCm: 0.2,
      cloudCoverPercent: 85,
      windSpeedKmh: null,
      windDirectionDeg: null,
    });
    expect(result.hourly[0]).toMatchObject({
      precipitationMm: 1.25,
      precipitationProbability: 70,
      snowfallCm: 2.5,
      cloudCoverPercent: 60,
      windSpeedKmh: 10,
      windDirectionDeg: 359,
    });
    expect(result.daily[0]).toMatchObject({
      precipitationSumMm: 4.5,
      precipitationProbabilityMax: 80,
      snowfallSumCm: 0.3,
    });
  });

  it("normalizes Unicode geocoding results and treats an empty result list as a valid no-match", () => {
    const response = normalizeOpenMeteoGeocodingResponse(
      {
        results: [
          {
            name: "München",
            country: "Deutschland",
            admin1: "Bayern",
            latitude: 48.137,
            longitude: 11.575,
            timezone: "Europe/Berlin",
          },
          {
            name: "東京",
            country: "日本",
            latitude: 35.676,
            longitude: 139.65,
            timezone: "Asia/Tokyo",
          },
        ],
      },
      "  München / 東京  "
    );

    expect(response).toEqual({
      query: "  München / 東京  ",
      matches: [
        {
          name: "München",
          country: "Deutschland",
          admin1: "Bayern",
          latitude: 48.137,
          longitude: 11.575,
          timezone: "Europe/Berlin",
        },
        {
          name: "東京",
          country: "日本",
          admin1: null,
          latitude: 35.676,
          longitude: 139.65,
          timezone: "Asia/Tokyo",
        },
      ],
      ambiguous: true,
    });
    expect(normalizeOpenMeteoGeocodingResponse({ results: [] }, "Nowhere")).toEqual({
      query: "Nowhere",
      matches: [],
      ambiguous: false,
    });
    expect(normalizeOpenMeteoGeocodingResponse({ generationtime_ms: 0.1 }, "Nowhere")).toEqual({
      query: "Nowhere",
      matches: [],
      ambiguous: false,
    });
  });

  it("rejects malformed geocoding envelopes and invalid location fields", () => {
    for (const response of [
      null,
      {},
      { generationtime_ms: 0.1, error: true },
      { results: null },
      { results: [{}] },
      {
        results: [
          {
            name: "Invalid",
            latitude: 91,
            longitude: 10,
          },
        ],
      },
      {
        results: [
          {
            name: "Invalid timezone",
            latitude: 10,
            longitude: 10,
            timezone: "Not/A_Timezone",
          },
        ],
      },
    ]) {
      expect(() =>
        normalizeOpenMeteoGeocodingResponse(response, "Invalid")
      ).toThrow(RealtimeProviderError);
    }
  });

  it("normalizes the next 24 local forecast hours and keeps missing values explicit", () => {
    const raw = {
      latitude: 28.6,
      longitude: 77.2,
      timezone: "Asia/Kolkata",
      current: {
        time: unix("2026-11-29T04:30:00Z"),
        temperature_2m: 24,
        weather_code: 56,
      },
      daily: {
        time: [unix("2026-11-28T18:30:00Z")],
        temperature_2m_max: [29],
        precipitation_probability_max: [101],
      },
      hourly: {
        time: [
          unix("2026-11-28T18:30:00Z"),
          unix("2026-11-29T03:30:00Z"),
          unix("2026-11-29T04:30:00Z"),
          unix("2026-11-29T05:30:00Z"),
        ],
        temperature_2m: [15, 20, 24, 25],
        precipitation_probability: [0, 10, 30, 40],
      },
    };

    const normalized = normalizeOpenMeteoResponse(
      raw,
      { latitude: 28.6, longitude: 77.2 },
      "auto"
    );

    expect(normalized.current.time).toBe("2026-11-29T10:00:00+05:30");
    expect(normalized.current.feelsLikeC).toBeNull();
    expect(normalized.hourly.map(({ time }) => time)).toEqual([
      "2026-11-29T10:00:00+05:30",
      "2026-11-29T11:00:00+05:30",
    ]);
    expect(normalized.hourly[0].temperatureC).toBe(24);
    expect(normalized.daily[0].tempMinC).toBeNull();
    expect(normalized.daily[0].precipitationProbabilityMax).toBeNull();
  });

  it("requires a real local observation time and an unambiguous IANA timezone", () => {
    const raw = {
      current: { time: unix("2026-11-29T04:30:00Z"), temperature_2m: 24 },
    };

    expect(
      normalizeOpenMeteoResponse(
        { ...raw, timezone: "Asia/Kolkata" },
        { latitude: 28.6, longitude: 77.2 },
        "auto"
      ).timezone
    ).toBe("Asia/Kolkata");
    expect(
      normalizeOpenMeteoResponse(
        raw,
        { latitude: 28.6, longitude: 77.2 },
        "Asia/Kolkata"
      ).timezone
    ).toBe("Asia/Kolkata");

    for (const [response, requestedTimezone] of [
      [raw, "auto"],
      [{ ...raw, timezone: "Not/A_Timezone" }, "auto"],
      [{ ...raw, current: { time: Number.NaN, temperature_2m: 24 } }, "UTC"],
    ] as const) {
      expect(() =>
        normalizeOpenMeteoResponse(
          response,
          { latitude: 28.6, longitude: 77.2 },
          requestedTimezone
        )
      ).toThrow(RealtimeProviderError);
    }
  });

  it("preserves both repeated fall-back hours and skips nonexistent spring-forward hours", () => {
    const fallBack = normalizeOpenMeteoResponse(
      {
        timezone: "America/New_York",
        current: {
          time: unix("2026-11-01T04:00:00Z"),
          temperature_2m: 12,
        },
        hourly: {
          time: [
            unix("2026-11-01T04:00:00Z"),
            unix("2026-11-01T05:00:00Z"),
            unix("2026-11-01T06:00:00Z"),
            unix("2026-11-01T07:00:00Z"),
          ],
        },
      },
      { latitude: 40.7, longitude: -74 },
      "auto"
    );
    expect(fallBack.hourly.map(({ time }) => time)).toEqual([
      "2026-11-01T00:00:00-04:00",
      "2026-11-01T01:00:00-04:00",
      "2026-11-01T01:00:00-05:00",
      "2026-11-01T02:00:00-05:00",
    ]);

    const springForward = normalizeOpenMeteoResponse(
      {
        timezone: "America/New_York",
        current: {
          time: unix("2026-03-08T05:00:00Z"),
          temperature_2m: 8,
        },
        daily: {
          time: [
            unix("2026-03-08T05:00:00Z"),
            unix("2026-03-09T04:00:00Z"),
          ],
          sunrise: [
            unix("2026-03-08T11:15:00Z"),
            unix("2026-03-09T10:14:00Z"),
          ],
        },
        hourly: {
          time: [
            unix("2026-03-08T05:00:00Z"),
            unix("2026-03-08T06:00:00Z"),
            unix("2026-03-08T07:00:00Z"),
            unix("2026-03-08T08:00:00Z"),
          ],
        },
      },
      { latitude: 40.7, longitude: -74 },
      "auto"
    );
    expect(springForward.hourly.map(({ time }) => time)).toEqual([
      "2026-03-08T00:00:00-05:00",
      "2026-03-08T01:00:00-05:00",
      "2026-03-08T03:00:00-04:00",
      "2026-03-08T04:00:00-04:00",
    ]);
    expect(springForward.daily.map(({ date }) => date)).toEqual([
      "2026-03-08",
      "2026-03-09",
    ]);
    expect(springForward.daily[1].sunrise).toBe("2026-03-09T06:14:00-04:00");
  });

  it("rejects invalid current observations, forecast ranges, timezones, and geocode limits", async () => {
    expect(() =>
      normalizeOpenMeteoResponse(
        { current: { temperature_2m: 20 } },
        { latitude: 0, longitude: 0 },
        "auto"
      )
    ).toThrow(RealtimeProviderError);
    await expect(
      getOpenMeteoWeather(
        { latitude: 28.6, longitude: 77.2, forecastDays: 8 },
        { userId: "u1", requestId: "weather_invalid_days" }
      )
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      getOpenMeteoWeather(
        { latitude: 28.6, longitude: 77.2, timezone: "Not/A_Timezone" },
        { userId: "u1", requestId: "weather_invalid_timezone" }
      )
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      geocodeWeatherLocation("Delhi", 11, {
        userId: "u1",
        requestId: "weather_invalid_count",
      })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("keeps weather cache keys distinct for nearby coordinates", () => {
    const first = buildRealtimeCacheKey("open-meteo", "forecast", "public", {
      apiVersion: 2,
      lat: 28.6001,
      lon: 77.2,
      timezone: "auto",
      forecastDays: 3,
    });
    const second = buildRealtimeCacheKey("open-meteo", "forecast", "public", {
      apiVersion: 2,
      lat: 28.6002,
      lon: 77.2,
      timezone: "auto",
      forecastDays: 3,
    });
    expect(first).not.toBe(second);
  });

  it("expires cache envelopes at their TTL and never serves stale data after a provider failure", async () => {
    let now = Date.parse("2026-11-29T12:00:00.000Z");
    const key = buildRealtimeCacheKey("open-meteo", "forecast", "public", {
      apiVersion: 2,
      lat: 28.6,
      lon: 77.2,
      timezone: "Asia/Kolkata",
      forecastDays: 3,
    });
    const store = new Map<string, string>([
      [
        key,
        JSON.stringify({
          value: { marker: "fresh-until-boundary" },
          cachedAt: new Date(now - 9_999).toISOString(),
          ttlSeconds: 10,
        }),
      ],
    ]);
    setRealtimeCacheClockForTests(() => now);
    setRealtimeCacheRedisForTests({
      get: async (cacheKey: string) => store.get(cacheKey) ?? null,
      set: async (cacheKey: string, value: string) => {
        store.set(cacheKey, value);
        return "OK";
      },
      del: async (cacheKey: string) => {
        store.delete(cacheKey);
        return 1;
      },
    } as never);

    try {
      expect(await getCachedRealtimeValue(key)).toMatchObject({
        value: { marker: "fresh-until-boundary" },
      });

      now += 1;
      expect(await getCachedRealtimeValue(key)).toBeNull();
      expect(store.has(key)).toBe(false);

      let fetches = 0;
      const refreshed = await withRealtimeCache(key, 10, async () => {
        fetches += 1;
        return { marker: "refreshed" };
      });
      expect(refreshed).toEqual({
        value: { marker: "refreshed" },
        cacheHit: false,
      });
      expect(await getCachedRealtimeValue(key)).toMatchObject({
        value: { marker: "refreshed" },
        cachedAt: new Date(now).toISOString(),
      });
      expect(fetches).toBe(1);

      now += 10_000;
      await expect(
        withRealtimeCache(key, 10, async () => {
          fetches += 1;
          throw new Error("Provider unavailable");
        })
      ).rejects.toThrow("Provider unavailable");
      expect(fetches).toBe(2);
      expect(await getCachedRealtimeValue(key)).toBeNull();
    } finally {
      setRealtimeCacheClockForTests(null);
      setRealtimeCacheRedisForTests(null);
    }
  });

  it("returns ambiguous location matches from Open-Meteo geocoding cache without silent selection", async () => {
    const key = buildRealtimeCacheKey("open-meteo", "geocode", "public", {
      name: "springfield",
      limit: 5,
    });
    const store = new Map<string, string>([
      [
        key,
        JSON.stringify({
          value: {
            query: "springfield",
            ambiguous: true,
            matches: [
              { name: "Springfield", country: "United States", admin1: "Illinois", latitude: 39.78, longitude: -89.65, timezone: "America/Chicago" },
              { name: "Springfield", country: "United States", admin1: "Missouri", latitude: 37.21, longitude: -93.29, timezone: "America/Chicago" },
            ],
          },
          cachedAt: new Date().toISOString(),
          ttlSeconds: 86400,
        }),
      ],
    ]);

    setRealtimeCacheRedisForTests({
      get: async (k: string) => store.get(k) ?? null,
      set: async () => "OK",
      del: async () => 1,
    } as never);

    try {
      const res = await geocodeWeatherLocation("Springfield", 5, { userId: "u1", requestId: "w_geo_1" });
      expect(res.data.ambiguous).toBe(true);
      expect(res.data.matches.length).toBe(2);
      expect(res.freshness).toBe("cached");
    } finally {
      setRealtimeCacheRedisForTests(null);
    }
  });

  it("formats converted currency amounts deterministically with Intl.NumberFormat", async () => {
    const key = buildRealtimeCacheKey("frankfurter", "latest", "public", {
      apiVersion: 2,
      from: "USD",
      to: "EUR",
      datePath: "latest",
    });
    const store = new Map<string, string>([
      [
        key,
        JSON.stringify({
          value: { base: "USD", target: "EUR", rate: 0.91116, rateDate: "2026-11-26" },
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
        { from: "USD", to: "EUR", amount: 100 },
        { userId: "u1", requestId: "fx_fmt_1" }
      );
      expect(res.data.convertedAmount).toBe(91.116);
      expect(res.data.formattedAmount).toContain("91.12");
    } finally {
      setRealtimeCacheRedisForTests(null);
    }
  });

  it("handles zero and multiplies decimal currency values without binary rounding drift", async () => {
    const key = buildRealtimeCacheKey("frankfurter", "latest", "public", {
      apiVersion: 2,
      from: "USD",
      to: "EUR",
      datePath: "latest",
    });
    const store = new Map<string, string>([
      [
        key,
        JSON.stringify({
          value: { base: "USD", target: "EUR", rate: 0.2, rateDate: "2026-11-26" },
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
      const decimal = await getFrankfurterExchangeRate(
        { from: "USD", to: "EUR", amount: 0.1 },
        { userId: "u1", requestId: "fx_decimal" }
      );
      expect(decimal.data.convertedAmount).toBe(0.02);
      expect(decimal.data.formattedAmount).toContain("0.02");

      const zero = await getFrankfurterExchangeRate(
        { from: "USD", to: "EUR", amount: 0 },
        { userId: "u1", requestId: "fx_zero" }
      );
      expect(zero.data.convertedAmount).toBe(0);

      const small = await getFrankfurterExchangeRate(
        { from: "USD", to: "EUR", amount: 1e-8 },
        { userId: "u1", requestId: "fx_small" }
      );
      expect(small.data.convertedAmount).toBe(2e-9);

      const large = await getFrankfurterExchangeRate(
        { from: "USD", to: "EUR", amount: 1e12 },
        { userId: "u1", requestId: "fx_large" }
      );
      expect(large.data.convertedAmount).toBe(2e11);
    } finally {
      setRealtimeCacheRedisForTests(null);
    }
  });

  it("preserves same-currency identity and classifies provider HTTP and transport failures", async () => {
    const key = buildRealtimeCacheKey("frankfurter", "latest", "public", {
      apiVersion: 2,
      from: "USD",
      to: "USD",
      datePath: "latest",
    });
    const store = new Map<string, string>([
      [
        key,
        JSON.stringify({
          value: { base: "USD", target: "USD", rate: 1, rateDate: "2026-11-29" },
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
      const identity = await getFrankfurterExchangeRate(
        { from: "USD", to: "USD", amount: 125.5 },
        { userId: "u1", requestId: "fx_identity" }
      );
      expect(identity.data).toMatchObject({
        base: "USD",
        target: "USD",
        rate: 1,
        amount: 125.5,
        convertedAmount: 125.5,
      });
    } finally {
      setRealtimeCacheRedisForTests(null);
    }

    expect(classifyRealtimeProviderTransportError("frankfurter", new Error("HTTP 400"))).toMatchObject({
      code: "PROVIDER_UNAVAILABLE",
      httpStatus: 400,
      transient: false,
    });
    expect(classifyRealtimeProviderTransportError("frankfurter", new Error("HTTP 404"))).toMatchObject({
      httpStatus: 404,
      transient: false,
    });
    expect(classifyRealtimeProviderTransportError("frankfurter", new Error("HTTP 429"))).toMatchObject({
      code: "RATE_LIMITED",
      httpStatus: 429,
      transient: true,
    });
    expect(classifyRealtimeProviderTransportError("frankfurter", new Error("HTTP 503"))).toMatchObject({
      httpStatus: 503,
      transient: true,
    });
    expect(classifyRealtimeProviderTransportError("frankfurter", new Error("HTTP 408"))).toMatchObject({
      code: "TIMEOUT",
      httpStatus: 408,
      transient: true,
    });
    expect(
      classifyRealtimeProviderTransportError("frankfurter", new SyntaxError("Invalid JSON"))
    ).toMatchObject({ code: "INVALID_RESPONSE", transient: false });
    expect(
      classifyRealtimeProviderTransportError(
        "frankfurter",
        Object.assign(new Error("DNS lookup temporarily failed"), { code: "EAI_AGAIN" })
      )
    ).toMatchObject({ code: "PROVIDER_UNAVAILABLE", transient: true });
  });

  it("integrates Frankfurter v2 success, identity conversion, and unsupported-pair handling with mocked HTTP", async () => {
    const originalUpsert = prisma.externalApiUsage.upsert;
    const store = new Map<string, string>();
    let upsertCount = 0;
    prisma.externalApiUsage.upsert = (async () => {
      upsertCount += 1;
      return { id: `fx_mock_${upsertCount}` };
    }) as never;
    setRealtimeCacheRedisForTests({
      get: async (key: string) => store.get(key) ?? null,
      set: async (key: string, value: string) => {
        store.set(key, value);
        return "OK";
      },
      del: async (key: string) => {
        store.delete(key);
        return 1;
      },
    } as never);
    setProviderPolicyRedisForTests({
      eval: async () => 1,
      zrem: async () => 1,
      get: async () => null,
      set: async () => "OK",
      del: async () => 1,
      incr: async () => 1,
      pexpire: async () => 1,
    } as never);
    setRealtimeJsonTransportForTests(async ({ url }) => {
      if (url.includes("/v2/rate/zzz/usd")) throw new Error("HTTP 404");
      if (url.includes("/v2/rate/usd/usd")) {
        return { date: "2026-11-29", base: "USD", quote: "USD", rate: 1 };
      }
      return { date: "2026-11-29", base: "USD", quote: "EUR", rate: 0.92 };
    });

    try {
      const request = { userId: "fx_mock_user", requestId: "fx_mock_eur" };
      const exchange = await getFrankfurterExchangeRate(
        { from: "USD", to: "EUR", amount: 10 },
        request
      );
      expect(exchange.data).toMatchObject({
        base: "USD",
        target: "EUR",
        rate: 0.92,
        convertedAmount: 9.2,
        rateDate: "2026-11-29",
      });

      const identity = await getFrankfurterExchangeRate(
        { from: "USD", to: "USD", amount: 25 },
        { ...request, requestId: "fx_mock_identity" }
      );
      expect(identity.data).toMatchObject({ rate: 1, convertedAmount: 25 });

      await expect(
        getFrankfurterExchangeRate(
          { from: "ZZZ", to: "USD" },
          { ...request, requestId: "fx_mock_unsupported" }
        )
      ).rejects.toMatchObject({
        code: "INVALID_INPUT",
        httpStatus: 404,
        transient: false,
      });
    } finally {
      setRealtimeJsonTransportForTests(null);
      setRealtimeCacheRedisForTests(null);
      setProviderPolicyRedisForTests(null);
      prisma.externalApiUsage.upsert = originalUpsert;
    }
  });

  it("retries transient provider failures only and stops immediately for invalid responses and cancellation", async () => {
    const originalUpsert = prisma.externalApiUsage.upsert;
    const store = new Map<string, string>();
    let upsertCount = 0;
    let calls = 0;
    let response: (signal?: AbortSignal) => Promise<unknown> = async () => ({});
    prisma.externalApiUsage.upsert = (async () => {
      upsertCount += 1;
      return { id: `failure_matrix_${upsertCount}` };
    }) as never;
    setRealtimeCacheRedisForTests({
      get: async (key: string) => store.get(key) ?? null,
      set: async (key: string, value: string) => {
        store.set(key, value);
        return "OK";
      },
      del: async (key: string) => {
        store.delete(key);
        return 1;
      },
    } as never);
    setProviderPolicyRedisForTests({
      eval: async () => 1,
      zrem: async () => 1,
      get: async () => null,
      set: async () => "OK",
      del: async () => 1,
      incr: async () => 1,
      pexpire: async () => 1,
    } as never);
    setRealtimeJsonTransportForTests(async ({ signal }) => {
      calls += 1;
      return response(signal);
    });

    const invoke = (requestId: string) =>
      getFrankfurterExchangeRate(
        { from: "USD", to: "EUR" },
        { userId: `failure_${requestId}`, requestId }
      );

    try {
      calls = 0;
      response = async () => {
        throw Object.assign(new Error("HTTP 503"), { httpStatus: 503 });
      };
      await expect(invoke("http_503")).rejects.toMatchObject({
        httpStatus: 503,
        transient: true,
      });
      expect(calls).toBe(3);

      calls = 0;
      response = async () => {
        throw Object.assign(new Error("HTTP 429"), {
          httpStatus: 429,
          retryAfter: "0.001",
        });
      };
      await expect(invoke("http_429")).rejects.toMatchObject({
        code: "RATE_LIMITED",
        httpStatus: 429,
        retryAfter: "0.001",
      });
      expect(calls).toBe(3);

      calls = 0;
      response = async () => {
        throw new Error("HTTP 400");
      };
      await expect(invoke("http_400")).rejects.toMatchObject({
        httpStatus: 400,
        transient: false,
      });
      expect(calls).toBe(1);

      calls = 0;
      response = async () => {
        throw new SyntaxError("Unexpected token in JSON");
      };
      await expect(invoke("malformed_json")).rejects.toMatchObject({
        code: "INVALID_RESPONSE",
        transient: false,
      });
      expect(calls).toBe(1);

      calls = 0;
      response = async () => {
        throw Object.assign(new Error("socket reset"), { code: "ECONNRESET" });
      };
      await expect(invoke("network_reset")).rejects.toMatchObject({
        code: "PROVIDER_UNAVAILABLE",
        transient: true,
      });
      expect(calls).toBe(3);

      calls = 0;
      response = async () => {
        throw new Error("Request timeout");
      };
      await expect(invoke("timeout")).rejects.toMatchObject({
        code: "TIMEOUT",
        transient: true,
      });
      expect(calls).toBe(3);

      calls = 0;
      const controller = new AbortController();
      let markTransportStarted!: () => void;
      const transportStarted = new Promise<void>((resolve) => {
        markTransportStarted = resolve;
      });
      response = (signal) =>
        new Promise((_, reject) => {
          signal?.addEventListener(
            "abort",
            () => reject(new Error("Request aborted")),
            { once: true }
          );
          markTransportStarted();
        });
      const cancelAfterStart = (async () => {
        await transportStarted;
        controller.abort();
      })();
      await expect(
        getFrankfurterExchangeRate(
          { from: "USD", to: "EUR" },
          {
            userId: "failure_cancelled",
            requestId: "cancelled",
            signal: controller.signal,
          }
        )
      ).rejects.toMatchObject({ transient: false });
      await cancelAfterStart;
      expect(calls).toBe(1);
    } finally {
      setRealtimeJsonTransportForTests(null);
      setRealtimeCacheRedisForTests(null);
      setProviderPolicyRedisForTests(null);
      prisma.externalApiUsage.upsert = originalUpsert;
    }
  });

  it("rejects impossible historical dates and malformed cached reference rates", async () => {
    expect(
      normalizeFrankfurterRate(
        { base: "USD", quote: "INR", rate: 92.62, date: "2026-11-29" },
        "USD",
        "INR"
      )
    ).toEqual({
      base: "USD",
      target: "INR",
      rate: 92.62,
      rateDate: "2026-11-29",
    });
    expect(() =>
      normalizeFrankfurterRate(
        { base: "USD", quote: "EUR", rate: 0.9, date: "2026-11-29" },
        "USD",
        "INR"
      )
    ).toThrow(RealtimeProviderError);

    await expect(
      getFrankfurterExchangeRate(
        { from: "USD", to: "EUR", date: "2026-02-31" },
        { userId: "u1", requestId: "fx_invalid_date" }
      )
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    const key = buildRealtimeCacheKey("frankfurter", "latest", "public", {
      apiVersion: 2,
      from: "USD",
      to: "EUR",
      datePath: "latest",
    });
    const store = new Map<string, string>([
      [
        key,
        JSON.stringify({
          value: { base: "USD", target: "EUR", rate: 0, rateDate: "2026-11-26" },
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
      await expect(
        getFrankfurterExchangeRate(
          { from: "USD", to: "EUR" },
          { userId: "u1", requestId: "fx_bad_cache" }
        )
      ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    } finally {
      setRealtimeCacheRedisForTests(null);
    }
  });

  it("registers geocode_weather_location in getRegisteredChatTools", () => {
    const tools = getRegisteredChatTools();
    expect(Object.keys(tools)).toContain("geocode_weather_location");
  });

  it("does not allow weather tool failures to become fabricated answers", async () => {
    const tools = getRegisteredChatTools({ userId: "u_weather" });
    const result = await tools.get_weather.execute!(
      {
        latitude: 28.6,
        longitude: 77.2,
        timezone: "Not/A_Timezone",
      },
      { toolCallId: "weather_failure", messages: [], context: {} as never }
    );
    expect(result).toMatchObject({
      doNotFabricate: true,
      instruction: expect.stringContaining("Do not invent weather"),
    });
  });
});
