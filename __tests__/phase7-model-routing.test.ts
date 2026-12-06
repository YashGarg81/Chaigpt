import { describe, expect, it } from "bun:test";
import {
  classifyTaskCapability,
  DEFAULT_FREE_MODEL,
  selectEffectiveModel,
} from "@/features/intelligence/orchestration/model-router";

describe("Phase 7.10 & 7.11 — Multi-Model Intelligence & Personalization", () => {
  it("classifies task capabilities deterministically", () => {
    expect(classifyTaskCapability("Fix this TypeScript bug")).toBe("coding");
    expect(classifyTaskCapability("Research latest NVIDIA news with sources")).toBe("research");
    expect(classifyTaskCapability("Compare two architectures step-by-step")).toBe("reasoning");
    expect(classifyTaskCapability("Hello!")).toBe("general");
  });

  it("enforces conversation override > user default > openrouter/free and rejects disallowed models", () => {
    expect(
      selectEffectiveModel({
        conversationModel: "openai/gpt-4o-mini",
        userDefaultModel: "anthropic/claude-3.5-sonnet",
      })
    ).toEqual({ modelId: "openai/gpt-4o-mini", source: "conversation" });

    expect(
      selectEffectiveModel({
        conversationModel: null,
        userDefaultModel: "openai/gpt-4o-mini",
      })
    ).toEqual({ modelId: "openai/gpt-4o-mini", source: "user" });

    expect(
      selectEffectiveModel({
        conversationModel: "unapproved/paid-model",
        userDefaultModel: null,
        allowedModels: [DEFAULT_FREE_MODEL, "openai/gpt-4o-mini"],
      })
    ).toEqual({ modelId: DEFAULT_FREE_MODEL, source: "fallback" });
  });
});
