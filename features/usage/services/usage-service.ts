import { prisma } from "@/lib/db";

const DEFAULT_TOKEN_LIMIT = 500_000;

/**
 * Parses `USER_MONTHLY_TOKEN_LIMIT`, rejecting NaN/negative/non-integer
 * values and empty strings (which `Number()` would silently coerce).
 */
function parseMonthlyTokenLimit(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_TOKEN_LIMIT;
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) return DEFAULT_TOKEN_LIMIT;
  return n;
}

export const DEFAULT_MONTHLY_TOKEN_LIMIT = parseMonthlyTokenLimit(
  process.env.USER_MONTHLY_TOKEN_LIMIT
);
const PERIOD_DAYS = 30;

export interface QuotaStatus {
  used: number;
  limit: number;
  remaining: number;
  percentage: number;
  periodStart: string;
  resetAt: string;
  hasEstimated: boolean;
}

function nextPeriodEnd(from: Date): Date {
  return new Date(from.getTime() + PERIOD_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * Returns the authenticated user's current token usage quota status,
 * auto-initializing or rolling over expired 30-day periods.
 */
export async function getUserQuotaStatus(userId: string): Promise<QuotaStatus> {
  const now = new Date();
  // 5.11: race-safe initialization — two concurrent requests must not both
  // try to create the same user's quota row.
  let quota = await prisma.userQuota.upsert({
    where: { userId },
    create: {
      userId,
      monthlyLimit: DEFAULT_MONTHLY_TOKEN_LIMIT,
      periodStart: now,
      periodEnd: nextPeriodEnd(now),
    },
    update: {},
  });

  if (now >= quota.periodEnd) {
    quota = await prisma.userQuota.update({
      where: { userId },
      data: {
        periodStart: now,
        periodEnd: nextPeriodEnd(now),
      },
    });
  }

  const agg = await prisma.tokenUsage.aggregate({
    where: {
      userId,
      createdAt: {
        gte: quota.periodStart,
        lt: quota.periodEnd,
      },
    },
    _sum: { totalTokens: true },
  });

  const estimatedCount = await prisma.tokenUsage.count({
    where: {
      userId,
      isEstimated: true,
      createdAt: { gte: quota.periodStart, lt: quota.periodEnd },
    },
  });

  const used = agg._sum.totalTokens ?? 0;
  const limit = quota.monthlyLimit;
  const remaining = Math.max(0, limit - used);
  const percentage = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;

  return {
    used,
    limit,
    remaining,
    percentage,
    periodStart: quota.periodStart.toISOString(),
    resetAt: quota.periodEnd.toISOString(),
    hasEstimated: estimatedCount > 0,
  };
}

export async function checkQuotaAvailable(userId: string): Promise<{
  allowed: boolean;
  status: QuotaStatus;
}> {
  const status = await getUserQuotaStatus(userId);
  return {
    allowed: status.used < status.limit,
    status,
  };
}

const RESERVATION_TTL_MS = 5 * 60 * 1000;

/**
 * Atomically checks quota availability under a row-level lock on `UserQuota`
 * and persists an active `RESERVED` row so concurrent requests cannot race
 * past the remaining quota.
 */
export async function reserveQuotaForRequest(params: {
  userId: string;
  conversationId?: string;
  requestId?: string;
  estimatedTokens: number;
}): Promise<{ allowed: boolean; status: QuotaStatus }> {
  await getUserQuotaStatus(params.userId);
  const now = new Date();
  const reservedTokens = Math.max(0, Math.floor(params.estimatedTokens));
  const requestId = params.requestId || `res_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "UserQuota" WHERE "userId" = ${params.userId} FOR UPDATE`;
    const quota = await tx.userQuota.findUniqueOrThrow({
      where: { userId: params.userId },
    });

    const [usageAgg, resAgg] = await Promise.all([
      tx.tokenUsage.aggregate({
        where: {
          userId: params.userId,
          createdAt: { gte: quota.periodStart, lt: quota.periodEnd },
        },
        _sum: { totalTokens: true },
      }),
      tx.quotaReservation.aggregate({
        where: {
          userId: params.userId,
          periodStart: quota.periodStart,
          periodEnd: quota.periodEnd,
          // P0-04: count not-yet-reconciled reservations too, so quota
          // isn't released from accounting before actual usage is known.
          OR: [
            { status: "RESERVED", expiresAt: { gt: now } },
            { status: "PENDING_RECONCILIATION" },
          ],
        },
        _sum: { reservedTokens: true },
      }),
    ]);

    const used = usageAgg._sum.totalTokens ?? 0;
    const activeReserved = resAgg._sum.reservedTokens ?? 0;
    const limit = quota.monthlyLimit;
    const remaining = Math.max(0, limit - used - activeReserved);
    const allowed = used + activeReserved + reservedTokens <= limit && used + activeReserved < limit;

    if (allowed && reservedTokens > 0) {
      await tx.quotaReservation.upsert({
        where: { requestId },
        create: {
          userId: params.userId,
          conversationId: params.conversationId || "unknown",
          requestId,
          reservedTokens,
          status: "RESERVED",
          periodStart: quota.periodStart,
          periodEnd: quota.periodEnd,
          expiresAt: new Date(now.getTime() + RESERVATION_TTL_MS),
        },
        update: {},
      });
    }

    return {
      allowed,
      status: {
        used,
        limit,
        remaining,
        percentage: limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100,
        periodStart: quota.periodStart.toISOString(),
        resetAt: quota.periodEnd.toISOString(),
        hasEstimated: false,
      },
    };
  });
}

