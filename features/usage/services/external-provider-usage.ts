import { prisma } from "@/lib/db";

export type ExternalCostStatus = "ACTUAL" | "ESTIMATED" | "UNAVAILABLE" | "UNVERIFIED";

export type ExternalApiCallStatus =
  | "SUCCESS"
  | "FAILED"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "CIRCUIT_OPEN";

export interface RecordExternalApiUsageInput {
  userId: string;
  conversationId?: string | null;
  requestId: string;
  provider: string;
  service: string;
  operation: string;
  status: ExternalApiCallStatus;
  httpStatus?: number | null;
  latencyMs?: number | null;
  usageUnits?: number;
  retryCount?: number;
  costUsd?: number | null;
  costStatus?: ExternalCostStatus;
}

/**
 * Records external provider API usage in a dedicated ledger (`ExternalApiUsage`),
 * completely separate from `TokenUsage`, `UserQuota`, and `QuotaReservation`.
 * Idempotent per `(requestId, provider, operation)` to prevent duplicate charges/records.
 * Never stores API keys, authorization headers, or request payloads.
 */
export async function recordExternalApiUsage(
  input: RecordExternalApiUsageInput
): Promise<{ recorded: boolean; duplicate: boolean }> {
  if (!input.userId || !input.requestId || !input.provider || !input.operation) {
    throw new Error("Missing required external usage fields");
  }

  const costStatus: ExternalCostStatus = input.costStatus ?? "UNAVAILABLE";
  const costUsd =
    costStatus === "ACTUAL" || costStatus === "ESTIMATED"
      ? typeof input.costUsd === "number" && Number.isFinite(input.costUsd) && input.costUsd >= 0
        ? input.costUsd
        : null
      : null;

  try {
    await prisma.externalApiUsage.upsert({
      where: {
        requestId_provider_operation: {
          requestId: input.requestId,
          provider: input.provider,
          operation: input.operation,
        },
      },
      create: {
        userId: input.userId,
        conversationId: input.conversationId ?? null,
        requestId: input.requestId,
        provider: input.provider,
        service: input.service,
        operation: input.operation,
        status: input.status,
        httpStatus: input.httpStatus ?? null,
        latencyMs: input.latencyMs ?? null,
        usageUnits: Math.max(0, Math.floor(input.usageUnits ?? 1)),
        retryCount: Math.max(0, Math.floor(input.retryCount ?? 0)),
        costUsd,
        costStatus,
      },
      update: {},
    });
    return { recorded: true, duplicate: false };
  } catch (err) {
    // Handle race condition on unique constraint gracefully as idempotent duplicate
    if (err instanceof Error && err.message.includes("Unique constraint")) {
      return { recorded: false, duplicate: true };
    }
    throw err;
  }
}
