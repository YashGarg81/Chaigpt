import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  claimGeofence,
  listOwnedGeofences,
  removeOwnedGeofence,
  requireOwnedGeofence,
  setGeofenceOwnershipStoreForTests,
  updateOwnedGeofence,
} from "@/features/realtime/geofence-ownership";
import { olaFleetPlanner } from "@/features/realtime/providers/ola-maps";
import { setRealtimeJsonTransportForTests } from "@/features/realtime/http";
import { setProviderPolicyRedisForTests } from "@/features/tools/utils/provider-policy";
import { prisma } from "@/lib/db";

const context = { userId: "p4l_completion", requestId: "p4l_completion" };
const originalUpsert = prisma.externalApiUsage.upsert;
const originalKey = process.env.OLA_MAPS_API_KEY;

type RecordShape = {
  id: string;
  userId: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  providerStatus: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function createStore() {
  const rows = new Map<string, RecordShape>();
  return {
    rows,
    findById: async (id: string) => rows.get(id) ?? null,
    listByUser: async (userId: string, limit: number) =>
      [...rows.values()].filter((row) => row.userId === userId).slice(0, limit),
    upsert: async (input: RecordShape & { geofenceId: string }) => {
      const existing = rows.get(input.geofenceId);
      const row: RecordShape = {
        id: input.geofenceId,
        userId: existing?.userId ?? input.userId,
        name: input.name,
        latitude: input.latitude,
        longitude: input.longitude,
        radiusMeters: input.radiusMeters,
        providerStatus: input.providerStatus,
        createdAt: existing?.createdAt ?? new Date("2026-12-01T00:00:00.000Z"),
        updatedAt: new Date("2026-12-01T00:00:00.000Z"),
      };
      rows.set(input.geofenceId, row);
      return row;
    },
    remove: async (id: string) => {
      rows.delete(id);
    },
  };
}

beforeEach(() => {
  process.env.OLA_MAPS_API_KEY = "test_ola_key";
  prisma.externalApiUsage.upsert = (async () => ({ id: "p4l_completion_usage" })) as never;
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
  setGeofenceOwnershipStoreForTests(null);
  prisma.externalApiUsage.upsert = originalUpsert;
  if (originalKey === undefined) delete process.env.OLA_MAPS_API_KEY;
  else process.env.OLA_MAPS_API_KEY = originalKey;
});

describe("Phase 4-L feature completion", () => {
  it("normalises the documented Fleet Planner response and drops unknown fields", async () => {
    setRealtimeJsonTransportForTests(async ({ url }) => {
      const target = new URL(url);
      expect(target.pathname).toBe("/routing/v1/fleetPlanner");
      expect(target.searchParams.get("strategy")).toBe("optimal");
      expect(target.searchParams.get("route_preference")).toBe("shortest");
      return {
        vehicles: [{
          vehicle: {
            id: "V1",
            original_capacity_in_KG: 120,
            remaining_capacity_after_assignment_in_KG: 35,
            on_duty: true,
            distance_travelled_in_Meters: 4200,
            internal_account: "must-not-leak",
          },
          route: {
            overview_polyline: "abc",
            legs: [{
              package_id: "P1",
              distance: { value: 1200, text: "1.2 km" },
              duration: { value: 300, text: "5 min" },
              start_address: "Warehouse",
              end_address: "Customer",
              start_location: { lat: 28.6, lng: 77.2 },
              end_location: { lat: 28.61, lng: 77.21 },
              polyline: "leg-polyline",
              secret_note: "must-not-leak",
            }],
          },
        }],
        spill_package_ids: ["P9"],
        total_distance_travelled_in_KMs: 4.2,
        owner_key_hash: "must-not-leak",
      };
    });

    const result = await olaFleetPlanner({
      strategy: "optimal",
      routePreference: "shortest",
      vehicles: [{ id: "V1", capacityInKG: 120 }],
      packages: [{ id: "P1", weightInGrams: 85000, loadingLocation: { lat: 28.6, lng: 77.2 } }],
    }, context);

    expect(result.data.totalDistanceKm).toBe(4.2);
    expect(result.data.spillPackageIds).toEqual(["P9"]);
    expect(result.data.vehicles).toEqual([{
      id: "V1",
      capacityKg: 120,
      remainingCapacityKg: 35,
      onDuty: true,
      distanceMeters: 4200,
      overviewPolyline: "abc",
      legs: [{
        packageId: "P1",
        distanceMeters: 1200,
        durationSeconds: 300,
        startAddress: "Warehouse",
        endAddress: "Customer",
        start: { latitude: 28.6, longitude: 77.2 },
        end: { latitude: 28.61, longitude: 77.21 },
        polyline: "leg-polyline",
      }],
    }]);
    const serialised = JSON.stringify(result.data);
    expect(serialised).not.toContain("must-not-leak");
  });

  it("fails closed when Fleet Planner returns no vehicles", async () => {
    setRealtimeJsonTransportForTests(async () => ({ vehicles: [] }));
    await expect(olaFleetPlanner({
      strategy: "fair",
      vehicles: [{ id: "V1", capacityInKG: 10 }],
      packages: [{ id: "P1", weightInGrams: 500, loadingLocation: { lat: 28.6, lng: 77.2 } }],
    }, context)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("binds geofences to their creator and hides them from other users", async () => {
    const store = createStore();
    setGeofenceOwnershipStoreForTests(store);

    const created = await claimGeofence("user_a", {
      geofenceId: "fence_1",
      name: "Warehouse",
      latitude: 28.6,
      longitude: 77.2,
      radiusMeters: 500,
      providerStatus: "created",
    });
    expect(created.geofenceId).toBe("fence_1");
    await expect(requireOwnedGeofence("user_a", "fence_1")).resolves.toMatchObject({ name: "Warehouse" });
    await expect(requireOwnedGeofence("user_b", "fence_1")).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(requireOwnedGeofence("user_a", "missing")).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(listOwnedGeofences("user_b")).resolves.toEqual([]);
    await expect(updateOwnedGeofence("user_b", {
      geofenceId: "fence_1",
      name: "Hijacked",
      latitude: 0,
      longitude: 0,
      radiusMeters: 100,
      providerStatus: "updated",
    })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(removeOwnedGeofence("user_b", "fence_1")).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(listOwnedGeofences("user_a")).resolves.toHaveLength(1);
    await removeOwnedGeofence("user_a", "fence_1");
    await expect(listOwnedGeofences("user_a")).resolves.toEqual([]);
  });

  it("never lets a provider id collision reassign or mutate another user's fence", async () => {
    const store = createStore();
    setGeofenceOwnershipStoreForTests(store);
    await claimGeofence("user_a", {
      geofenceId: "fence_collision",
      name: "Owner A warehouse",
      latitude: 28.6,
      longitude: 77.2,
      radiusMeters: 500,
      providerStatus: "active",
    });

    await expect(claimGeofence("user_b", {
      geofenceId: "fence_collision",
      name: "Hijacked",
      latitude: 0,
      longitude: 0,
      radiusMeters: 100,
      providerStatus: "hijacked",
    })).rejects.toMatchObject({ code: "INVALID_INPUT", message: "Geofence not found" });

    const row = store.rows.get("fence_collision");
    expect(row).toMatchObject({
      userId: "user_a",
      name: "Owner A warehouse",
      latitude: 28.6,
      longitude: 77.2,
      radiusMeters: 500,
    });
    await expect(listOwnedGeofences("user_b")).resolves.toEqual([]);
  });
});