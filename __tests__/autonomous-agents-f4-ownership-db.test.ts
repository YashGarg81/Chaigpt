import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { prisma } from "../lib/db";
import { setAutomationAuthorizationDb, listAutomationRulesDb, toggleAutomationRuleDb } from "../features/automation/scheduler/automation-manager";
import { createDurableTask, claimExecution } from "../features/agents/autonomous/persistence";
import { createExactActionApproval } from "../features/agents/autonomous/approvals";

const enabled = process.env.AUTONOMOUS_AGENTS_QA_DB === "1";
const owner = `f4-owner-${crypto.randomUUID()}`;
const other = `f4-other-${crypto.randomUUID()}`;
const scheduleIds: string[] = [];
const taskIds: string[] = [];
const plan = { version: 1 as const, goal: "F4", constraints: [], limits: { maxSteps: 1, maxDurationMs: 10_000, maxReplans: 0, perStepTimeoutMs: 10_000, perToolTimeoutMs: 10_000, maxRetries: 0 }, steps: [{ id: "f4-step", order: 0, title: "read", description: "read", dependsOn: [], expectedOutput: "result", requiredTools: ["analyze_code"], toolName: "analyze_code", input: { value: "f4" }, safety: "idempotent" as const, approvalClass: "read-only" as const, approvalRequired: false, successCriteria: ["result"], maxAttempts: 1, timeoutMs: 10_000 }] };

describe.skipIf(!enabled)("F4 ownership and authorization boundaries", () => {
  beforeAll(async () => {
    await prisma.user.createMany({ data: [{ id: owner, clerkId: `clerk-${owner}` }, { id: other, clerkId: `clerk-${other}` }] });
  }, 120_000);
  afterAll(async () => {
    if (taskIds.length) await prisma.agentApproval.deleteMany({ where: { taskId: { in: taskIds } } });
    if (taskIds.length) await prisma.agentTask.deleteMany({ where: { id: { in: taskIds } } });
    if (scheduleIds.length) await prisma.automationRun.deleteMany({ where: { scheduleId: { in: scheduleIds } } });
    if (scheduleIds.length) await prisma.automationSchedule.deleteMany({ where: { id: { in: scheduleIds } } });
    await prisma.user.deleteMany({ where: { id: { in: [owner, other] } } });
  }, 120_000);

  test("schedule reads and updates remain owner scoped", async () => {
    const schedule = await prisma.automationSchedule.create({ data: { userId: owner, name: "f4-schedule", schedule: "* * * * *", timezone: "UTC", objective: "f4" } }); scheduleIds.push(schedule.id);
    expect((await listAutomationRulesDb(other)).some((item) => item.id === schedule.id)).toBe(false);
    expect(await toggleAutomationRuleDb(other, schedule.id, false)).toBeNull();
    expect(await setAutomationAuthorizationDb(other, schedule.id, "REVOKED")).toBeNull();
    expect((await prisma.automationSchedule.findUniqueOrThrow({ where: { id: schedule.id } })).enabled).toBe(true);
  }, 120_000);

  test("task claims enforce the immutable owner", async () => {
    const task = await createDurableTask({ userId: owner, agent: "f4", plan, availableTools: ["analyze_code"], idempotencyKey: `f4-owner-${crypto.randomUUID()}` }); taskIds.push(task.id);
    expect(await claimExecution({ taskId: task.id, ownerUserId: other, workerId: "f4-wrong-owner", expectedRevision: 0 })).toBeNull();
  }, 120_000);

  test("approval creation rejects a non-owner", async () => {
    const task = await createDurableTask({ userId: owner, agent: "f4", plan, availableTools: ["analyze_code"], idempotencyKey: `f4-approval-${crypto.randomUUID()}` }); taskIds.push(task.id);
    const claim = await claimExecution({ taskId: task.id, ownerUserId: owner, workerId: "f4-owner-worker", expectedRevision: 0 });
    expect(claim).toBeTruthy();
    await expect(createExactActionApproval({ taskId: task.id, stepId: claim!.steps[0].id, ownerUserId: owner, workerId: "f4-owner-worker", fencingToken: claim!.fencingToken, executionRevision: claim!.executionRevision, approverUserId: other, toolName: "analyze_code", actionType: "read", args: { value: "f4" } })).rejects.toThrow("FORBIDDEN");
    expect(await prisma.agentApproval.count({ where: { taskId: task.id } })).toBe(0);
  }, 120_000);
});
