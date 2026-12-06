import { getModelContextConfig, type ModelContextConfig } from "./token-budget";

export type ContextUtilizationLevel =
  | "normal"
  | "approaching"
  | "high"
  | "exhausted";

export const CONTEXT_WARNING_THRESHOLDS = {
  approaching: 0.7,
  high: 0.85,
  exhausted: 0.95,
} as const;

export interface ContextStatusSummary {
  modelId: string;
  totalContextTokens: number;
  reservedOutputTokens: number;
  safetyMarginTokens: number;
  maxInputTokens: number;
  usedInputTokens: number;
  remainingInputTokens: number;
  utilizationRatio: number;
  utilizationPercent: number;
  level: ContextUtilizationLevel;
  isEstimated: boolean;
  canFitNextRequest: boolean;
  warningMessage: string | null;
}

export function evaluateContextStatus(params: {
  modelId?: string | null;
  usedInputTokens: number;
  isEstimated: boolean;
  config?: ModelContextConfig;
}): ContextStatusSummary {
  const config = params.config ?? getModelContextConfig(params.modelId);
  const maxInputTokens = Math.max(
    1,
    config.totalContextTokens - config.reservedOutputTokens - config.safetyMarginTokens
  );
  const used = Math.max(0, Math.round(params.usedInputTokens));
  const remaining = Math.max(0, maxInputTokens - used);
  const ratio = used / maxInputTokens;
  const percent = Math.min(100, Math.round(ratio * 100));

  let level: ContextUtilizationLevel = "normal";
  if (ratio >= CONTEXT_WARNING_THRESHOLDS.exhausted || used >= maxInputTokens) {
    level = "exhausted";
  } else if (ratio >= CONTEXT_WARNING_THRESHOLDS.high) {
    level = "high";
  } else if (ratio >= CONTEXT_WARNING_THRESHOLDS.approaching) {
    level = "approaching";
  }

  const estimateNote = params.isEstimated
    ? " (estimated; provider token count unavailable)"
    : "";

  let warningMessage: string | null = null;
  if (level === "exhausted") {
    warningMessage = `Context window exhausted (${percent}%${estimateNote}). The next request may not fit.`;
  } else if (level === "high") {
    warningMessage = `High context utilization (${percent}%${estimateNote}). Approaching model capacity.`;
  } else if (level === "approaching") {
    warningMessage = `Context utilization is at ${percent}%${estimateNote}.`;
  }

  return {
    modelId: config.modelId,
    totalContextTokens: config.totalContextTokens,
    reservedOutputTokens: config.reservedOutputTokens,
    safetyMarginTokens: config.safetyMarginTokens,
    maxInputTokens,
    usedInputTokens: used,
    remainingInputTokens: remaining,
    utilizationRatio: Number(ratio.toFixed(4)),
    utilizationPercent: percent,
    level,
    isEstimated: params.isEstimated,
    canFitNextRequest: level !== "exhausted",
    warningMessage,
  };
}
