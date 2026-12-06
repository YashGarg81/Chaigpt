import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  setGeofenceOwnershipStoreForTests,
} from "@/features/realtime/geofence-ownership";
import { setRealtimeJsonTransportForTests } from "@/features/realtime/http";
import { setProviderPolicyRedisForTests } from "@/features/tools/utils/provider-policy";
import { getRegisteredChatTools } from "@/features/tools/utils/tool-registry";
import { prisma } from "@/lib/db";

type Row = {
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
  const rows = new Map<string, Row>();
  return {
    rows,
    findById: async (id: string) => rows.get(id) ?? null,
    listByUser: async (userId: string, limit: number) =>
      [...rows.values()].filter((row) => row.userId === userId).slice(0, limit),
    upsert: async (input: Row & { geofenceId: string }) => {
      const existing = rows.get(input.geofenceId);
      const row: Row = {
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

type ToolResult = Record<string, unknown> & {
  data?: Record<string, unknown>;
  error?: string;
};

const originalKey = process.env.OLA_MAPS_API_KEY;
const originalProject = process.env.OLA_MAPS_PROJECT_ID;
const originalUpsert = prisma.externalApiUsage.upsert;

async function callGeofence(
  userId: string,
  args: Record<string, unknown>
): Promise<ToolResult> {
  const tools = getRegisteredChatTools({
    userId,
    conversationId: "conv_geofence_tool",
  });
  return (await tools.manage_geofence.execute!(args as never, {
    toolCallId: "geofence_tool_test",
    messages: [],
    context: {} as never,
  })) as ToolResult;
}

beforeEach(() => {
  process.env.OLA_MAPS_API_KEY = "test_ola_key";
  process.env.OLA_MAPS_PROJECT_ID = "test_project";
  prisma.externalApiUsage.upsert = (async () => ({ id: "geofence_usage" })) as never;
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
  if (originalProject === undefined) delete process.env.OLA_MAPS_PROJECT_ID;
  else process.env.OLA_MAPS_PROJECT_ID = originalProject;
});

describe("Phase 4-L: geofence tool owner authorization", () => {
  it("enforces ownership for create/get/list/update/delete/status at the tool boundary", async () => {
    const store = createStore();
    setGeofenceOwnershipStoreForTests(store);
    const calls: Array<{ method: string; path: string; body: unknown }> = [];

    setRealtimeJsonTransportForTests(async ({ url, method, body }) => {
      const target = new URL(url);
      calls.push({ method: method ?? "GET", path: target.pathname, body });
      if (target.pathname === "/places/v1/geofence" && method === "POST") {
        return { geofenceId: "gf_a", name: "Warehouse", status: "active" };
      }
      if (target.pathname === "/places/v1/geofence/status") {
        return { geofenceId: "gf_a", isInside: true, message: "Inside" };
      }
      if (target.pathname === "/places/v1/geofence/gf_a") {
        if (method === "GET") {
          return {
            geofenceId: "gf_a",
            name: "Warehouse",
            coordinates: [[28.6, 77.2]],
            radius: 500,
            status: "active",
          };
        }
        if (method === "PUT") {
          return { geofenceId: "gf_a", name: "Warehouse", status: "updated" };
        }
        if (method === "DELETE") return { status: "deleted" };
      }
      throw new Error("unexpected provider call " + method + " " + target.pathname);
    });

    const created = await callGeofence("user_a", {
      action: "create",
      name: "Warehouse",
      latitude: 28.6,
      longitude: 77.2,
      radiusMeters: 500,
    });
    expect(created.error).toBeUndefined();
    expect(created.data).toMatchObject({
      geofence: { geofenceId: "gf_a", name: "Warehouse" },
    });
    const createCall = calls.find((entry) => entry.method === "POST");
    expect(createCall?.body).toMatchObject({
      type: "circle",
      radius: 500,
      coordinates: [[28.6, 77.2]],
      projectId: "test_project",
    });

    const callsAfterCreate = calls.length;
    for (const action of ["get", "update", "delete", "status"] as const) {
      const denied = await callGeofence("user_b", {
        action,
        geofenceId: "gf_a",
        name: "Hijacked",
        latitude: 0,
        longitude: 0,
        radiusMeters: 100,
        entityLatitude: 0,
        entityLongitude: 0,
      });
      expect(denied.error).toBe("Geofence not found");
      expect(denied.doNotFabricate).toBe(true);
    }
    expect(calls).toHaveLength(callsAfterCreate);

    const listedB = await callGeofence("user_b", { action: "list" });
    expect(listedB.data).toEqual({ geofences: [], total: 0 });
    expect(calls).toHaveLength(callsAfterCreate);

    const got = await callGeofence("user_a", { action: "get", geofenceId: "gf_a" });
    expect(got.data).toMatchObject({
      geofence: { geofenceId: "gf_a", name: "Warehouse", radiusMeters: 500 },
    });

    const status = await callGeofence("user_a", {
      action: "status",
      geofenceId: "gf_a",
      entityLatitude: 28.6,
      entityLongitude: 77.2,
    });
    expect(status.data).toMatchObject({ isInside: true });

    const updated = await callGeofence("user_a", {
      action: "update",
      geofenceId: "gf_a",
      latitude: 28.61,
      longitude: 77.21,
      radiusMeters: 750,
    });
    expect(updated.data).toMatchObject({
      geofence: { name: "Warehouse", radiusMeters: 750 },
    });
    const putCall = calls.find((entry) => entry.method === "PUT");
    expect(putCall?.body).toMatchObject({
      name: "Warehouse",
      radius: 750,
      coordinates: [[28.61, 77.21]],
    });

    const deleted = await callGeofence("user_a", { action: "delete", geofenceId: "gf_a" });
    expect(deleted.error).toBeUndefined();
    expect(store.rows.has("gf_a")).toBe(false);
    await expect(callGeofence("user_a", { action: "get", geofenceId: "gf_a" })).resolves
      .toMatchObject({ error: "Geofence not found" });
  });

  it("rejects a provider id collision instead of claiming another user's fence", async () => {
    const store = createStore();
    setGeofenceOwnershipStoreForTests(store);
    store.rows.set("gf_collision", {
      id: "gf_collision",
      userId: "user_a",
      name: "Owner A",
      latitude: 28.6,
      longitude: 77.2,
      radiusMeters: 500,
      providerStatus: "active",
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    });
    setRealtimeJsonTransportForTests(async () => ({
      geofenceId: "gf_collision",
      name: "Attacker",
      status: "active",
    }));

    const result = await callGeofence("user_b", {
      action: "create",
      name: "Attacker",
      latitude: 0,
      longitude: 0,
      radiusMeters: 100,
    });
    expect(result.error).toBe("Geofence not found");
    expect(result.doNotFabricate).toBe(true);
    expect(store.rows.get("gf_collision")).toMatchObject({
      userId: "user_a",
      name: "Owner A",
      latitude: 28.6,
      longitude: 77.2,
    });
  });

  it("rejects malformed actions and missing provider project configuration", async () => {
    const store = createStore();
    setGeofenceOwnershipStoreForTests(store);
    expect((await callGeofence("user_a", { action: "get" })).error).toBe(
      "geofenceId is required for this action"
    );
    expect((await callGeofence("user_a", { action: "create", latitude: 1 })).error).toBe(
      "latitude and longitude are required to create or update a geofence"
    );
    expect((await callGeofence("user_a", {
      action: "status",
      geofenceId: "gf_a",
      entityLatitude: 1,
    })).error).toBe("entityLatitude and entityLongitude are required to check geofence status");
    expect((await callGeofence("user_a", {
      action: "list",
      unexpected: true,
    } as unknown as Record<string, unknown>)).error).toContain("Unexpected tool properties");

    delete process.env.OLA_MAPS_PROJECT_ID;
    const missingProject = await callGeofence("user_a", {
      action: "create",
      name: "Warehouse",
      latitude: 28.6,
      longitude: 77.2,
    });
    expect(missingProject.error).toContain("OLA_MAPS_PROJECT_ID");
    expect(store.rows.size).toBe(0);
  });
});
