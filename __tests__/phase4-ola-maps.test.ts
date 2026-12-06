import { describe, expect, it } from "bun:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatMessages } from "@/features/conversation/components/chat-messages";
import {
  olaDirections,
  olaDistanceMatrix,
  olaElevation,
  olaGeocode,
  olaFleetPlanner,
  olaStreetView,
  olaAdvancedPlaceDetails,
  olaAdvancedPlacesSearch,
  olaManageGeofence,
  olaNearestRoads,
  olaPlaceDetails,
  olaPlacesAutocomplete,
  olaPlacesNearbySearch,
  olaPlacesTextSearch,
  olaReverseGeocode,
  olaRouteOptimizer,
  olaSnapToRoad,
} from "@/features/realtime/providers/ola-maps";
import { setRealtimeJsonTransportForTests } from "@/features/realtime/http";
import { setProviderPolicyRedisForTests } from "@/features/tools/utils/provider-policy";
import { getRegisteredChatTools } from "@/features/tools/utils/tool-registry";
import { prisma } from "@/lib/db";
import {
  InvalidMapsRequestBodyEncodingError,
  MapsRequestBodyTooLargeError,
  readMapsRequestBody,
  validateMapsActionInput,
} from "@/features/maps/utils/validation";
import { RealtimeProviderError } from "@/features/realtime/types";
import { readBoundedJson, RequestBodyTooLargeError } from "@/lib/request-body";
import { PINNED_HTTP_NO_CONTENT, SafePinnedHttpStatusError } from "@/features/search/utils/web-search";

