import { prisma } from "@/lib/db";

export const DEFAULT_MONTHLY_TOKEN_LIMIT = Number(
  process.env.USER_MONTHLY_TOKEN_LIMIT || 500_000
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
  let quota = await prisma.userQuota.findUnique({ where: { userId } });

  if (!quota) {
    quota = await prisma.userQuota.create({
      data: {
        userId,
        monthlyLimit: DEFAULT_MONTHLY_TOKEN_LIMIT,
        periodStart: now,
        periodEnd: nextPeriodEnd(now),
      },
    });
  } else if (now >= quota.periodEnd) {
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
          status: "RESERVED",
          periodStart: quota.periodStart,
          periodEnd: quota.periodEnd,
          expiresAt: { gt: now },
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
  const res = await recordTokenUsage(params);
  const actualTokens = Math.max(0, Math.floor(params.inputTokens)) + Math.max(0, Math.floor(params.outputTokens));
  await prisma.quotaReservation
    .updateMany({
      where: {
        requestId: params.requestId,
        userId: params.userId,
        status: { in: ["RESERVED", "PENDING_RECONCILIATION"] },
      },
      data: { status: "SETTLED", actualTokens, settledAt: new Date() },
    })
    .catch(() => {});
  return res;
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
