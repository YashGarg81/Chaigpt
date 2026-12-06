import { describe, expect, it } from "bun:test";
import { evaluateResponseQuality } from "@/features/intelligence/evaluation/quality-evaluator";

describe("Phase 7.15 — AI Quality Evaluation", () => {
  it("computes reproducible quality metrics and flags tool failures or unverified claims", () => {
    const pass = evaluateResponseQuality({
      toolCallsTotal: 2,
      toolCallsSucceeded: 2,
      citationCount: 3,
      latencyMs: 420,
      unverifiedClaimDetected: false,
    });
    expect(pass.passed).toBe(true);
    expect(pass.toolSuccessRate).toBe(1);

    const fail = evaluateResponseQuality({
      toolCallsTotal: 2,
      toolCallsSucceeded: 1,
      citationCount: 0,
      latencyMs: 900,
      unverifiedClaimDetected: true,
    });
    expect(fail.passed).toBe(false);
    expect(fail.toolSuccessRate).toBe(0.5);
    expect(fail.issues).toHaveLength(2);
  });
});
