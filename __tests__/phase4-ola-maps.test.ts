import { describe, expect, it } from "bun:test";
import {
  olaDirections,
  olaDistanceMatrix,
  olaElevation,
  olaGeocode,
  olaNearestRoads,
  olaPlaceDetails,
  olaPlacesAutocomplete,
  olaPlacesNearbySearch,
  olaPlacesTextSearch,
  olaReverseGeocode,
  olaRouteOptimizer,
  olaSnapToRoad,
} from "@/features/realtime/providers/ola-maps";
import { getRegisteredChatTools } from "@/features/tools/utils/tool-registry";

describe("Phase 4-L: Ola Maps Exclusive Integration", () => {
  it("throws AUTH_CONFIG_ERROR when OLA_MAPS_API_KEY is missing", async () => {
    const prev = process.env.OLA_MAPS_API_KEY;
    delete process.env.OLA_MAPS_API_KEY;
    try {
      await expect(
        olaPlacesTextSearch({ query: "Indiranagar Bengaluru" }, { userId: "u1", requestId: "ola_1" })
      ).rejects.toMatchObject({ code: "AUTH_CONFIG_ERROR", provider: "ola-maps" });
    } finally {
      if (prev !== undefined) process.env.OLA_MAPS_API_KEY = prev;
    }
  });

  it("validates coordinates, placeId, and 50-pair distance matrix limit", async () => {
    const prev = process.env.OLA_MAPS_API_KEY;
    process.env.OLA_MAPS_API_KEY = "test-ola-key";
    try {
      await expect(
        olaReverseGeocode(95, 77.5, { userId: "u1", requestId: "ola_2" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      await expect(
        olaPlaceDetails("x", { userId: "u1", requestId: "ola_3" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      await expect(
        olaGeocode("   ", { userId: "u1", requestId: "ola_4" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      await expect(
        olaPlacesAutocomplete({ query: "" }, { userId: "u1", requestId: "ola_5" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      await expect(
        olaDirections(
          { originLat: 100, originLng: 77, destLat: 12, destLng: 77 },
          { userId: "u1", requestId: "ola_6" }
        )
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      await expect(
        olaElevation(-95, 77, { userId: "u1", requestId: "ola_7" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      await expect(
        olaPlacesNearbySearch({ latitude: 95, longitude: 77 }, { userId: "u1", requestId: "ola_nearby_1" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      const origins = Array.from({ length: 8 }, (_, i) => `12.${i},77.${i}`);
      const destinations = Array.from({ length: 7 }, (_, i) => `13.${i},77.${i}`);
      await expect(
        olaDistanceMatrix({ origins, destinations }, { userId: "u1", requestId: "ola_8" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    } finally {
      if (prev !== undefined) process.env.OLA_MAPS_API_KEY = prev;
      else delete process.env.OLA_MAPS_API_KEY;
    }
  });

  it("registers Ola Maps location tools in getRegisteredChatTools and enforces userId", async () => {
    const tools = getRegisteredChatTools();
    for (const name of [
      "search_places",
      "geocode_location",
      "reverse_geocode",
      "get_place_details",
      "get_directions",
      "get_distance_matrix",
      "get_route_optimization",
    ]) {
      expect(Object.keys(tools)).toContain(name);
    }
    const unauth = await tools.search_places.execute!(
      { query: "cafe" },
      { toolCallId: "t1", messages: [], context: {} as never }
    );
    expect(unauth).toEqual({ error: "Unauthorized tool context" });
  });

  it("validates Roads inputs and rejects >50 points explicitly without truncation", async () => {
    const prev = process.env.OLA_MAPS_API_KEY;
    process.env.OLA_MAPS_API_KEY = "test_ola_key";
    try {
      await expect(
        olaNearestRoads([], { userId: "u1", requestId: "roads_1" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      await expect(
        olaSnapToRoad([{ latitude: 12.97, longitude: 77.59 }], { userId: "u1", requestId: "roads_2" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      await expect(
        olaNearestRoads([{ latitude: 95, longitude: 77.59 }], { userId: "u1", requestId: "roads_3" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      const fiftyOne = Array.from({ length: 51 }, (_, i) => ({ latitude: 12.9 + i * 0.001, longitude: 77.5 }));
      const hundredOne = Array.from({ length: 101 }, (_, i) => ({ latitude: 12.9 + i * 0.001, longitude: 77.5 }));
      await expect(
        olaNearestRoads(hundredOne, { userId: "u1", requestId: "roads_4" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      await expect(
        olaSnapToRoad(fiftyOne, { userId: "u1", requestId: "roads_5" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    } finally {
      if (prev !== undefined) process.env.OLA_MAPS_API_KEY = prev;
      else delete process.env.OLA_MAPS_API_KEY;
    }
  });

  it("validates route_optimizer inputs (min 2, max 25, valid coordinates)", async () => {
    const prev = process.env.OLA_MAPS_API_KEY;
    process.env.OLA_MAPS_API_KEY = "test_ola_key";
    try {
      await expect(
        olaRouteOptimizer([], { userId: "u1", requestId: "opt_1" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      await expect(
        olaRouteOptimizer([{ latitude: 12.9716, longitude: 77.5946 }], { userId: "u1", requestId: "opt_2" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      const tooMany = Array.from({ length: 26 }, (_, i) => ({ latitude: 12.9 + i * 0.001, longitude: 77.5 }));
      await expect(
        olaRouteOptimizer(tooMany, { userId: "u1", requestId: "opt_3" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      await expect(
        olaRouteOptimizer([{ latitude: 95, longitude: 77.5946 }], { userId: "u1", requestId: "opt_4" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      await expect(
        olaRouteOptimizer([{ latitude: 12.9716, longitude: 200 }], { userId: "u1", requestId: "opt_5" })
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    } finally {
      if (prev !== undefined) process.env.OLA_MAPS_API_KEY = prev;
      else delete process.env.OLA_MAPS_API_KEY;
    }
  });

  it("registers get_route_optimization in getRegisteredChatTools and enforces userId", async () => {
    const tools = getRegisteredChatTools();
    expect(Object.keys(tools)).toContain("get_route_optimization");
    const unauth = await tools.get_route_optimization.execute!({ locations: [] }, { toolCallId: "t1", messages: [], context: {} as never });
    expect(unauth).toEqual({ error: "Unauthorized tool context" });
  });
});
