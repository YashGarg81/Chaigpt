import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  buildRealtimeCacheKey,
  setRealtimeCacheRedisForTests,
} from "@/features/realtime/cache";
import { setRealtimeJsonTransportForTests } from "@/features/realtime/http";
import { olaPlacesTextSearch } from "@/features/realtime/providers/ola-maps";
import { RealtimeProviderError } from "@/features/realtime/types";
import { setProviderPolicyRedisForTests } from "@/features/tools/utils/provider-policy";
import { getRegisteredChatTools } from "@/features/tools/utils/tool-registry";
import { prisma } from "@/lib/db";
import {
  getGeolocationErrorMessage,
  getGeolocationPermissionState,
  parseUserLocation,
  requestCurrentBrowserLocation,
  requestsCurrentLocation,
} from "@/features/maps/utils/user-location";

const ORIGINAL_KEY = process.env.OLA_MAPS_API_KEY;

const TEST_CTX = {
  userId: "user_test_1",
  conversationId: "conv_test_1",
  requestId: "req_test_1",
};

describe("Phase 4-L: search_places & olaPlacesTextSearch regression suite", () => {
  beforeEach(() => {
    process.env.OLA_MAPS_API_KEY = "test_ola_key_for_unit_tests";
  });

  afterEach(() => {
    process.env.OLA_MAPS_API_KEY = ORIGINAL_KEY;
  });

  it("throws INVALID_INPUT for empty query or out-of-range coordinates", async () => {
    await expect(olaPlacesTextSearch({ query: "   " }, TEST_CTX)).rejects.toThrow(
      RealtimeProviderError
    );
    await expect(
      olaPlacesTextSearch({ query: "cafe", latitude: 999, longitude: 77 }, TEST_CTX)
    ).rejects.toThrow(RealtimeProviderError);
  });

  it("throws AUTH_CONFIG_ERROR when OLA_MAPS_API_KEY is missing", async () => {
    delete process.env.OLA_MAPS_API_KEY;
    await expect(olaPlacesTextSearch({ query: "Indiranagar" }, TEST_CTX)).rejects.toThrow(
      RealtimeProviderError
    );
  });

  it("registers search_places and nearby_places in getRegisteredChatTools", async () => {
    const tools = getRegisteredChatTools({ userId: "user_test_1", conversationId: "conv_test_1" });
    expect(tools.search_places).toBeDefined();
    expect(tools.nearby_places).toBeDefined();

    const unauthTools = getRegisteredChatTools({});
    const unauthRes = (await unauthTools.search_places.execute!(
      { query: "Indiranagar" },
      { toolCallId: "tc_unauth", messages: [], context: {} as never }
    )) as { error?: string };
    expect(unauthRes.error).toBe("Unauthorized tool context");
  });

  it("recognizes near-me requests and rejects stale or malformed browser coordinates", () => {
    const now = 1_800_000_000_000;
    expect(requestsCurrentLocation("Find coffee shops near me")).toBe(true);
    expect(requestsCurrentLocation("Find nearby pharmacies")).toBe(true);
    expect(requestsCurrentLocation("Show parks around my location")).toBe(true);
    expect(requestsCurrentLocation("Find coffee shops in Pune")).toBe(false);
    expect(getGeolocationErrorMessage(1)).toContain(
      "no permission prompt will appear"
    );
    expect(
      parseUserLocation(
        { latitude: 28.6139, longitude: 77.209, capturedAt: now },
        now
      )
    ).toEqual({ latitude: 28.6139, longitude: 77.209, capturedAt: now });
    expect(
      parseUserLocation(
        { latitude: 28.6139, longitude: 77.209, capturedAt: now - 121_000 },
        now
      )
    ).toBeNull();
    expect(
      parseUserLocation(
        { latitude: 91, longitude: 77.209, capturedAt: now },
        now
      )
    ).toBeNull();
  });

  it("checks browser location permission without requesting device coordinates", async () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(
      globalThis,
      "navigator"
    );
    let geolocationRequested = false;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        permissions: {
          query: async () => ({ state: "denied" }),
        },
        geolocation: {
          getCurrentPosition: (_success: unknown, error: (error: { code: number }) => void) => {
            geolocationRequested = true;
            error({ code: 1 });
          },
        },
      },
    });

    try {
      expect(await getGeolocationPermissionState()).toBe("denied");
      await expect(requestCurrentBrowserLocation()).rejects.toThrow(
        "Location access is blocked"
      );
      expect(geolocationRequested).toBe(true);
    } finally {
      if (originalNavigator) {
        Object.defineProperty(globalThis, "navigator", originalNavigator);
      } else {
        Reflect.deleteProperty(globalThis, "navigator");
      }
    }
  });

  it("uses the current device location and fetches fresh nearby results from Ola Maps", async () => {
    const previousKey = process.env.OLA_MAPS_API_KEY;
    const originalUpsert = prisma.externalApiUsage.upsert;
    const now = Date.now();
    const currentLocation = {
      latitude: 28.6139,
      longitude: 77.209,
      capturedAt: now,
    };
    const cacheStore = new Map<string, string>([
      [
        buildRealtimeCacheKey("ola-maps", "nearby_search", "public", {
          lat: currentLocation.latitude,
          lng: currentLocation.longitude,
          radius: 2000,
          types: "",
          keyword: "coffee",
          maxResults: 5,
        }),
        JSON.stringify({
          value: { places: [{ name: "Stale result" }] },
          cachedAt: new Date(now).toISOString(),
          ttlSeconds: 600,
        }),
      ],
    ]);
    let cacheReads = 0;
    let cacheWrites = 0;
    const requestedUrls: URL[] = [];

    process.env.OLA_MAPS_API_KEY = "test_ola_key_for_nearby";
    prisma.externalApiUsage.upsert = (async () => ({ id: "ola_nearby_test" })) as never;
    setRealtimeCacheRedisForTests({
      get: async (key: string) => {
        cacheReads += 1;
        return cacheStore.get(key) ?? null;
      },
      set: async (key: string, value: string) => {
        cacheWrites += 1;
        cacheStore.set(key, value);
        return "OK";
      },
      del: async (key: string) => {
        cacheStore.delete(key);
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
      requestedUrls.push(new URL(url));
      const place = {
        place_id: "cafe_1",
        name: "Live Cafe",
        formatted_address: "Central Delhi",
        geometry: { location: { lat: 28.614, lng: 77.21 } },
      };
      return url.includes("/nearbysearch")
        ? {
            status: "OK",
            predictions: [
              place,
            ],
          }
        : {
            status: "OK",
            results: [
              place,
            ],
          };
    });

    try {
      const tools = getRegisteredChatTools({
        userId: "user_test_1",
        conversationId: "conv_test_1",
        currentLocation,
      });
      const nearbyResult = await tools.nearby_places.execute!(
        { keyword: "coffee", latitude: 0, longitude: 0 },
        { toolCallId: "nearby_live_test", messages: [], context: {} as never }
      );
      const textSearchResult = await tools.search_places.execute!(
        { query: "coffee", latitude: 0, longitude: 0 },
        { toolCallId: "text_search_live_test", messages: [], context: {} as never }
      );

      expect(requestedUrls.map((url) => url.searchParams.get("location"))).toEqual([
        "28.6139,77.209",
        "28.6139,77.209",
      ]);
      expect(nearbyResult).toMatchObject({
        freshness: "live",
        data: { places: [{ name: "Live Cafe" }] },
      });
      expect(textSearchResult).toMatchObject({
        freshness: "live",
        data: { places: [{ name: "Live Cafe" }] },
      });
      expect(cacheReads).toBe(0);
      expect(cacheWrites).toBe(0);
    } finally {
      setRealtimeJsonTransportForTests(null);
      setRealtimeCacheRedisForTests(null);
      setProviderPolicyRedisForTests(null);
      prisma.externalApiUsage.upsert = originalUpsert;
      if (previousKey !== undefined) process.env.OLA_MAPS_API_KEY = previousKey;
      else delete process.env.OLA_MAPS_API_KEY;
    }
  });
});
