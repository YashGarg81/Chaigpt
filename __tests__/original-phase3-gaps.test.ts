import { describe, expect, it } from "bun:test";
import { detectRealtimeIntent } from "@/features/tools/utils/intent-router";
import {
  REGISTERED_TOOL_NAMES,
  getRegisteredChatTools,
  rejectUnexpectedKeys,
} from "@/features/tools/utils/tool-registry";

describe("Original Phase 3 Gaps: Strict Schemas (3.2), Hybrid Intent (3.3), Multi-Tool (3.9)", () => {
  it("rejects unexpected properties across all 7 registered tools (3.2)", () => {
    expect(REGISTERED_TOOL_NAMES.length).toBeGreaterThanOrEqual(7);
    expect(
      rejectUnexpectedKeys({ query: "test", extra: 1 }, ["query", "maxResults", "searchDepth", "extractContent"])
    ).toBe("Unexpected tool properties: extra");
    expect(
      rejectUnexpectedKeys({ latitude: 28.6, longitude: 77.2, hack: true }, [
        "latitude",
        "longitude",
        "timezone",
        "forecastDays",
      ])
    ).toBe("Unexpected tool properties: hack");
    expect(rejectUnexpectedKeys({ symbol: "IBM" }, ["symbol"])).toBeNull();
  });

  it("detects real-time categories, mixed multi-tool intent, and general knowledge (3.3)", () => {
    const weather = detectRealtimeIntent("What is the weather in Tokyo?");
    expect(weather.needsRealtime).toBe(true);
    expect(weather.categories).toEqual(["weather"]);
    expect(weather.suggestedTools).toEqual([
      "geocode_weather_location",
      "get_weather",
    ]);

    const mixed = detectRealtimeIntent("Find the current weather in Tokyo and search for the latest weather warnings.");
    expect(mixed.needsRealtime).toBe(true);
    expect(mixed.categories).toContain("weather");
    expect(mixed.categories).toContain("web_search");

    const finance = detectRealtimeIntent("Find the latest stock quote for IBM");
    expect(finance.categories).toContain("finance");

    const general = detectRealtimeIntent("Explain how photosynthesis works.");
    expect(general.needsRealtime).toBe(false);
    expect(general.isGeneralKnowledge).toBe(true);
  });

  it("handles independent/partial-failure multi-tool execution safely without fabrication (3.9)", async () => {
    const prevAv = process.env.ALPHAVANTAGE_API_KEY;
    delete process.env.ALPHAVANTAGE_API_KEY;
    try {
      const tools = getRegisteredChatTools({ userId: "u_multi", conversationId: "c_multi" });
      const [csvRes, quoteRes] = await Promise.all([
        tools.analyze_csv.execute!(
          { csvText: "a,b\n1,2\n3,4" },
          { toolCallId: "m1", messages: [], context: {} as never }
        ),
        tools.get_stock_quote.execute!(
          { symbol: "IBM" },
          { toolCallId: "m2", messages: [], context: {} as never }
        ),
      ]);
      expect(csvRes).toMatchObject({ rowCount: 2 });
      expect(quoteRes).toMatchObject({ doNotFabricate: true });
    } finally {
      if (prevAv !== undefined) process.env.ALPHAVANTAGE_API_KEY = prevAv;
    }
  });
});
