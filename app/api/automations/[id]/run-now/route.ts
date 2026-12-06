import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { buildScheduledPlan } from "@/features/agents/autonomous/scheduled-planner";
import { runAutomationNow } from "@/features/automation/scheduler/automation-runs";
import { NextResponse } from "next/server";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const limited = await enforceApiRateLimit(userId, "automations-run-now");
  if (limited) return limited;
  try {
    const { id } = await params;
    const result = await runAutomationNow({
      scheduleId: id,
      userId,
      workerId: `manual:${userId}:${crypto.randomUUID()}`,
      buildPlan: buildScheduledPlan,
    });
    return NextResponse.json(result, { status: 202 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not start schedule" }, { status: 409 });
  }
}
