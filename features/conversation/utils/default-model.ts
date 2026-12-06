import { SUPPORTED_CHAT_MODELS } from "@/features/conversation/utils/chat-controls";

export const FALLBACK_DEFAULT_MODEL = "openrouter/free";

export function resolveDefaultModel(preference: string | null | undefined): string {
  if (preference && SUPPORTED_CHAT_MODELS.some((model) => model.id === preference)) {
    return preference;
  }
  return FALLBACK_DEFAULT_MODEL;
}
