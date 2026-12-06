import { describe, expect, test } from "bun:test";
import { buildScheduledPlan } from "../features/agents/autonomous/scheduled-planner";

describe("E2 scheduled planner safety bridge", () => {
  test("builds a validated read-only analyze_code plan with schema-valid arguments", async () => {
    const plan = await buildScheduledPlan({ objective: "Analyze this code: const answer = 42;", userId: "e2-unit-owner", scheduleId: "schedule-1", scheduleRevision: 0 });
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0].toolName).toBe("analyze_code");
    expect(plan.steps[0].approvalRequired).toBe(false);
    expect(plan.steps[0].safety).toBe("idempotent");
    expect(plan.steps[0].input).toEqual({ code: "const answer = 42;" });
  });

  test("rejects planner output that cannot produce executable tool arguments", async () => {
    await expect(buildScheduledPlan({ objective: "Get the weather tomorrow", userId: "e2-unit-owner", scheduleId: "schedule-2", scheduleRevision: 0 })).rejects.toThrow();
  });
});