describe("Phase 4-L: Ola Maps Exclusive Integration", () => {
  it("enforces the exact 2 MiB limit on streamed chat JSON", async () => {
    const limit = 2 * 1024 * 1024;
    const encoder = new TextEncoder();
    const request = (size: number, declaredLength?: string) => {
      const headers = new Headers();
      if (declaredLength) headers.set("Content-Length", declaredLength);
      return new Request("https://example.test", {
        method: "POST", headers,
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode('{"text":"'));
            controller.enqueue(encoder.encode("x".repeat(size - 11)));
            controller.enqueue(encoder.encode('"}'));
            controller.close();
          },
        }),
      });
    };
    const parsed = await readBoundedJson(request(limit), limit) as { text: string };
    expect(parsed.text.length).toBe(limit - 11);
    for (const declared of [undefined, "10", String(limit + 1)]) {
      await expect(readBoundedJson(request(limit + 1, declared), limit))
        .rejects.toBeInstanceOf(RequestBodyTooLargeError);
    }
  });

  it("bounds and parses chat request bytes with untrusted length headers", async () => {
    const message = { id: "conversation", message: { id: "message", role: "user", parts: [{ type: "text", text: "नमस्ते" }] } };
    const valid = JSON.stringify(message);
    await expect(readBoundedJson(new Request("https://example.test", { method: "POST", body: valid }), Buffer.byteLength(valid))).resolves.toEqual(message);
    for (const length of [undefined, "1", "invalid", "100"]) {
      const headers = new Headers();
      if (length !== undefined) headers.set("Content-Length", length);
      await expect(readBoundedJson(new Request("https://example.test", {
        method: "POST", headers, body: valid,
      }), 10)).rejects.toBeInstanceOf(RequestBodyTooLargeError);
    }
    await expect(readBoundedJson(new Request("https://example.test", { method: "POST", body: "{" }), 10)).rejects.toBeInstanceOf(SyntaxError);
    const controller = new AbortController();
    let cancelled = false;
    const request = new Request("https://example.test", {
      method: "POST", signal: controller.signal,
      body: new ReadableStream({ cancel() { cancelled = true; } }),
    });
    const pending = readBoundedJson(request, 10);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(cancelled).toBe(true);
  });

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
        olaDirections(
          {
            originLat: 12.9,
            originLng: 77.5,
            destLat: 12.8,
            destLng: 77.6,
            mode: "flying",
          },
          { userId: "u1", requestId: "ola_bad_mode" }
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

  it("decodes Ola road geometry, falls back to step endpoints, and rejects missing geometry", async () => {
    const previousKey = process.env.OLA_MAPS_API_KEY;
    const previousProject = process.env.OLA_MAPS_PROJECT_ID;
    const originalUpsert = prisma.externalApiUsage.upsert;
    process.env.OLA_MAPS_API_KEY = "test_ola_key";
    process.env.OLA_MAPS_PROJECT_ID = "test_project";
    prisma.externalApiUsage.upsert = (async () => ({ id: "ola_mock_usage" })) as never;
    setProviderPolicyRedisForTests({
      eval: async () => 1,
      zrem: async () => 1,
      get: async () => null,
      set: async () => "OK",
      del: async () => 1,
      incr: async () => 1,
      pexpire: async () => 1,
    } as never);

    let response: unknown = {
      routes: [
        {
          summary: "Mock route",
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
    setRealtimeJsonTransportForTests(async () => response);

    try {
      const route = await olaDirections(
        {
          originLat: 28.6,
          originLng: 77.2,
          destLat: 28.61,
          destLng: 77.21,
        },
        { userId: "ola_route_mock", requestId: "ola_route_mock" }
      );
      expect(route.data).toMatchObject({
        distanceMeters: 1200,
        durationSeconds: 180,
        routeCoordinates: [
          [77.2, 28.6],
          [77.21, 28.61],
        ],
        geometryQuality: "approximate",
        steps: [{ instruction: "Continue north" }],
      });
      expect(route.warnings[0]).toContain("approximate");

      response = {
        routes: [
          {
            overview_polyline: "_p~iF~ps|U_ulLnnqC_mqNvxq`@",
            legs: [{ distance: 1200, duration: 180, steps: [] }],
          },
          {
            summary: "Alternative road route",
            overview_polyline: {
              points: "_p~iF~ps|U_ulLnnqC_mqNvxq`@",
            },
            legs: [{ distance: 1400, duration: 210, steps: [] }],
          },
        ],
      };
      const fullRoute = await olaDirections(
        {
          originLat: 28.6,
          originLng: 77.2,
          destLat: 28.61,
          destLng: 77.21,
        },
        { userId: "ola_route_mock", requestId: "ola_route_polyline" }
      );
      expect(fullRoute.data.routeCoordinates).toEqual([
        [-120.2, 38.5],
        [-120.95, 40.7],
        [-126.453, 43.252],
      ]);
      expect(fullRoute.data.geometryQuality).toBe("full");
      expect(fullRoute.data.alternatives[0]?.routeCoordinates).toEqual(
        fullRoute.data.routeCoordinates
      );
      expect(fullRoute.warnings).toEqual([]);

      response = {
        routes: [
          {
            legs: [{ distance: 1200, duration: 180, steps: [] }],
          },
        ],
      };
      await expect(
        olaDirections(
          {
            originLat: 28.6,
            originLng: 77.2,
            destLat: 28.61,
            destLng: 77.21,
          },
          { userId: "ola_route_mock", requestId: "ola_route_no_geometry" }
        )
      ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });

      const stops = [{ latitude: 28.6, longitude: 77.2 }, { latitude: 28.61, longitude: 77.21 }];
      const context = { userId: "ola_route_mock", requestId: "ola_optimizer_mock" };
      for (const order of [[0, 1], undefined, [0], [0, 0], [0, 2], [0, "1"]]) {
        response = { routes: [{
          waypoint_order: order,
          overview_polyline: "_p~iF~ps|U_ulLnnqC_mqNvxq`@",
          legs: [{ distance: 1200, duration: 180 }],
        }] };
        const optimized = await olaRouteOptimizer(stops, context);
        expect(optimized.data.waypointOrder).toEqual(Array.isArray(order) && order[1] === 1 ? [0, 1] : null);
        expect(optimized.data.routeCoordinates).toEqual(fullRoute.data.routeCoordinates);
        expect(optimized.data.legs).toEqual([{ distanceMeters: 1200, durationSeconds: 180 }]);
      }

      const deletion = { action: "delete", geofenceId: "fence_123" } as const;
      let transportCalls = 0;
      setRealtimeJsonTransportForTests(async ({ method, url, body }) => {
        transportCalls++;
        expect(method).toBe("DELETE");
        expect(new URL(url).pathname).toBe("/places/v1/geofence/fence_123");
        expect(new URL(url).searchParams.get("api_key")).toBe("test_ola_key");
        expect(body).toBeUndefined();
        return response;
      });
      response = PINNED_HTTP_NO_CONTENT;
      expect((await olaManageGeofence(deletion, context)).data).toEqual({ geofenceId: "fence_123", deleted: true });
      response = { status: "failed" };
      await expect(olaManageGeofence(deletion, context)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
      response = null;
      await expect(olaManageGeofence(deletion, context)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
      await expect(olaManageGeofence({ ...deletion, geofenceId: "../other" }, context)).rejects.toMatchObject({ code: "INVALID_INPUT" });
      const tools = getRegisteredChatTools({ userId: context.userId });
      await expect(tools.manage_geofence.execute!(deletion, {
        toolCallId: "delete", messages: [], context: {},
      })).resolves.toMatchObject({ doNotFabricate: true });
      expect(transportCalls).toBe(3);
      setRealtimeJsonTransportForTests(async () => { throw new SafePinnedHttpStatusError(404, null); });
      await expect(olaManageGeofence(deletion, context)).rejects.toMatchObject({ httpStatus: 404 });
      await expect(olaRouteOptimizer(stops, context)).rejects.toMatchObject({ httpStatus: 404 });

      setRealtimeJsonTransportForTests(async ({ method, url, body }) => {
        const target = new URL(url);
        expect(target.searchParams.get("api_key")).toBe("test_ola_key");
        if (target.pathname === "/places/v1/geofence/fence_123") {
          expect(method).toBe("PUT");
          expect(body).toEqual({
            name: "Test",
            type: "circle",
            radius: 500,
            coordinates: [[28.6, 77.2]],
            status: "active",
            projectId: "test_project",
          });
          return { status: "success" };
        }
        if (target.pathname === "/places/v1/details/advanced") {
          expect(method).toBe("GET");
          expect(target.searchParams.get("place_id")).toBe("ola:place");
          return { result: { name: "Advanced test place" } };
        }
        expect(method).toBe("GET");
        expect(target.pathname).toBe("/places/v1/geofences");
        expect(target.searchParams.get("page")).toBe("2");
        expect(target.searchParams.get("size")).toBe("10");
        expect(target.searchParams.get("projectId")).toBe("test_project");
        expect(body).toBeUndefined();
        return { geofences: [] };
      });
      await expect(olaManageGeofence({
        action: "update", geofenceId: "fence_123", name: "Test", latitude: 28.6, longitude: 77.2,
      }, context)).resolves.toMatchObject({ operation: "geofence_update" });
      await expect(olaManageGeofence({ action: "list", page: 2, size: 10 }, context))
        .resolves.toMatchObject({ operation: "geofence_list" });
      await expect(olaAdvancedPlaceDetails("ola:place", context)).resolves.toMatchObject({
        operation: "advanced_place_details", data: { name: "Advanced test place" },
      });
      await expect(olaAdvancedPlacesSearch())
        .rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });

      const fleet = {
        strategy: "fair",
        vehicles: [{ id: "V1", capacityInKG: 2 }],
        packages: [{ id: "P1", weightInGrams: 500, loadingLocation: { lat: 28.6, lng: 77.2 } }],
      } as const;
      const fleetInput = { ...fleet, vehicles: [...fleet.vehicles], packages: [...fleet.packages] };
      let fleetCalls = 0;
      let request: Parameters<NonNullable<Parameters<typeof setRealtimeJsonTransportForTests>[0]>>[0] | undefined;
      setRealtimeJsonTransportForTests(async (options) => {
        fleetCalls++;
        request = options;
        return { unexpected: [] };
      });
      const fleetContext = { ...context, requestId: "fleet-multipart" };
      await expect(olaFleetPlanner(fleetInput, fleetContext)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
      if (!request) throw new Error("Expected a Fleet Planner request");
      const target = new URL(request.url);
      expect(request.method).toBe("POST");
      expect(target.origin).toBe("https://api.olamaps.io");
      expect(target.pathname).toBe("/routing/v1/fleetPlanner");
      expect(target.searchParams.get("strategy")).toBe("fair");
      expect(target.searchParams.get("api_key")).toBe("test_ola_key");
      const envelope = await new Response(String(request.body), {
        headers: { "Content-Type": request.headers?.["Content-Type"] ?? "" },
      }).formData();
      const input = envelope.get("input");
      expect(input).toBeInstanceOf(File);
      if (!(input instanceof File)) throw new Error("Expected a multipart JSON file");
      expect(input.name).toBe("input.json");
      expect(input.type.split(";")[0]).toBe("application/json");
      expect(JSON.parse(await input.text())).toEqual({ packages: fleet.packages, vehicles: fleet.vehicles });
      await expect(olaFleetPlanner({ ...fleetInput, vehicles: Array(21).fill(fleet.vehicles[0]) }, fleetContext))
        .rejects.toMatchObject({ code: "INVALID_INPUT" });
      await expect(olaFleetPlanner({ ...fleetInput, packages: Array(101).fill(fleet.packages[0]) }, fleetContext))
        .rejects.toMatchObject({ code: "INVALID_INPUT" });
      await expect(olaFleetPlanner({ ...fleetInput, packages: [{ ...fleet.packages[0], id: "p".repeat(100_001) }] }, fleetContext))
        .rejects.toMatchObject({ code: "INVALID_INPUT" });
      setRealtimeJsonTransportForTests(async ({ url }) => {
        const target = new URL(url);
        if (target.pathname === "/sli/v1/streetview/imageId") {
          expect(target.searchParams.get("lat")).toBe("28.6");
          expect(target.searchParams.get("lon")).toBe("77.2");
          return { success: true, status: "SUCCESS", payload: "img_123" };
        }
        expect(target.pathname).toBe("/sli/v1/streetview/metadata");
        expect(target.searchParams.get("imageId")).toBe("img_123");
        return { success: true, status: "SUCCESS", payload: {
          imageUrl: "https://images.example.com/street.jpg",
          lat: 28.6, lon: 77.2, bearing: 90,
        } };
      });
      await expect(olaStreetView({ latitude: 28.6, longitude: 77.2 }, fleetContext)).resolves.toMatchObject({
        operation: "street_view",
        data: { imageId: "img_123", imageUrl: "https://images.example.com/street.jpg", latitude: 28.6, longitude: 77.2, bearing: 90 },
      });
      await expect(olaStreetView({ latitude: 91, longitude: 77.2 }, fleetContext)).rejects.toMatchObject({ code: "INVALID_INPUT" });
      expect(fleetCalls).toBe(1);
      setRealtimeJsonTransportForTests(async () => { throw new SafePinnedHttpStatusError(422, null); });
      await expect(olaFleetPlanner(fleetInput, fleetContext)).rejects.toMatchObject({ httpStatus: 422 });

      const cell = { status: "OK", distance: 50, duration: 20 };
      const matrix = { origins: ["28.6,77.2"], destinations: ["28.61,77.21", "28.62,77.22"] };
      setRealtimeJsonTransportForTests(async () => response);
      response = { rows: [{ elements: [cell, { status: "ZERO_RESULTS" }] }] };
      await expect(olaDistanceMatrix(matrix, context)).resolves.toMatchObject({
        data: { pairsCount: 2, rows: [{ elements: [{ status: "OK" }, { status: "ZERO_RESULTS" }] }] },
      });
      for (const rows of [[], [{ elements: [cell] }], [{ elements: [cell, cell, cell] }], [{ elements: [cell, null] }], [{ elements: [cell, cell] }, { elements: [cell, cell] }]]) {
        response = { rows };
        await expect(olaDistanceMatrix(matrix, context)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
      }
    } finally {
      setRealtimeJsonTransportForTests(null);
      setProviderPolicyRedisForTests(null);
      prisma.externalApiUsage.upsert = originalUpsert;
      if (previousKey !== undefined) process.env.OLA_MAPS_API_KEY = previousKey;
      else delete process.env.OLA_MAPS_API_KEY;
      if (previousProject !== undefined) process.env.OLA_MAPS_PROJECT_ID = previousProject;
      else delete process.env.OLA_MAPS_PROJECT_ID;
    }
  });

  it("requests alternatives and waypoints, sums every leg, and caps waypoints at 25", async () => {
    process.env.OLA_MAPS_API_KEY = "test_ola_key";
    process.env.OLA_MAPS_PROJECT_ID = "test_project";
    const originalUpsert = prisma.externalApiUsage.upsert;
    prisma.externalApiUsage.upsert = (async () => ({ id: "ola_mock_usage" })) as never;
    setProviderPolicyRedisForTests({
      eval: async () => 1,
      zrem: async () => 1,
      get: async () => null,
      set: async () => "OK",
      del: async () => 1,
      incr: async () => 1,
      pexpire: async () => 1,
    } as never);
    let capturedUrl = "";
    setRealtimeJsonTransportForTests(async ({ method, url }) => {
      capturedUrl = url;
      expect(method).toBe("POST");
      return {
        routes: [
          {
            overview_polyline: "_p~iF~ps|U_ulLnnqC_mqNvxq`@",
            legs: [
              {
                distance: 1000,
                duration: 100,
                steps: [
                  {
                    instructions: "First leg",
                    start_location: { lat: 28.6, lng: 77.2 },
                    end_location: { lat: 28.61, lng: 77.21 },
                  },
                ],
              },
              {
                distance: 2000,
                duration: 200,
                steps: [
                  {
                    instructions: "Second leg",
                    start_location: { lat: 28.61, lng: 77.21 },
                    end_location: { lat: 28.62, lng: 77.22 },
                  },
                ],
              },
            ],
          },
        ],
      };
    });

    const route = await olaDirections(
      {
        originLat: 28.6,
        originLng: 77.2,
        destLat: 28.62,
        destLng: 77.22,
        waypoints: [
          { latitude: 28.61, longitude: 77.21 },
          { latitude: 28.615, longitude: 77.215 },
        ],
      },
      { userId: "ola_route_waypoints", requestId: "ola_route_waypoints" }
    );
    const params = new URL(capturedUrl).searchParams;
    expect(params.get("alternatives")).toBe("true");
    expect(params.get("steps")).toBe("true");
    expect(params.get("overview")).toBe("full");
    expect(params.get("waypoints")).toBe("28.61,77.21|28.615,77.215");
    expect(route.data.distanceMeters).toBe(3000);
    expect(route.data.durationSeconds).toBe(300);
    expect(route.data.steps.map((step) => step.instruction)).toEqual([
      "First leg",
      "Second leg",
    ]);

    const tooMany = Array.from({ length: 26 }, (_, index) => ({
      latitude: 28 + index / 1000,
      longitude: 77 + index / 1000,
    }));
    await expect(
      olaDirections(
        {
          originLat: 28.6,
          originLng: 77.2,
          destLat: 28.62,
          destLng: 77.22,
          waypoints: tooMany,
        },
        { userId: "ola_route_waypoints", requestId: "ola_route_waypoints_limit" }
      )
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    prisma.externalApiUsage.upsert = originalUpsert;
  });

  it("renders an explicit unavailable label for missing optimized stop order", () => {
    const html = renderToStaticMarkup(React.createElement(ChatMessages, {
      status: "ready",
      messages: [{
        id: "assistant-optimizer",
        role: "assistant",
        parts: [{
          type: "tool-get_route_optimization",
          toolCallId: "optimizer",
          state: "output-available",
          input: {},
          output: { provider: "ola-maps", data: { waypointOrder: null } },
        }],
      }],
    }));
    expect(html).toContain("Stop order unavailable");
    expect(html).not.toContain("Optimized Route");
  });

  it("renders nested Ola direction tool data as a chat route card", () => {
    const html = renderToStaticMarkup(
      React.createElement(ChatMessages, {
        messages: [
          {
            id: "assistant-route",
            role: "assistant",
            parts: [
              {
                type: "tool-geocode_location",
                state: "output-available",
                input: { address: "Meerut" },
                output: {
                  provider: "ola-maps",
                  operation: "geocoding",
                  data: {
                    results: [
                      {
                        name: "Meerut, Uttar Pradesh, India",
                        latitude: 28.98,
                        longitude: 77.7,
                      },
                    ],
                  },
                },
              },
              {
                type: "tool-geocode_location",
                state: "output-available",
                input: { address: "Connaught Place, Delhi" },
                output: {
                  provider: "ola-maps",
                  operation: "geocoding",
                  data: {
                    results: [
                      {
                        name: "Connaught Place, Delhi",
                        latitude: 28.63,
                        longitude: 77.22,
                      },
                    ],
                  },
                },
              },
              {
                type: "tool-get_directions",
                state: "output-available",
                input: {
                  originLat: 28.6,
                  originLng: 77.2,
                  destLat: 28.61,
                  destLng: 77.21,
                  waypoints: [
                    { latitude: 28.605, longitude: 77.205 },
                    { latitude: 28.607, longitude: 77.207 },
                  ],
                },
                output: {
                  provider: "ola-maps",
                  operation: "directions",
                  data: {
                    distanceMeters: 12_340,
                    durationSeconds: 1800,
                    geometryQuality: "full",
                    routeCoordinates: [
                      [77.2, 28.6],
                      [77.21, 28.61],
                    ],
                    steps: [
                      {
                        instruction: "Continue north",
                        distanceMeters: 1200,
                      },
                    ],
                    alternatives: [],
                  },
                },
              },
            ],
          },
        ] as never,
        status: "ready",
      })
    );

    expect(html).toContain("Route Details");
    expect(html).toContain("12.34 km");
    expect(html).toContain("Continue north");
    expect(html).toContain("Road-following route geometry from Ola Maps.");
    expect(html).toContain("Via 2 stops.");
    expect(html).not.toContain("approximate.");
    expect(html).toContain("Meerut, Uttar Pradesh, India");
    expect((html.match(/Loading Ola Maps…/g) ?? [])).toHaveLength(1);
  });

  it("keeps a map for a standalone geocoding result", () => {
    const html = renderToStaticMarkup(
      React.createElement(ChatMessages, {
        messages: [
          {
            id: "assistant-geocode",
            role: "assistant",
            parts: [
              {
                type: "tool-geocode_location",
                state: "output-available",
                input: { address: "Meerut" },
                output: {
                  provider: "ola-maps",
                  operation: "geocoding",
                  data: {
                    results: [
                      {
                        name: "Meerut, Uttar Pradesh, India",
                        latitude: 28.98,
                        longitude: 77.7,
                      },
                    ],
                  },
                },
              },
            ],
          },
        ] as never,
        status: "ready",
      })
    );

    expect(html).toContain("Ola Maps Locations");
    expect((html.match(/Loading Ola Maps…/g) ?? [])).toHaveLength(1);
  });

  it("renders a live nearby-place tool result with one Ola Maps map", () => {
    const html = renderToStaticMarkup(
      React.createElement(ChatMessages, {
        messages: [
          {
            id: "assistant-nearby",
            role: "assistant",
            parts: [
              {
                type: "tool-nearby_places",
                state: "output-available",
                input: { keyword: "coffee" },
                output: {
                  provider: "ola-maps",
                  operation: "nearby_search",
                  data: {
                    places: [
                      {
                        placeId: "cafe_1",
                        name: "Live Cafe",
                        address: "Central Delhi",
                        latitude: 28.614,
                        longitude: 77.21,
                      },
                    ],
                  },
                  freshness: "live",
                },
              },
            ],
          },
        ] as never,
        status: "ready",
      })
    );

    expect(html).toContain("Nearby Places");
    expect(html).toContain("Live Cafe");
    expect(html).toContain("Central Delhi");
    expect((html.match(/Loading Ola Maps…/g) ?? [])).toHaveLength(1);
  });

  it("keeps the route map as the only map when nearby results share a response", () => {
    const html = renderToStaticMarkup(
      React.createElement(ChatMessages, {
        messages: [
          {
            id: "assistant-route-and-nearby",
            role: "assistant",
            parts: [
              {
                type: "tool-get_directions",
                state: "output-available",
                input: {
                  originLat: 28.6,
                  originLng: 77.2,
                  destLat: 28.61,
                  destLng: 77.21,
                },
                output: {
                  data: {
                    distanceMeters: 1000,
                    durationSeconds: 300,
                    routeCoordinates: [
                      [77.2, 28.6],
                      [77.21, 28.61],
                    ],
                    geometryQuality: "full",
                  },
                },
              },
              {
                type: "tool-nearby_places",
                state: "output-available",
                input: { keyword: "coffee" },
                output: {
                  data: {
                    places: [
                      {
                        name: "Live Cafe",
                        address: "Central Delhi",
                        latitude: 28.614,
                        longitude: 77.21,
                      },
                    ],
                  },
                },
              },
            ],
          },
        ] as never,
        status: "ready",
      })
    );

    expect(html).toContain("Route Details");
    expect(html).toContain("Nearby Places");
    expect(html).toContain("Live Cafe");
    expect((html.match(/Loading Ola Maps…/g) ?? [])).toHaveLength(1);
  });

  it("strictly validates maps API actions and coordinates", () => {
    expect(
      validateMapsActionInput({
        action: "directions",
        originLat: 0,
        originLng: 0,
        destLat: 28.6,
        destLng: 77.2,
      })
    ).toEqual({
      action: "directions",
      originLat: 0,
      originLng: 0,
      destLat: 28.6,
      destLng: 77.2,
      mode: "driving",
    });

    expect(() =>
      validateMapsActionInput({
        action: "nearby",
        latitude: "12.97",
        longitude: 77.59,
      })
    ).toThrow(RealtimeProviderError);
    expect(() =>
      validateMapsActionInput({
        action: "autocomplete",
        query: "Delhi",
        admin: true,
      })
    ).toThrow(RealtimeProviderError);
    expect(() =>
      validateMapsActionInput({
        action: "directions",
        originLat: 28.6,
        originLng: 77.2,
        destLat: 28.7,
        destLng: 77.3,
        mode: "flying",
      })
    ).toThrow(RealtimeProviderError);
  });

  it("reads maps request bodies with a strict byte limit and UTF-8 validation", async () => {
    const body = await readMapsRequestBody(
      new Request("http://localhost/api/maps", {
        method: "POST",
        body: JSON.stringify({ action: "geocode", query: "München" }),
      }),
      100
    );
    expect(JSON.parse(body)).toEqual({
      action: "geocode",
      query: "München",
    });

    await expect(
      readMapsRequestBody(
        new Request("http://localhost/api/maps", {
          method: "POST",
          body: "é",
        }),
        1
      )
    ).rejects.toBeInstanceOf(MapsRequestBodyTooLargeError);

    await expect(
      readMapsRequestBody(
        new Request("http://localhost/api/maps", {
          method: "POST",
          body: new Uint8Array([0xc3]),
        }),
        10
      )
    ).rejects.toBeInstanceOf(InvalidMapsRequestBodyEncodingError);
  });

  it("registers Ola Maps location tools in getRegisteredChatTools and enforces userId", async () => {
    const tools = getRegisteredChatTools();
    for (const name of [
      "search_places",
      "nearby_places",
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
