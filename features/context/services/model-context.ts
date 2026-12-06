import { getModelContextConfig } from "../utils/token-budget";

interface CatalogModel {
  id?: string;
  context_length?: number;
  top_provider?: { context_length?: number; max_completion_tokens?: number };
}

let catalog: { expiresAt: number; request: Promise<CatalogModel[]> } | undefined;

export async function resolveModelContext(modelId: string) {
  const fallback = getModelContextConfig(modelId);
  if (modelId === "openrouter/free" || modelId === "openai/gpt-oss-120b" || process.env.NODE_ENV === "test") return fallback;
  if (!catalog || catalog.expiresAt <= Date.now()) {
    catalog = {
      expiresAt: Date.now() + 300_000,
      request: fetch("https://openrouter.ai/api/v1/models", { signal: AbortSignal.timeout(1500) })
        .then(async (response) => {
          if (!response.ok) return [];
          const result = await response.json() as { data?: CatalogModel[] };
          return Array.isArray(result.data) ? result.data : [];
        })
        .catch(() => []),
    };
  }
  const model = (await catalog.request).find((entry) => entry.id === modelId);
  const limits = [model?.context_length, model?.top_provider?.context_length]
    .filter((value): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 2048);
  if (!limits.length) return fallback;
  const totalContextTokens = Math.min(...limits);
  const completionLimit = model?.top_provider?.max_completion_tokens;
  const providerOutputLimit = typeof completionLimit === "number" && Number.isSafeInteger(completionLimit) && completionLimit > 0
    ? completionLimit : fallback.reservedOutputTokens;
  return {
    ...fallback,
    totalContextTokens,
    reservedOutputTokens: Math.min(fallback.reservedOutputTokens, providerOutputLimit, Math.floor(totalContextTokens / 4)),
    safetyMarginTokens: Math.min(fallback.safetyMarginTokens, Math.floor(totalContextTokens / 8)),
  };
}
