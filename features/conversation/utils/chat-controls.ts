export const SUPPORTED_CHAT_MODELS = [
  { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B (Groq)" },
  { id: "openrouter/free", label: "OpenRouter Free (Auto)" },
  { id: "openai/gpt-4o-mini", label: "GPT-4o Mini" },
  // NOTE: claude-3.5-sonnet was retired by the provider; use a current id.
  { id: "anthropic/claude-sonnet-4.5", label: "Claude Sonnet 4.5" },
] as const;

export const MAX_SYSTEM_PROMPT_CHARS = 4_000;

const SUPPORTED_MODEL_IDS = new Set<string>(
  SUPPORTED_CHAT_MODELS.map((m) => m.id)
);

export interface ChatControlsValidationResult {
  valid: boolean;
  error?: string;
  model: string | null;
  systemPrompt: string | null;
}

export function validateChatControlsInput(input: {
  model?: unknown;
  systemPrompt?: unknown;
}): ChatControlsValidationResult {
  let normalizedModel: string | null = null;
  if (input.model !== undefined && input.model !== null && input.model !== "") {
    if (typeof input.model !== "string" || !SUPPORTED_MODEL_IDS.has(input.model.trim())) {
      return {
        valid: false,
        error: "Unsupported model selection",
        model: null,
        systemPrompt: null,
      };
    }
    normalizedModel = input.model.trim();
  }

  let normalizedPrompt: string | null = null;
  if (input.systemPrompt !== undefined && input.systemPrompt !== null) {
    if (typeof input.systemPrompt !== "string") {
      return {
        valid: false,
        error: "System prompt must be a string",
        model: null,
        systemPrompt: null,
      };
    }
    const trimmed = input.systemPrompt.trim();
    if (trimmed.length > MAX_SYSTEM_PROMPT_CHARS) {
      return {
        valid: false,
        error: `System prompt exceeds ${MAX_SYSTEM_PROMPT_CHARS} character limit`,
        model: null,
        systemPrompt: null,
      };
    }
    normalizedPrompt = trimmed.length > 0 ? trimmed : null;
  }

  return {
    valid: true,
    model: normalizedModel,
    systemPrompt: normalizedPrompt,
  };
}
