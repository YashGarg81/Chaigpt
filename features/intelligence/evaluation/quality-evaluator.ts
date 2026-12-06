import { prisma } from "@/lib/db";

export interface QualityEvaluationInput {
  toolCallsTotal: number;
  toolCallsSucceeded: number;
  citationCount: number;
  latencyMs: number;
  unverifiedClaimDetected: boolean;
}

export interface QualityEvaluationResult {
  toolSuccessRate: number;
  citationCount: number;
  latencyMs: number;
  passed: boolean;
  issues: string[];
}

/**
 * 7.15: Computes reproducible local quality metrics without sending private
 * conversations to external evaluation services.
 */
export function evaluateResponseQuality(
  input: QualityEvaluationInput
): QualityEvaluationResult {
  const toolSuccessRate =
    input.toolCallsTotal > 0 ? input.toolCallsSucceeded / input.toolCallsTotal : 1;
  const issues: string[] = [];
  if (toolSuccessRate < 1) issues.push("One or more tool calls failed.");
  if (input.unverifiedClaimDetected) issues.push("Unverified claim indicator triggered.");

  return {
    toolSuccessRate,
    citationCount: input.citationCount,
    latencyMs: input.latencyMs,
    passed: issues.length === 0,
    issues,
  };
}

/** Persists a quality evaluation record for a user response. */
export async function recordQualityEvaluationDb(
  userId: string,
  input: QualityEvaluationInput & { conversationId?: string | null }
): Promise<QualityEvaluationResult> {
  const result = evaluateResponseQuality(input);
  await prisma.qualityEvaluation.create({
    data: {
      userId,
      conversationId: input.conversationId ?? null,
      toolSuccessRate: result.toolSuccessRate,
      citationCount: result.citationCount,
      latencyMs: Math.round(result.latencyMs),
      passed: result.passed,
    },
  });
  return result;
}

/** Lists recent quality evaluations for a user. */
export async function listQualityEvaluationsDb(userId: string, limit = 20) {
  return prisma.qualityEvaluation.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(limit, 1), 100),
  });
}
