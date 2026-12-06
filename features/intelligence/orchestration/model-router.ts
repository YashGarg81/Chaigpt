export type TaskCapability = "general" | "reasoning" | "coding" | "research";

export const DEFAULT_FREE_MODEL = "openrouter/free";

/**
 * 7.11: Classifies the primary capability required for a prompt without
 * overriding explicit user or conversation model selections.
 */
export function classifyTaskCapability(prompt: string): TaskCapability {
  const clean = prompt.toLowerCase();
  if (/\b(code|typescript|bug|refactor|function|test|sql|prisma)\b/.test(clean)) {
    return "coding";
  }
  if (/\b(research|sources|citations|latest|news|stock|cricket)\b/.test(clean)) {
    return "research";
  }
  if (/\b(compare|plan|analyze|trade[- ]?off|architect|step[- ]by[- ]step)\b/.test(clean)) {
    return "reasoning";
  }
  return "general";
}

/**
 * Resolves the effective model strictly following:
 * conversation override > user preference > openrouter/free.
 */
export function selectEffectiveModel(input: {
  conversationModel?: string | null;
  userDefaultModel?: string | null;
  allowedModels?: readonly string[];
}): { modelId: string; source: "conversation" | "user" | "fallback" } {
  const conv = input.conversationModel?.trim();
  const user = input.userDefaultModel?.trim();
  const isAllowed = (id: string) =>
    !input.allowedModels || input.allowedModels.includes(id);

  if (conv && isAllowed(conv)) {
    return { modelId: conv, source: "conversation" };
  }
  if (user && isAllowed(user)) {
    return { modelId: user, source: "user" };
  }
  return { modelId: DEFAULT_FREE_MODEL, source: "fallback" };
}
