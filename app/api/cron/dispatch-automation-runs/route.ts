import { dispatchDueAutomationRuns } from "@/features/automation/scheduler/automation-runs";
import { buildScheduledPlan } from "@/features/agents/autonomous/scheduled-planner";

export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET?.trim();
  const authorization = request.headers.get("authorization") ?? "";
  if (!expected || authorization !== `Bearer ${expected}`) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const result = await dispatchDueAutomationRuns({
      workerId: `cron-dispatch-${crypto.randomUUID()}`,
      limit: 50,
      buildPlan: buildScheduledPlan,
    });
    return Response.json(result);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Automation dispatch failed" }, { status: 500 });
  }
}
