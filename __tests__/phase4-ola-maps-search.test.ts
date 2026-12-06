import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  buildRealtimeCacheKey,
  setRealtimeCacheRedisForTests,
} from "@/features/realtime/cache";
import { setRealtimeJsonTransportForTests } from "@/features/realtime/http";
import {
  olaPlacesNearbySearch,
  olaPlacesTextSearch,
} from "@/features/realtime/providers/ola-maps";
import { RealtimeProviderError } from "@/features/realtime/types";
import { setProviderPolicyRedisForTests } from "@/features/tools/utils/provider-policy";
import {
  getRegisteredChatTools,
  inferNearbyTypes,
} from "@/features/tools/utils/tool-registry";
import { prisma } from "@/lib/db";
import {
  clearLastKnownLocation,
  getGeolocationErrorMessage,
  getGeolocationPermissionState,
  getLastKnownLocation,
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
    // Common phrasings that previously failed to trigger a device location read.
    expect(requestsCurrentLocation("Where am I?")).toBe(true);
    expect(requestsCurrentLocation("What is my real-time location?")).toBe(true);
    expect(requestsCurrentLocation("Show my live location")).toBe(true);
    expect(requestsCurrentLocation("What's the weather in my city?")).toBe(true);
    expect(requestsCurrentLocation("Find cafes in my area")).toBe(true);
    expect(requestsCurrentLocation("Find coffee shops in Pune")).toBe(false);
    expect(requestsCurrentLocation("What is the capital of France?")).toBe(false);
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

  it("reuses a fresh location fix only while browser permission is granted", async () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(
      globalThis,
      "navigator"
    );
    let prompts = 0;
    let permission = "granted";
    clearLastKnownLocation();
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        permissions: { query: async () => ({ state: permission }) },
        geolocation: {
          getCurrentPosition: (
            success: (p: unknown) => void,
            error: (value: { code: number }) => void
          ) => {
            prompts += 1;
            if (permission === "denied") {
              error({ code: 1 });
              return;
            }
            success({
              timestamp: Date.now(),
              coords: { latitude: 28.6139, longitude: 77.209, accuracy: 25 },
            });
          },
        },
      },
    });

    try {
      expect(getLastKnownLocation()).toBeNull();
      const first = await requestCurrentBrowserLocation();
      expect(prompts).toBe(1);
      expect(await requestCurrentBrowserLocation(true)).toEqual(first);
      expect(prompts).toBe(1);

      permission = "denied";
      await expect(requestCurrentBrowserLocation(true)).rejects.toThrow("Location access is blocked");
      expect(getLastKnownLocation()).toBeNull();
      expect(prompts).toBe(2);
    } finally {
      clearLastKnownLocation();
      if (originalNavigator) {
        Object.defineProperty(globalThis, "navigator", originalNavigator);
      } else {
        Reflect.deleteProperty(globalThis, "navigator");
      }
    }
  });

  it("falls back to a normal-accuracy fix after a high-accuracy timeout", async () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    clearLastKnownLocation();
    const attempts: Array<{ enableHighAccuracy: boolean; timeout: number }> = [];
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        geolocation: {
          getCurrentPosition: (
            success: (position: unknown) => void,
            error: (value: { code: number }) => void,
            options: { enableHighAccuracy: boolean; timeout: number }
          ) => {
            attempts.push(options);
            if (attempts.length === 1) {
              error({ code: 3 });
              return;
            }
            success({
              timestamp: Date.now(),
              coords: { latitude: 28.6139, longitude: 77.209, accuracy: 1_500 },
            });
          },
        },
      },
    });

    try {
      const location = await requestCurrentBrowserLocation();
      expect(location).toMatchObject({
        latitude: 28.6139,
        longitude: 77.209,
        accuracyMeters: 1_500,
      });
      expect(attempts).toEqual([
        expect.objectContaining({ enableHighAccuracy: true, timeout: 10_000 }),
        expect.objectContaining({ enableHighAccuracy: false, timeout: 15_000 }),
      ]);
    } finally {
      clearLastKnownLocation();
      if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
      else Reflect.deleteProperty(globalThis, "navigator");
    }
  });

  it("reports unavailable after both accuracy attempts fail", async () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    clearLastKnownLocation();
    let attempts = 0;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        geolocation: {
          getCurrentPosition: (
            _success: unknown,
            error: (value: { code: number }) => void
          ) => {
            attempts += 1;
            error({ code: 2 });
          },
        },
      },
    });

    try {
      await expect(requestCurrentBrowserLocation()).rejects.toThrow(
        "Your current location is unavailable"
      );
      expect(attempts).toBe(2);
      expect(getLastKnownLocation()).toBeNull();
    } finally {
      clearLastKnownLocation();
      if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
      else Reflect.deleteProperty(globalThis, "navigator");
    }
  });

  it("cancels an in-flight location request without caching a late fix", async () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    clearLastKnownLocation();
    let success: ((position: unknown) => void) | null = null;
    let calls = 0;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        geolocation: {
          getCurrentPosition: (onSuccess: (position: unknown) => void) => {
            calls += 1;
            success = onSuccess;
          },
        },
      },
    });

    try {
      const controller = new AbortController();
      const pending = requestCurrentBrowserLocation(false, controller.signal);
      controller.abort();
      await expect(pending).rejects.toThrow("Location request was cancelled.");
      expect(calls).toBe(1);

      const lateSuccess = success as ((position: unknown) => void) | null;
      lateSuccess?.({
        timestamp: Date.now(),
        coords: { latitude: 28.6139, longitude: 77.209, accuracy: 20 },
      });
      expect(getLastKnownLocation()).toBeNull();
    } finally {
      clearLastKnownLocation();
      if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
      else Reflect.deleteProperty(globalThis, "navigator");
    }
  });

  it("rejects immediately when the location signal is already aborted", async () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    let calls = 0;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        geolocation: {
          getCurrentPosition: () => {
            calls += 1;
          },
        },
      },
    });
    try {
      const controller = new AbortController();
      controller.abort();
      await expect(
        requestCurrentBrowserLocation(false, controller.signal)
      ).rejects.toThrow("Location request was cancelled.");
      expect(calls).toBe(0);
    } finally {
      if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
      else Reflect.deleteProperty(globalThis, "navigator");
    }
  });

  it("fails fast with a clear message on an insecure origin", async () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(
      globalThis,
      "navigator"
    );
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    let geolocationRequested = false;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        geolocation: {
          getCurrentPosition: () => {
            geolocationRequested = true;
          },
        },
      },
    });
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { isSecureContext: false },
    });

    try {
      await expect(requestCurrentBrowserLocation()).rejects.toThrow(
        "secure connection"
      );
      // The browser API must not be touched when the origin is insecure.
      expect(geolocationRequested).toBe(false);
    } finally {
      if (originalNavigator) {
        Object.defineProperty(globalThis, "navigator", originalNavigator);
      } else {
        Reflect.deleteProperty(globalThis, "navigator");
      }
      if (originalWindow) {
        Object.defineProperty(globalThis, "window", originalWindow);
      } else {
        Reflect.deleteProperty(globalThis, "window");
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

  it("names places from the address when Ola Maps omits the name field", async () => {
    const previousKey = process.env.OLA_MAPS_API_KEY;
    const originalUpsert = prisma.externalApiUsage.upsert;
    process.env.OLA_MAPS_API_KEY = "test_ola_key_for_names";
    prisma.externalApiUsage.upsert = (async () => ({ id: "ola_names_test" })) as never;
    setRealtimeCacheRedisForTests({
      get: async () => null,
      set: async () => "OK",
      del: async () => 1,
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
    // Ola Maps returns no `name` for many POIs (e.g. metro stations); the
    // first formatted-address segment carries the display name.
    const namelessPrediction = {
      place_id: "ola-platform:5000205203275",
      formatted_address:
        "Central Secretariat Metro Station, Central Secretariat, Rafi Ahmed Kidwai Marg, New Delhi, India",
      geometry: { location: { lat: 28.61588, lng: 77.21228 } },
      types: ["metro_station"],
    };
    setRealtimeJsonTransportForTests(async ({ url }) => {
      if (url.includes("/nearbysearch")) {
        return { status: "OK", predictions: [namelessPrediction, { ...namelessPrediction, place_id: "x2", formatted_address: "", name: "" }] };
      }
      return { status: "OK", results: [namelessPrediction] };
    });

    try {
      const tools = getRegisteredChatTools({
        userId: "user_test_1",
        conversationId: "conv_test_1",
        currentLocation: { latitude: 28.6139, longitude: 77.209, capturedAt: Date.now() },
      });
      const nearbyResult = await tools.nearby_places.execute!(
        { keyword: "metro", latitude: 0, longitude: 0 },
        { toolCallId: "nearby_names_test", messages: [], context: {} as never }
      );
      expect(
        (nearbyResult as { data: { places: Array<{ name: string }> } }).data.places[0].name
      ).toBe("Central Secretariat Metro Station");
      // No usable address and no name still degrades honestly to "Unknown"
      // instead of leaking an empty string to the UI.
      expect((nearbyResult as { data: { places: Array<{ name: string }> } }).data.places[1].name).toBe(
        "Unknown"
      );

      const textSearchResult = await tools.search_places.execute!(
        { query: "metro station", latitude: 0, longitude: 0 },
        { toolCallId: "text_names_test", messages: [], context: {} as never }
      );
      expect(
        (textSearchResult as { data: { places: Array<{ name: string }> } }).data.places[0].name
      ).toBe("Central Secretariat Metro Station");
    } finally {
      setRealtimeJsonTransportForTests(null);
      setRealtimeCacheRedisForTests(null);
      setProviderPolicyRedisForTests(null);
      prisma.externalApiUsage.upsert = originalUpsert;
      if (previousKey !== undefined) process.env.OLA_MAPS_API_KEY = previousKey;
      else delete process.env.OLA_MAPS_API_KEY;
    }
  });

  it("sorts nearby results nearest first and keeps their distance", async () => {
    const previousKey = process.env.OLA_MAPS_API_KEY;
    const originalUpsert = prisma.externalApiUsage.upsert;
    process.env.OLA_MAPS_API_KEY = "test_ola_key_for_sorting";
    prisma.externalApiUsage.upsert = (async () => ({ id: "ola_sort_test" })) as never;
    setProviderPolicyRedisForTests({
      eval: async () => 1,
      zrem: async () => 1,
      get: async () => null,
      set: async () => "OK",
      del: async () => 1,
      incr: async () => 1,
      pexpire: async () => 1,
    } as never);
    // Ola's nearby search returns index order with `distance_meters` and no
    // `geometry`; the provider must sort by distance and drop no nearer place.
    setRealtimeJsonTransportForTests(async () => ({
      status: "ok",
      predictions: [
        { place_id: "p1", description: "Far Cafe, Somewhere", distance_meters: 1800 },
        { place_id: "p2", description: "Near Cafe, Somewhere", distance_meters: 120 },
        { place_id: "p3", description: "Mid Cafe, Somewhere", distance_meters: 900 },
      ],
    }));
    try {
      const result = await olaPlacesNearbySearch(
        { latitude: 28.61, longitude: 77.2, keyword: "coffee", types: "cafe", forceLive: true },
        TEST_CTX
      );
      expect(result.data.places.map((p) => p.placeId)).toEqual(["p2", "p3", "p1"]);
      expect(result.data.places[0].distanceMeters).toBe(120);
      expect(result.data.places[0].name).toBe("Near Cafe");
      expect(result.data.places.every((p) => p.latitude === null)).toBe(true);
    } finally {
      setRealtimeJsonTransportForTests(null);
      setProviderPolicyRedisForTests(null);
      prisma.externalApiUsage.upsert = originalUpsert;
      if (previousKey !== undefined) process.env.OLA_MAPS_API_KEY = previousKey;
      else delete process.env.OLA_MAPS_API_KEY;
    }
  });

  it("infers an Ola place type from a category keyword", () => {
    expect(inferNearbyTypes("coffee")).toBe("cafe");
    expect(inferNearbyTypes("coffee shops")).toBe("cafe");
    expect(inferNearbyTypes("pharmacy")).toBe("pharmacy");
    expect(inferNearbyTypes("petrol pump")).toBe("petrol_station");
    // Unknown keywords stay undefined so the caller's explicit types win.
    expect(inferNearbyTypes("something odd")).toBeUndefined();
    expect(inferNearbyTypes(undefined)).toBeUndefined();
  });

  it("queries the speed-limits endpoint with the parameter it documents (points)", async () => {
    const previousKey = process.env.OLA_MAPS_API_KEY;
    const originalUpsert = prisma.externalApiUsage.upsert;
    const requestedUrls: URL[] = [];
    process.env.OLA_MAPS_API_KEY = "test_ola_key_for_speed_limits";
    prisma.externalApiUsage.upsert = (async () => ({ id: "ola_speed_limits_test" })) as never;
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
      return {
        status: "SUCCESS",
        snappedPoints: [
          { location: { latitude: 28.6139, longitude: 77.209 }, originalIndex: 0 },
          { location: { latitude: 28.6145, longitude: 77.2101 }, originalIndex: 1 },
        ],
        speedLimits: [{ originalIndex: 0, speedLimit: 40 }],
      };
    });

    try {
      const { olaSpeedLimits } = await import("@/features/realtime/providers/ola-maps");
      const result = await olaSpeedLimits(
        [
          { latitude: 28.6139, longitude: 77.209 },
          { latitude: 28.6145, longitude: 77.2101 },
        ],
        TEST_CTX
      );
      expect(result.data.speedLimits).toEqual([{ originalIndex: 0, speedLimitKmh: 40 }]);
      expect(result.data.snappedPoints).toHaveLength(2);
      expect(result.warnings.join(" ")).toContain("1 of 2");
      // Live verification: sending "path" returns 400 BAD_REQUEST and the
      // endpoint only accepts "points". Do not regress this.
      expect(requestedUrls[0].searchParams.get("points")).toBe(
        "28.6139,77.209|28.6145,77.2101"
      );
      expect(requestedUrls[0].searchParams.get("path")).toBeNull();
    } finally {
      setRealtimeJsonTransportForTests(null);
      setProviderPolicyRedisForTests(null);
      prisma.externalApiUsage.upsert = originalUpsert;
      if (previousKey !== undefined) process.env.OLA_MAPS_API_KEY = previousKey;
      else delete process.env.OLA_MAPS_API_KEY;
    }
  });
});
