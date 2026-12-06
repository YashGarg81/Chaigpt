import type { LLMProvider, LLMRequest, LLMResponse } from "./types";
import { LLMAuthError, LLMContextLengthError, LLMInvalidResponseError, LLMProviderUnavailableError, LLMRateLimitError, LLMTimeoutError } from "./types";

export type LLMRoleConfig = { primary: LLMProvider; fallbacks?: LLMProvider[]; maxRetries?: number; baseDelayMs?: number };

function retryable(error: unknown) {
  return error instanceof LLMRateLimitError || error instanceof LLMTimeoutError || error instanceof LLMProviderUnavailableError;
}

/** Bounded provider failover. Authentication, context, and malformed-response
 * failures are terminal and never silently sent to a different provider. */
export async function generateWithFallback(config: LLMRoleConfig, request: LLMRequest): Promise<LLMResponse> {
  const providers = [config.primary, ...(config.fallbacks ?? [])];
  const attempts = Math.max(0, Math.min(config.maxRetries ?? 1, 3));
  let lastError: unknown;
  for (const provider of providers) {
    for (let attempt = 0; attempt <= attempts; attempt++) {
      try {
        return await provider.generate(request);
      } catch (error) {
        lastError = error;
        if (!retryable(error) || attempt === attempts) break;
        const delay = Math.min(2_000, Math.max(1, config.baseDelayMs ?? 100) * 2 ** attempt);
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, delay);
          request.signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new LLMTimeoutError("LLM request cancelled")); }, { once: true });
        });
      }
    }
  }
  if (lastError instanceof Error) throw lastError;
  throw new LLMProviderUnavailableError("No LLM provider completed the request");
}

export function isTerminalLLMError(error: unknown) {
  return error instanceof LLMAuthError || error instanceof LLMContextLengthError || error instanceof LLMInvalidResponseError;
}
