export type LLMMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type LLMUsage = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  costUsd?: number;
};

export type LLMRequest = {
  role: "planner" | "executor" | "summarizer";
  model?: string;
  messages: LLMMessage[];
  maxOutputTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
};

export type LLMResponse = {
  text: string;
  model: string;
  finishReason?: string;
  usage?: LLMUsage;
};

export interface LLMProvider {
  readonly name: string;
  generate(request: LLMRequest): Promise<LLMResponse>;
}

export class LLMRateLimitError extends Error { readonly code = "rate_limit"; }
export class LLMTimeoutError extends Error { readonly code = "timeout"; }
export class LLMProviderUnavailableError extends Error { readonly code = "provider_unavailable"; }
export class LLMContextLengthError extends Error { readonly code = "context_length"; }
export class LLMInvalidResponseError extends Error { readonly code = "invalid_response"; }
export class LLMAuthError extends Error { readonly code = "auth"; }
