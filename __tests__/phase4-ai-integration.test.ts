import { describe, expect, it } from "bun:test";
import { getRegisteredChatTools } from "@/features/tools/utils/tool-registry";
import { setRealtimeCacheRedisForTests } from "@/features/realtime/cache";
import { setRealtimeJsonTransportForTests } from "@/features/realtime/http";
import {
  PROVIDER_POLICIES,
  setProviderPolicyRedisForTests,
} from "@/features/tools/utils/provider-policy";
import { prisma } from "@/lib/db";

const unix = (timestamp: string) => Date.parse(timestamp) / 1000;

describe("Phase 4 AI tool integration", () => {
  it("executes geocoding, weather, currency, and Ola directions with mocked provider HTTP", async () => {
    const originalOlaKey = process.env.OLA_MAPS_API_KEY;
    const weatherPolicy = PROVIDER_POLICIES["open-meteo"];
    const originalWeatherPolicy = {
      commercialEligibility: weatherPolicy.commercialEligibility,
      pricingStatus: weatherPolicy.pricingStatus,
      productionActivationPermitted: weatherPolicy.productionActivationPermitted,
    };
    const originalUpsert = prisma.externalApiUsage.upsert;
    const store = new Map<string, string>();
    let usageCount = 0;
    process.env.OLA_MAPS_API_KEY = "test_ola_key";
    weatherPolicy.commercialEligibility = "PERMITTED";
    weatherPolicy.pricingStatus = "VERIFIED";
    weatherPolicy.productionActivationPermitted = true;
    prisma.externalApiUsage.upsert = (async () => {
      usageCount += 1;
      return { id: `phase4_tool_usage_${usageCount}` };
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
      if (url.includes("geocoding-api.open-meteo.com/v1/search")) {
        return {
          results: [
            {
              name: "München",
              country: "Germany",
              latitude: 48.137,
              longitude: 11.575,
              timezone: "Europe/Berlin",
            },
          ],
        };
      }
      if (url.includes("api.open-meteo.com/v1/forecast")) {
        const request = new URL(url);
        return {
          latitude: Number(request.searchParams.get("latitude")),
          longitude: Number(request.searchParams.get("longitude")),
          timezone: request.searchParams.get("timezone"),
          current: {
            time: unix("2026-11-29T10:00:00Z"),
            temperature_2m: 8,
            precipitation: 0.4,
            cloud_cover: 50,
          },
          hourly: {
            time: [unix("2026-11-29T10:00:00Z")],
            temperature_2m: [8],
            precipitation: [0.4],
            precipitation_probability: [30],
          },
          daily: {
            time: [unix("2026-11-28T23:00:00Z")],
            temperature_2m_max: [10],
            temperature_2m_min: [4],
            precipitation_sum: [1.2],
            precipitation_probability_max: [40],
          },
        };
      }
      if (url.includes("api.frankfurter.dev/v2/rate/usd/eur")) {
        return { date: "2026-11-28", base: "USD", quote: "EUR", rate: 0.92 };
      }
      if (url.includes("api.olamaps.io/routing/v1/directions")) {
        return {
          routes: [
            {
              legs: [
                {
                  distance: 1200,
                  duration: 180,
                  steps: [
                    {
                      instructions: "Continue north",
                      start_location: { lat: 28.6, lng: 77.2 },
                      end_location: { lat: 28.61, lng: 77.21 },
                    },
                  ],
                },
              ],
            },
          ],
        };
      }
      throw new Error("Unexpected mocked provider request");
    });

    try {
      const tools = getRegisteredChatTools({
        userId: "phase4-tool-user",
        conversationId: "phase4-tool-conversation",
      });
      const invocation = (toolCallId: string) => ({
        toolCallId,
        messages: [],
        context: {} as never,
      });

      const geocoded = await tools.geocode_weather_location.execute!(
        { name: "München" },
        invocation("phase4-geocode")
      );
      expect(geocoded).toMatchObject({
        provider: "open-meteo",
        data: {
          query: "München",
          matches: [
            {
              name: "München",
              latitude: 48.137,
              longitude: 11.575,
              timezone: "Europe/Berlin",
            },
          ],
        },
      });

      const weather = await tools.get_weather.execute!(
        {
          latitude: 48.137,
          longitude: 11.575,
          timezone: "Europe/Berlin",
          forecastDays: 2,
        },
        invocation("phase4-weather")
      );
      expect(weather).toMatchObject({
        provider: "open-meteo",
        data: {
          timezone: "Europe/Berlin",
          current: {
            time: "2026-11-29T11:00:00+01:00",
            temperatureC: 8,
            precipitationMm: 0.4,
          },
          hourly: [{ precipitationProbability: 30, precipitationMm: 0.4 }],
          daily: [{ date: "2026-11-29", precipitationProbabilityMax: 40 }],
        },
      });

      // "Weather near me": a device location supplied with the request is
      // already validated server-side, so get_weather must accept it without a
      // prior geocode_weather_location call.
      const locationTools = getRegisteredChatTools({
        userId: "phase4-tool-user",
        conversationId: "phase4-tool-conversation",
        currentLocation: {
          latitude: 19.076,
          longitude: 72.8777,
          capturedAt: Date.now(),
        },
        requiresCurrentLocation: true,
      });
      const localWeather = await locationTools.get_weather.execute!(
        { latitude: 19.076, longitude: 72.8777, timezone: "Asia/Kolkata" },
        invocation("phase4-weather-current-location")
      );
      expect(localWeather).not.toMatchObject({ doNotFabricate: true });
      expect(localWeather).toMatchObject({ provider: "open-meteo" });

      const currency = await tools.convert_currency.execute!(
        { from: "USD", to: "EUR", amount: 10 },
        invocation("phase4-currency")
      );
      expect(currency).toMatchObject({
        provider: "frankfurter",
        data: { rate: 0.92, convertedAmount: 9.2, rateDate: "2026-11-28" },
      });

      const directions = await tools.get_directions.execute!(
        {
          originLat: 28.6,
          originLng: 77.2,
          destLat: 28.61,
          destLng: 77.21,
          mode: "driving",
        },
        invocation("phase4-directions")
      );
      expect(directions).toMatchObject({
        provider: "ola-maps",
        data: {
          distanceMeters: 1200,
          routeCoordinates: [
            [77.2, 28.6],
            [77.21, 28.61],
          ],
        },
      });
      // geocode + weather + current-location weather + currency + directions
      expect(usageCount).toBe(5);
    } finally {
      setRealtimeJsonTransportForTests(null);
      setRealtimeCacheRedisForTests(null);
      setProviderPolicyRedisForTests(null);
      prisma.externalApiUsage.upsert = originalUpsert;
      weatherPolicy.commercialEligibility = originalWeatherPolicy.commercialEligibility;
      weatherPolicy.pricingStatus = originalWeatherPolicy.pricingStatus;
      weatherPolicy.productionActivationPermitted =
        originalWeatherPolicy.productionActivationPermitted;
      if (originalOlaKey === undefined) delete process.env.OLA_MAPS_API_KEY;
      else process.env.OLA_MAPS_API_KEY = originalOlaKey;
    }
  });
});
