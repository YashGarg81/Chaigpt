import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { olaPlacesTextSearch } from "@/features/realtime/providers/ola-maps";
import { RealtimeProviderError } from "@/features/realtime/types";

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
    const { getRegisteredChatTools } = await import("@/features/tools/utils/tool-registry");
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
});
