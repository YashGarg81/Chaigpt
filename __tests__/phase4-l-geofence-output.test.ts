import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { olaManageGeofence, olaNearestRoads } from "@/features/realtime/providers/ola-maps";
import { setRealtimeJsonTransportForTests } from "@/features/realtime/http";
import { setProviderPolicyRedisForTests } from "@/features/tools/utils/provider-policy";
import { prisma } from "@/lib/db";

const context = { userId: "p4l_geofence_output", requestId: "p4l_geofence_output" };
const originalUpsert = prisma.externalApiUsage.upsert;
const originalKey = process.env.OLA_MAPS_API_KEY;

beforeEach(() => {
  process.env.OLA_MAPS_API_KEY = "test_ola_key";
  process.env.OLA_MAPS_PROJECT_ID = "test_project";
  prisma.externalApiUsage.upsert = (async () => ({ id: "p4l_usage" })) as never;
  setProviderPolicyRedisForTests({
    eval: async () => 1,
    zrem: async () => 1,
    get: async () => null,
    set: async () => "OK",
    del: async () => 1,
    incr: async () => 1,
    pexpire: async () => 1,
  } as never);
});

afterEach(() => {
  setRealtimeJsonTransportForTests(null);
  setProviderPolicyRedisForTests(null);
  prisma.externalApiUsage.upsert = originalUpsert;
  if (originalKey === undefined) delete process.env.OLA_MAPS_API_KEY;
  else process.env.OLA_MAPS_API_KEY = originalKey;
  delete process.env.OLA_MAPS_PROJECT_ID;
});

describe("Phase 4-L: geofence and roads output normalisation", () => {
  it("does not forward undocumented provider fields from a geofence write", async () => {
    setRealtimeJsonTransportForTests(async ({ method, url }) => {
      expect(method).toBe("POST");
      expect(new URL(url).pathname).toBe("/places/v1/geofence");
      return {
        id: "geofence_9f2",
        status: "success",
        owner_key_hash: "secret-account-identifier",
        internal_geometry: { polygon: [[0, 0]] },
      };
    });

    const result = await olaManageGeofence({
      action: "create",
      name: "  Office perimeter  ",
      latitude: 28.6139,
      longitude: 77.209,
      radiusMeters: 250,
    }, context);

    expect(result.data).toEqual({
      geofenceId: "geofence_9f2",
      name: "Office perimeter",
      type: "circle",
      latitude: 28.6139,
      longitude: 77.209,
      radiusMeters: 250,
      providerStatus: "success",
    });
    const serialised = JSON.stringify(result.data);
    expect(serialised).not.toContain("owner_key_hash");
    expect(serialised).not.toContain("internal_geometry");
  });

  it("rejects out-of-bounds geofence radii before any provider call", async () => {
    let called = false;
    setRealtimeJsonTransportForTests(async () => {
      called = true;
      return { id: "should_not_happen", status: "success" };
    });

    for (const radiusMeters of [10, 50001, 75.5, Number.NaN]) {
      await expect(olaManageGeofence({
        action: "create",
        latitude: 28.6139,
        longitude: 77.209,
        radiusMeters,
      }, context)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }

    expect(called).toBe(false);
  });

  it("falls back to a non-empty geofence name when the caller passes blank text", async () => {
    let sent: Record<string, unknown> | undefined;
    setRealtimeJsonTransportForTests(async ({ body }) => {
      sent = body as Record<string, unknown>;
      return { id: "geofence_blank" };
    });

    const result = await olaManageGeofence({
      action: "create",
      name: "   ",
      latitude: 28.6139,
      longitude: 77.209,
    }, context);

    expect(sent?.name).toBe("Geofence");
    expect(sent?.radius).toBe(500);
    expect(result.data).toMatchObject({ name: "Geofence", radiusMeters: 500, geofenceId: "geofence_blank" });
  });
  it("reports how many road results were dropped instead of implying a full answer", async () => {
    setRealtimeJsonTransportForTests(async () => ({
      results: [
        { lat: 28.61, lng: 77.2, distance: 12 },
        { lat: "not-a-number", lng: 77.3 },
      ],
    }));

    const result = await olaNearestRoads([
      { latitude: 28.61, longitude: 77.2 },
      { latitude: 28.62, longitude: 77.3 },
    ], context);

    expect(result.data.results).toHaveLength(1);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("returned 1 of 2");
  });

  it("adds no warning when every requested point is answered", async () => {
    setRealtimeJsonTransportForTests(async () => ({
      results: [{ lat: 28.61, lng: 77.2, distance: 4 }],
    }));

    const result = await olaNearestRoads([{ latitude: 28.61, longitude: 77.2 }], context);
    expect(result.warnings).toEqual([]);
  });
});
