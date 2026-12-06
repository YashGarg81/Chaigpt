import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { prisma } from "@/lib/db";
import { isCronOccurrence, nextCronOccurrences } from "@/features/automation/scheduler/automation-runs";
import { NextResponse } from "next/server";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const limited = await enforceApiRateLimit(userId, "automations-preview");
  if (limited) return limited;
  const { id } = await params;
  const url = new URL(req.url);
  const draftSchedule = url.searchParams.get("schedule");
  const draftTimezone = url.searchParams.get("timezone");
  if (id === "draft" && draftSchedule && draftTimezone) {
    const now = new Date();
    try { return NextResponse.json({ timezone: draftTimezone, currentMatch: isCronOccurrence(draftSchedule, now, draftTimezone), nextRunAt: nextCronOccurrences(draftSchedule, now, draftTimezone)[0] ?? null, nextRuns: nextCronOccurrences(draftSchedule, now, draftTimezone) }); } catch { return NextResponse.json({ error: "Invalid cron or timezone" }, { status: 400 }); }
  }
  const schedule = await prisma.automationSchedule.findFirst({ where: { id, userId }, select: { schedule: true, timezone: true } });
  if (!schedule) return NextResponse.json({ error: "Schedule not found" }, { status: 404 });
  const now = new Date();
  return NextResponse.json({
    timezone: schedule.timezone,
    currentMatch: isCronOccurrence(schedule.schedule, now, schedule.timezone),
    nextRunAt: nextCronOccurrences(schedule.schedule, now, schedule.timezone)[0] ?? null,
    nextRuns: nextCronOccurrences(schedule.schedule, now, schedule.timezone),
  });
}
