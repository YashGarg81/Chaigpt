import type { LLMProvider, LLMResponse } from "./types";

export function createMockLLMProvider(responses: string[] = ["{}"]): LLMProvider {
  let index = 0;
  return {
    name: "mock",
    async generate(): Promise<LLMResponse> {
      const text = responses[Math.min(index++, responses.length - 1)] ?? "{}";
      return { text, model: "mock", finishReason: "stop", usage: { totalTokens: 0 } };
    },
  };
}
