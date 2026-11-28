import { describe, expect, it } from "bun:test";
import {
  buildRealtimeCacheKey,
  setRealtimeCacheRedisForTests,
} from "@/features/realtime/cache";
import {
  describeWmoWeatherCode,
  geocodeWeatherLocation,
} from "@/features/realtime/providers/open-meteo";
import { getFrankfurterExchangeRate } from "@/features/realtime/providers/frankfurter";
import { getRegisteredChatTools } from "@/features/tools/utils/tool-registry";

describe("Phase 4-W: Weather Geocoding, WMO Codes & Currency Formatting", () => {
  it("maps WMO weather codes deterministically", () => {
    expect(describeWmoWeatherCode(0)).toBe("Clear sky");
    expect(describeWmoWeatherCode(61)).toBe("Slight rain");
    expect(describeWmoWeatherCode(95)).toBe("Thunderstorm");
    expect(describeWmoWeatherCode(null)).toBe("Unknown");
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
          cachedAt: "2026-11-27T12:00:00.000Z",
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
      from: "USD",
      to: "EUR",
      datePath: "latest",
    });
    const store = new Map<string, string>([
      [
        key,
        JSON.stringify({
          value: { base: "USD", target: "EUR", rate: 0.91116, rateDate: "2026-11-26" },
          cachedAt: "2026-11-27T12:00:00.000Z",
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

  it("registers geocode_weather_location in getRegisteredChatTools", () => {
    const tools = getRegisteredChatTools();
    expect(Object.keys(tools)).toContain("geocode_weather_location");
  });
});
