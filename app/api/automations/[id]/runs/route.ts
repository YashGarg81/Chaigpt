import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { prisma } from "@/lib/db";
import { NextResponse } from "next/server";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const limited = await enforceApiRateLimit(userId, "automations-runs");
  if (limited) return limited;
  const { id } = await params;
  const url = new URL(req.url);
  const take = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 25) || 25, 1), 100);
  const schedule = await prisma.automationSchedule.findFirst({ where: { id, userId }, select: { id: true } });
  if (!schedule) return NextResponse.json({ error: "Schedule not found" }, { status: 404 });
  const runs = await prisma.automationRun.findMany({
    where: { scheduleId: id },
    orderBy: [{ occurrenceAt: "desc" }, { createdAt: "desc" }],
    take,
    select: { id: true, occurrenceKey: true, occurrenceAt: true, status: true, attempts: true, nextAttemptAt: true, lastError: true, claimedAt: true, startedAt: true, completedAt: true, agentTaskId: true },
  });
  return NextResponse.json({ runs });
}