export async function settleQuotaReservation(params: {
  userId: string;
  conversationId: string;
  requestId: string;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  isEstimated: boolean;
}): Promise<{ recorded: boolean; duplicate?: boolean }> {
  const actualTokens = Math.max(0, Math.floor(params.inputTokens)) + Math.max(0, Math.floor(params.outputTokens));
  // Record usage first; remember (don't silently swallow) a ledger error.
  let usageResult: { recorded: boolean; duplicate?: boolean };
  let usageError: unknown = null;
  try {
    usageResult = await recordTokenUsage(params);
  } catch (err) {
    usageResult = { recorded: false };
    usageError = err;
  }
  // M1/L11: do NOT swallow reservation-settle errors. Only mark SETTLED when
  // usage was recorded (or already present); otherwise PENDING_RECONCILIATION.
  const settledStatus = usageError ? "PENDING_RECONCILIATION" : "SETTLED";
  try {
    await prisma.quotaReservation.updateMany({
      where: {
        requestId: params.requestId,
        userId: params.userId,
        status: { in: ["RESERVED", "PENDING_RECONCILIATION"] },
      },
      data: { status: settledStatus, actualTokens, ...(settledStatus === "SETTLED" ? { settledAt: new Date() } : {}) },
    });
  } catch {
    // leave reservation for reconcileStaleQuotaReservations
  }
  if (usageError) throw usageError;
  return usageResult;
}

/**
 * Renews a `RESERVED` reservation's expiry while a long generation is active,
 * so it can't expire before usage is known. No-op if already settled/released.
 */
export async function renewQuotaReservation(params: {
  userId: string;
  requestId: string;
}): Promise<void> {
  await prisma.quotaReservation
    .updateMany({
      where: { requestId: params.requestId, userId: params.userId, status: "RESERVED" },
      data: { expiresAt: new Date(Date.now() + RESERVATION_TTL_MS) },
    })
    .catch(() => {});
}

export async function markQuotaReservationPendingReconciliation(params: {
  userId: string;
  requestId: string;
}): Promise<void> {
  await prisma.quotaReservation
    .updateMany({
      where: { requestId: params.requestId, userId: params.userId, status: "RESERVED" },
      data: { status: "PENDING_RECONCILIATION" },
    })
    .catch(() => {});
}

/**
 * Reconciliation sweep (P0-04). Resolves stale, unsettled reservations:
 * - `RESERVED` past expiry with matching recorded token usage -> SETTLED.
 * - `RESERVED` past expiry with no usage -> RELEASED.
 * - `PENDING_RECONCILIATION` older than `staleAfterMs` with recorded usage ->
 *   SETTLED; otherwise RELEASED.
 * Returns counts. Intended to be invoked by a scheduler / cron.
 */
export async function reconcileStaleQuotaReservations(params?: {
  userId?: string;
  staleAfterMs?: number;
  now?: Date;
}): Promise<{ settled: number; released: number }> {
  const now = params?.now ?? new Date();
  const staleAfterMs = params?.staleAfterMs ?? RESERVATION_TTL_MS;
  const staleBefore = new Date(now.getTime() - staleAfterMs);

  const where = {
    ...(params?.userId ? { userId: params.userId } : {}),
    OR: [
      { status: "RESERVED", expiresAt: { lte: now } },
      { status: "PENDING_RECONCILIATION", updatedAt: { lte: staleBefore } },
    ],
  };

  const stale = await prisma.quotaReservation.findMany({ where, take: 500 });
  let settled = 0;
  let released = 0;

  for (const r of stale) {
    const usage = await prisma.tokenUsage.aggregate({
      where: { userId: r.userId, requestId: r.requestId },
      _sum: { totalTokens: true },
    });
    const actual = usage._sum.totalTokens ?? null;
    if (actual !== null && actual > 0) {
      await prisma.quotaReservation.updateMany({
        where: { id: r.id, status: { in: ["RESERVED", "PENDING_RECONCILIATION"] } },
        data: { status: "SETTLED", actualTokens: actual, settledAt: new Date() },
      });
      settled += 1;
    } else {
      await prisma.quotaReservation.updateMany({
        where: { id: r.id, status: { in: ["RESERVED", "PENDING_RECONCILIATION"] } },
        data: { status: "RELEASED" },
      });
      released += 1;
    }
  }

  return { settled, released };
}

export async function releaseQuotaReservation(params: {
  userId: string;
  requestId: string;
}): Promise<void> {
  await prisma.quotaReservation
    .updateMany({
      where: { requestId: params.requestId, userId: params.userId, status: "RESERVED" },
      data: { status: "RELEASED" },
    })
    .catch(() => {});
}

/**
 * Immutably and idempotently records token usage for a completed or aborted request.
 * Never overwrites an existing record for the same `requestId` (catches Prisma P2002).
 */
export async function recordTokenUsage(params: {
  userId: string;
  conversationId: string;
  requestId: string;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  isEstimated: boolean;
}): Promise<{ recorded: boolean; duplicate?: boolean }> {
  const inputTokens = Math.max(0, Math.floor(params.inputTokens));
  const outputTokens = Math.max(0, Math.floor(params.outputTokens));
  const totalTokens = inputTokens + outputTokens;
  if (totalTokens <= 0) return { recorded: false };

  try {
    await prisma.tokenUsage.create({
      data: {
        userId: params.userId,
        conversationId: params.conversationId,
        requestId: params.requestId,
        modelId: params.modelId,
        inputTokens,
        outputTokens,
        totalTokens,
        isEstimated: params.isEstimated,
      },
    });
    return { recorded: true };
  } catch (err: unknown) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "P2002") {
      return { recorded: false, duplicate: true };
    }
    throw err;
  }
}
