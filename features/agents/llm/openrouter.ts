import { generateText } from "ai";
import { getChatModel } from "@/features/ai/utils/model";
import type { LLMProvider, LLMRequest, LLMResponse } from "./types";
import { LLMAuthError, LLMContextLengthError, LLMProviderUnavailableError, LLMRateLimitError, LLMTimeoutError } from "./types";

function mapProviderError(error: unknown): Error {
  const message = error instanceof Error ? error.message : "LLM provider request failed";
  const status = typeof error === "object" && error !== null && "statusCode" in error
    ? Number((error as { statusCode?: unknown }).statusCode)
    : 0;
  if (status === 401 || status === 403 || /api.?key|unauthori[sz]ed/i.test(message)) return new LLMAuthError("LLM authentication failed");
  if (status === 429 || /rate.?limit|too many/i.test(message)) return new LLMRateLimitError("LLM rate limit exceeded");
  if (status === 408 || /timeout|timed out|abort/i.test(message)) return new LLMTimeoutError("LLM request timed out");
  if (status === 413 || /context length|too long/i.test(message)) return new LLMContextLengthError("LLM context limit exceeded");
  return new LLMProviderUnavailableError("LLM provider unavailable");
}

export const openRouterProvider: LLMProvider = {
  name: "openrouter-compatible",
  async generate(request: LLMRequest): Promise<LLMResponse> {
    try {
      const result = await generateText({
        model: getChatModel(request.model),
        messages: request.messages,
        temperature: request.temperature,
        maxOutputTokens: request.maxOutputTokens,
        abortSignal: request.signal,
      });
      return {
        text: result.text,
        model: request.model ?? "configured",
        finishReason: result.finishReason,
        usage: {
          inputTokens: result.usage?.inputTokens,
          outputTokens: result.usage?.outputTokens,
          totalTokens: result.usage?.totalTokens,
        },
      };
    } catch (error) {
      throw mapProviderError(error);
    }
  },
};
