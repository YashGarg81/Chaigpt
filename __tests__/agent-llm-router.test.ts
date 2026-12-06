import { describe, expect, test } from "bun:test";
import { createMockLLMProvider, generateWithFallback, LLMProviderUnavailableError } from "@/features/agents/llm";

describe("agent LLM provider router", () => {
  test("uses the primary provider", async () => {
    const result = await generateWithFallback({ primary: createMockLLMProvider(["primary"]) }, { role: "planner", messages: [] });
    expect(result.text).toBe("primary");
  });

  test("falls back after a transient provider failure", async () => {
    const failing = { name: "failing", generate: async () => { throw new LLMProviderUnavailableError("down"); } };
    const result = await generateWithFallback({ primary: failing, fallbacks: [createMockLLMProvider(["fallback"])], maxRetries: 0 }, { role: "executor", messages: [] });
    expect(result.text).toBe("fallback");
  });

  test("does not exceed the retry budget", async () => {
    let calls = 0;
    const failing = { name: "failing", generate: async () => { calls++; throw new LLMProviderUnavailableError("down"); } };
    await expect(generateWithFallback({ primary: failing, maxRetries: 2, baseDelayMs: 1 }, { role: "summarizer", messages: [] })).rejects.toThrow("down");
    expect(calls).toBe(3);
  });
});
