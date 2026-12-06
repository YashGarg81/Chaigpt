import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { getUserQuotaStatus } from "@/features/usage/services/usage-service";
import { checkRateLimit } from "@/lib/rate-limit";
import { prisma } from "@/lib/db";

function isAdminUser(userId: string): boolean {
  const adminIds = (process.env.ADMIN_USER_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return adminIds.includes(userId);
}

interface ProviderMetricRow {
  provider: string;
  requests: number;
  failures: number;
  failureRate: number;
}

function aggregateProviderRows(
  rows: Array<{ provider: string; status: string }>
): ProviderMetricRow[] {
  const byProvider = new Map<
    string,
    { requests: number; failures: number }
  >();
  for (const row of rows) {
    const entry = byProvider.get(row.provider) ?? {
      requests: 0,
      failures: 0,
    };
    entry.requests += 1;
    if (row.status !== "success") {
      entry.failures += 1;
    }
    byProvider.set(row.provider, entry);
  }
  return Array.from(byProvider.entries()).map(([provider, s]) => ({
    provider,
    requests: s.requests,
    failures: s.failures,
    failureRate: s.requests > 0 ? Number((s.failures / s.requests).toFixed(4)) : 0,
  }));
}

export async function GET() {
  await auth.protect();
  const user = await requireUser();

  const rate = await checkRateLimit(`usage:${user.id}`, 60, 60_000);
  if (rate.unavailable) {
    return Response.json(
      { error: "Usage service temporarily unavailable." },
      { status: 503, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many usage requests." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  const status = await getUserQuotaStatus(user.id);
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const userExternalRows = await prisma.externalApiUsage
    .findMany({
      where: { userId: user.id, createdAt: { gte: since } },
      select: { provider: true, status: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 500,
    })
    .catch(() => []);

  const isAdmin = isAdminUser(user.id);
  const adminExternalRows = isAdmin
    ? await prisma.externalApiUsage
        .findMany({
          where: { createdAt: { gte: since } },
          select: { provider: true, status: true },
          orderBy: { createdAt: "desc" },
          take: 1000,
        })
        .catch(() => [])
    : null;

  return Response.json({
    ...status,
    isAdmin,
    externalApiUsage: {
      windowDays: 7,
      byProvider: aggregateProviderRows(userExternalRows),
      totalRequests: userExternalRows.length,
    },
    ...(adminExternalRows
      ? {
          adminProviderHealth: {
            windowDays: 7,
            byProvider: aggregateProviderRows(adminExternalRows),
            totalRequests: adminExternalRows.length,
          },
        }
      : {}),
  });
}
