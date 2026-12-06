import { createOpenAI } from "@ai-sdk/openai";
import { getOpenRouterApiKey } from "@/lib/env";
import { SUPPORTED_CHAT_MODELS } from "@/features/conversation/utils/chat-controls";

/** Default Groq model used when a conversation has no model override. */
export const DEFAULT_CHAT_MODEL = "openai/gpt-oss-120b";

const SUPPORTED_MODEL_IDS = new Set<string>(
  SUPPORTED_CHAT_MODELS.map((model) => model.id)
);

/**
 * Resolves a conversation/user model override to a currently supported id.
 * Stale ids persisted before a provider retired a model must not be sent to
 * the provider (that would fail the whole request); fall back to the default.
 */
export function resolveChatModelId(preferred?: string | null): string {
  const candidate = typeof preferred === "string" ? preferred.trim() : "";
  return candidate && SUPPORTED_MODEL_IDS.has(candidate)
    ? candidate
    : DEFAULT_CHAT_MODEL;
}

/**
 * Returns an OpenRouter language model instance for chat completions.
 *
 * @param modelId - Optional model identifier; falls back to {@link DEFAULT_CHAT_MODEL}.
 */
export function getChatModel(modelId?: string | null) {
  const resolved = resolveChatModelId(modelId);
  if (resolved === "openai/gpt-oss-120b") {
    const groqKey = process.env.GROQ_API_KEY?.trim();
    if (!groqKey) {
      throw new Error("GROQ_API_KEY is not configured");
    }
    const groq = createOpenAI({
      baseURL: "https://api.groq.com/openai/v1",
      apiKey: groqKey,
    });
    return groq.chat(resolved);
  }
  const openrouter = createOpenAI({
    baseURL: "https://openrouter.ai/api/v1",
    apiKey: getOpenRouterApiKey(),
  });
  return openrouter.chat(resolved);
}