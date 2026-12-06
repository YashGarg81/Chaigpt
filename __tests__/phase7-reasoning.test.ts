import { describe, expect, it } from "bun:test";
import {
  buildReasoningGuidance,
  classifyReasoningDepth,
  decomposeObjective,
  validateToolResults,
} from "@/features/intelligence/reasoning/reasoning-engine";

describe("Phase 7.1 — Advanced AI Reasoning Engine", () => {
  it("classifies quick, standard, and deep reasoning depths", () => {
    expect(classifyReasoningDepth("Hi")).toBe("quick");
    expect(classifyReasoningDepth("What is the capital of France?")).toBe("standard");
    expect(
      classifyReasoningDepth("Compare Connaught Place and India Gate step-by-step with trade-offs")
    ).toBe("deep");
  });

  it("decomposes complex objectives and flags ambiguous short prompts", () => {
    const ambiguous = decomposeObjective("help");
    expect(ambiguous.needsClarification).toBe(true);
    expect(buildReasoningGuidance("help")).toContain("clarifying question");

    const deep = decomposeObjective("Plan a multi-stop itinerary and compare route alternatives");
    expect(deep.depth).toBe("deep");
    expect(deep.subtasks.length).toBeGreaterThanOrEqual(3);
    expect(buildReasoningGuidance("Plan a multi-stop itinerary")).toContain("REASONING GUIDANCE (deep)");
  });

  it("validates tool results and surfaces failures without fabrication", () => {
    const ok = validateToolResults([{ toolName: "get_weather", ok: true }]);
    expect(ok.allSucceeded).toBe(true);
    expect(ok.warnings).toEqual([]);

    const partial = validateToolResults([
      { toolName: "get_weather", ok: true },
      { toolName: "get_directions", ok: false, error: "timeout" },
    ]);
    expect(partial.allSucceeded).toBe(false);
    expect(partial.failedTools).toEqual(["get_directions"]);
    expect(partial.warnings[0]).toContain("do not fabricate");
  });
});
