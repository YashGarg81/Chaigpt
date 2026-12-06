import { describe, expect, it } from "bun:test";
import { getModelContextConfig } from "@/features/context/utils/token-budget";
import { evaluateContextStatus } from "@/features/context/utils/context-monitoring";

describe("Stage 4 — Context Window Monitoring & Warnings", () => {
  it("resolves model-aware capacities and conservative fallback for unknown models", () => {
    expect(getModelContextConfig("openai/gpt-oss-120b").totalContextTokens).toBe(131_072);
    expect(getModelContextConfig("openai/gpt-4o-mini").totalContextTokens).toBe(128_000);
    expect(getModelContextConfig("anthropic/claude-sonnet-4.5").totalContextTokens).toBe(200_000);
    expect(getModelContextConfig("unknown/custom-model").totalContextTokens).toBe(32_768);
  });

  it("evaluates normal, approaching, high, and exhausted thresholds accurately", () => {
    // openrouter/free maxInputTokens = 32768 - 4096 - 1024 = 27648
    const normal = evaluateContextStatus({
      modelId: "openrouter/free",
      usedInputTokens: 10_000,
      isEstimated: true,
    });
    expect(normal.level).toBe("normal");
    expect(normal.canFitNextRequest).toBe(true);
    expect(normal.warningMessage).toBeNull();

    const approaching = evaluateContextStatus({
      modelId: "openrouter/free",
      usedInputTokens: 20_000, // ~72%
      isEstimated: true,
    });
    expect(approaching.level).toBe("approaching");
    expect(approaching.warningMessage).toContain("estimated");

    const high = evaluateContextStatus({
      modelId: "openrouter/free",
      usedInputTokens: 24_000, // ~87%
      isEstimated: false,
    });
    expect(high.level).toBe("high");
    expect(high.warningMessage).not.toContain("estimated");

    const exhausted = evaluateContextStatus({
      modelId: "openrouter/free",
      usedInputTokens: 27_648,
      isEstimated: false,
    });
    expect(exhausted.level).toBe("exhausted");
    expect(exhausted.canFitNextRequest).toBe(false);
  });

  it("recomputes utilization cleanly when switching models", () => {
    const smallModel = evaluateContextStatus({
      modelId: "openrouter/free",
      usedInputTokens: 27_000,
      isEstimated: true,
    });
    const largeModel = evaluateContextStatus({
      modelId: "openai/gpt-oss-120b",
      usedInputTokens: 27_000,
      isEstimated: true,
    });
    expect(smallModel.level).toBe("exhausted");
    expect(largeModel.level).toBe("normal");
  });
});
