import { describe, expect, it } from "bun:test";
import { REGISTERED_TOOL_NAMES, getRegisteredChatTools } from "@/features/tools/utils/tool-registry";

type ExecutableTool = {
  inputSchema?: { jsonSchema?: Record<string, unknown> };
  execute?: (args: Record<string, unknown>, options: unknown) => Promise<unknown>;
};

const context = { userId: "user_test", conversationId: "conversation_test" };

async function callTool(name: string, args: Record<string, unknown>) {
  const tools = getRegisteredChatTools(context) as unknown as Record<string, ExecutableTool>;
  const tool = tools[name];
  if (!tool?.execute) throw new Error(`Tool ${name} has no execute function`);
  return tool.execute(args, { toolCallId: "test-call", messages: [] });
}

describe("Phase 4-L: nonfunctional tool containment", () => {
  it("does not register tools whose implementations cannot execute", () => {
    expect(REGISTERED_TOOL_NAMES).toContain("street_view");
    expect(REGISTERED_TOOL_NAMES).not.toContain("advanced_search_places");
    expect(REGISTERED_TOOL_NAMES).toContain("advanced_place_details");
  });

  it("declares the documented Fleet Planner input instead of accepting an empty call", async () => {
    const tools = getRegisteredChatTools(context) as unknown as Record<string, ExecutableTool>;
    const schema = tools.fleet_planner?.inputSchema?.jsonSchema as
      | { required?: unknown; properties?: unknown }
      | undefined;
    expect(tools.fleet_planner).toBeDefined();
    if (!schema) throw new Error("Fleet Planner schema is missing");
    expect(schema.required).toEqual(["strategy", "vehicles", "packages"]);
    expect(Object.keys((schema.properties ?? {}) as Record<string, unknown>)).toEqual([
      "strategy", "routePreference", "vehicles", "packages",
    ]);

    const result = (await callTool("fleet_planner", {})) as { error?: string; doNotFabricate?: boolean };
    expect(result.doNotFabricate).toBe(true);
    expect(result.error).toBeDefined();
  });

  it("rejects fabricated Fleet Planner arguments instead of parsing them", async () => {
    const result = (await callTool("fleet_planner", {
      vehicles: [{ id: "V1", startLat: 28.6, startLng: 77.2 }],
      jobs: [{ id: "J1", lat: 28.61, lng: 77.21 }],
    })) as { error?: string };
    expect(result.error).toContain("Unexpected tool properties");
  });

  it("keeps every registered Ola tool authorized", async () => {
    const tools = getRegisteredChatTools() as unknown as Record<string, ExecutableTool>;
    for (const name of [
      "search_places",
      "nearby_places",
      "get_directions",
      "get_distance_matrix",
      "get_route_optimization",
      "get_place_photo",
      "manage_geofence",
    ]) {
      const result = (await tools[name].execute!({}, {})) as { error?: string };
      expect(result.error).toBeDefined();
    }
  });
});
