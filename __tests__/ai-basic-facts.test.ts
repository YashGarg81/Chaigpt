import { describe, expect, test } from "bun:test";
import { detectRealtimeIntent } from "@/features/tools/utils/intent-router";

describe("basic factual routing", () => {
  test("routes current date and time questions to the authoritative clock tool", () => {
    const result = detectRealtimeIntent("What is the current date and time?");
    expect(result.categories).toContain("time");
    expect(result.suggestedTools).toContain("get_current_time");
    expect(result.needsRealtime).toBe(true);
  });

  test("keeps ordinary factual questions on the general knowledge path", () => {
    const result = detectRealtimeIntent("What is photosynthesis?");
    expect(result.isGeneralKnowledge).toBe(true);
    expect(result.suggestedTools).not.toContain("get_current_time");
  });
});
