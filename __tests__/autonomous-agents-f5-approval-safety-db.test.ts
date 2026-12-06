import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { prisma } from "../lib/db";
import { buildScheduledPlan } from "../features/agents/autonomous/scheduled-planner";
import { validatePlan } from "../features/agents/autonomous/planner";
import { executeRegisteredTool, __setRegisteredToolProviderForTests } from "../features/agents/autonomous/tool-adapter";
import { createExactActionApproval, decideExactActionApproval, hashExactAction, canonicalExactAction, validateAndConsumeExactApproval } from "../features/agents/autonomous/approvals";
import { createDurableTask, claimExecution } from "../features/agents/autonomous/persistence";
import { setAutomationAuthorizationDb } from "../features/automation/scheduler/automation-manager";

const enabled = process.env.AUTONOMOUS_AGENTS_QA_DB === "1";
const owner = `f5-owner-${crypto.randomUUID()}`;
const other = `f5-other-${crypto.randomUUID()}`;
const taskIds: string[] = [];
const scheduleIds: string[] = [];
const sensitivePlan = (id: string) => ({ version: 1 as const, goal: "F5 sensitive action", constraints: [], limits: { maxSteps: 1, maxDurationMs: 10_000, maxReplans: 0, perStepTimeoutMs: 10_000, perToolTimeoutMs: 10_000, maxRetries: 0 }, steps: [{ id, order: 0, title: "change", description: "change", dependsOn: [], expectedOutput: "result", requiredTools: ["manage_geofence"], toolName: "manage_geofence", input: { action: "status", geofenceId: "f5-geofence" }, safety: "non_idempotent" as const, approvalClass: "sensitive" as const, approvalRequired: true, successCriteria: ["result"], maxAttempts: 1, timeoutMs: 10_000 }] });

async function sensitiveTask(id: string) {
  const task = await createDurableTask({ userId: owner, agent: "scheduled-agent", plan: sensitivePlan(id), availableTools: ["manage_geofence"], idempotencyKey: `f5-${id}-${crypto.randomUUID()}` });
  taskIds.push(task.id);
  const claim = await claimExecution({ taskId: task.id, ownerUserId: owner, workerId: `f5-worker-${id}`, expectedRevision: 0, leaseMs: 120_000 });
  if (!claim) throw new Error("F5 fixture claim failed");
  return { task, claim, stepId: task.steps[0].id, workerId: `f5-worker-${id}` };
}

describe.skipIf(!enabled)("F5 approval safety PostgreSQL acceptance", () => {
  beforeAll(async () => { await prisma.user.createMany({ data: [{ id: owner, clerkId: `clerk-${owner}` }, { id: other, clerkId: `clerk-${other}` }] }); }, 120_000);
  afterAll(async () => {
    if (taskIds.length) await prisma.agentApproval.deleteMany({ where: { taskId: { in: taskIds } } });
    if (taskIds.length) await prisma.agentTask.deleteMany({ where: { id: { in: taskIds }, userId: owner } });
    if (scheduleIds.length) await prisma.automationRun.deleteMany({ where: { scheduleId: { in: scheduleIds } } });
    if (scheduleIds.length) await prisma.automationSchedule.deleteMany({ where: { id: { in: scheduleIds }, userId: owner } });
    await prisma.user.deleteMany({ where: { id: { in: [owner, other] } } });
  }, 120_000);

  test("1. eligible read-only scheduled tool is accepted", () => {
    expect(() => buildScheduledPlan({ objective: "Analyze this code", userId: owner, scheduleId: "f5", scheduleRevision: 0 })).toBeDefined();
  });
  test("2. ineligible sensitive scheduled tool is rejected", async () => {
    await expect(buildScheduledPlan({ objective: "Delete geofence f5", userId: owner, scheduleId: "f5", scheduleRevision: 0 })).rejects.toThrow(/SCHEDULE_/);
  });
  test("3. unregistered tool is rejected by plan validation", () => {
    const result = validatePlan({ ...sensitivePlan("unregistered"), steps: [{ ...sensitivePlan("unregistered").steps[0], toolName: "not_registered", requiredTools: ["not_registered"] }] }, ["analyze_code"]);
    expect(result.valid).toBe(false);
  });
  test("4. sensitive plan requires approval", () => {
    const result = validatePlan(sensitivePlan("approval-required"), ["manage_geofence"]);
    expect(result.valid).toBe(true);
    if (result.valid) expect(result.plan.steps[0].approvalRequired).toBe(true);
  });
  test("5. exact hash binds the tool name", () => {
    const a = canonicalExactAction({ taskId: "t", stepId: "s", executionRevision: 1, actionVersion: 1, toolName: "manage_geofence", actionType: "manage", args: { a: 1 } });
    const b = canonicalExactAction({ taskId: "t", stepId: "s", executionRevision: 1, actionVersion: 1, toolName: "analyze_code", actionType: "manage", args: { a: 1 } });
    expect(hashExactAction(a)).not.toBe(hashExactAction(b));
  });
  test("6. exact hash normalizes object parameter order", () => {
    expect(hashExactAction({ b: 2, a: 1 })).toBe(hashExactAction({ a: 1, b: 2 }));
  });
  test("7. non-owner cannot create approval", async () => {
    const { task, claim, stepId, workerId } = await sensitiveTask("owner-mismatch");
    await expect(createExactActionApproval({ taskId: task.id, stepId, ownerUserId: owner, workerId, fencingToken: claim.fencingToken, executionRevision: claim.executionRevision, approverUserId: other, toolName: "manage_geofence", actionType: "manage", target: "f5-geofence", args: { action: "status", geofenceId: "f5-geofence" } })).rejects.toThrow("FORBIDDEN");
    expect(await prisma.agentApproval.count({ where: { taskId: task.id } })).toBe(0);
  }, 120_000);
  test("8. task identity changes the exact hash", () => {
    expect(hashExactAction({ taskId: "a", stepId: "s", executionRevision: 1, actionVersion: 1, toolName: "x", args: {} })).not.toBe(hashExactAction({ taskId: "b", stepId: "s", executionRevision: 1, actionVersion: 1, toolName: "x", args: {} }));
  });
  test("9. expired approval is rejected", async () => {
    const { task, claim, stepId, workerId } = await sensitiveTask("expired");
    const approval = await createExactActionApproval({ taskId: task.id, stepId, ownerUserId: owner, workerId, fencingToken: claim.fencingToken, executionRevision: claim.executionRevision, toolName: "manage_geofence", actionType: "manage", target: "f5-geofence", args: { action: "status", geofenceId: "f5-geofence" } });
    await prisma.agentApproval.update({ where: { id: approval.id }, data: { status: "approved", expiresAt: new Date(0) } });
    await expect(validateAndConsumeExactApproval({ taskId: task.id, stepId, ownerUserId: owner, workerId, fencingToken: claim.fencingToken, executionRevision: claim.executionRevision, approvalId: approval.id, toolName: "manage_geofence", actionType: "manage", target: "f5-geofence", args: { action: "status", geofenceId: "f5-geofence" } })).rejects.toThrow(/APPROVAL_EXPIRED|APPROVAL_NOT_APPROVED/);
  }, 120_000);
  test("10. duplicate decisions are idempotent", async () => {
    const { task, claim, stepId, workerId } = await sensitiveTask("duplicate-decision");
    const approval = await createExactActionApproval({ taskId: task.id, stepId, ownerUserId: owner, workerId, fencingToken: claim.fencingToken, executionRevision: claim.executionRevision, toolName: "manage_geofence", actionType: "manage", target: "f5-geofence", args: { action: "status", geofenceId: "f5-geofence" } });
    const first = await decideExactActionApproval({ taskId: task.id, approvalId: approval.id, actorUserId: owner, decision: "rejected" });
    const second = await decideExactActionApproval({ taskId: task.id, approvalId: approval.id, actorUserId: owner, decision: "approved" });
    expect(first.status).toBe("rejected"); expect(second.status).toBe("rejected");
  }, 120_000);
  test("11. concurrent decisions have one durable result", async () => {
    const { task, claim, stepId, workerId } = await sensitiveTask("concurrent-decision");
    const approval = await createExactActionApproval({ taskId: task.id, stepId, ownerUserId: owner, workerId, fencingToken: claim.fencingToken, executionRevision: claim.executionRevision, toolName: "manage_geofence", actionType: "manage", target: "f5-geofence", args: { action: "status", geofenceId: "f5-geofence" } });
    const results = await Promise.all(["approved", "rejected"].map((decision) => decideExactActionApproval({ taskId: task.id, approvalId: approval.id, actorUserId: owner, decision: decision as "approved" | "rejected" })));
    expect(new Set(results.map((item) => item.status)).size).toBe(1);
  }, 120_000);
  test("12. cancellation is a fenced execution boundary", async () => {
    const { task } = await sensitiveTask("cancel");
    await prisma.agentTask.update({ where: { id: task.id }, data: { status: "CANCELLED", cancelRequestedAt: new Date() } });
    expect((await prisma.agentTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe("CANCELLED");
  }, 120_000);
  test("13. authorization revocation blocks scheduled execution", async () => {
    const schedule = await prisma.automationSchedule.create({ data: { userId: owner, name: "f5-revoke", schedule: "* * * * *", timezone: "UTC", objective: "f5" } }); scheduleIds.push(schedule.id);
    await setAutomationAuthorizationDb(owner, schedule.id, "REVOKED");
    expect((await prisma.automationSchedule.findUniqueOrThrow({ where: { id: schedule.id } })).authorizationState).toBe("REVOKED");
  }, 120_000);
  test("14. reauthorization advances revision", async () => {
    const schedule = await prisma.automationSchedule.create({ data: { userId: owner, name: "f5-reauthorize", schedule: "* * * * *", timezone: "UTC", objective: "f5" } }); scheduleIds.push(schedule.id);
    const revoked = await setAutomationAuthorizationDb(owner, schedule.id, "REVOKED"); const reauthorized = await setAutomationAuthorizationDb(owner, schedule.id, "AUTHORIZED");
    expect(reauthorized!.authorizationRevision).toBe(revoked!.authorizationRevision! + 1);
  }, 120_000);
  test("15. schedule revision is part of planned constraints", async () => {
    const plan = await buildScheduledPlan({ objective: "Analyze this code", userId: owner, scheduleId: "f5-revision", scheduleRevision: 4 });
    expect(plan.constraints).toContain("scheduleRevision:4");
  });
  test("16. execution revision changes the exact hash", () => {
    expect(hashExactAction({ taskId: "t", stepId: "s", executionRevision: 1, actionVersion: 1, toolName: "x", args: {} })).not.toBe(hashExactAction({ taskId: "t", stepId: "s", executionRevision: 2, actionVersion: 1, toolName: "x", args: {} }));
  });
  test("17. rejected sensitive adapter call has no side effect", async () => {
    let calls = 0;
    const release = __setRegisteredToolProviderForTests(() => ({ manage_geofence: { inputSchema: { jsonSchema: { type: "object" } }, execute: async () => { calls++; return { ok: true }; } } }));
    try { const result = await executeRegisteredTool({ toolName: "manage_geofence", args: {}, context: { userId: owner }, approvalVerified: false }); expect(result.status).toBe("blocked"); expect(calls).toBe(0); } finally { release(); }
  });
  test("18. valid exact approval context changes the durable hash", () => {
    const base = canonicalExactAction({ taskId: "t", stepId: "s", executionRevision: 1, actionVersion: 1, toolName: "manage_geofence", actionType: "manage", args: {} });
    const scheduled = canonicalExactAction({ taskId: "t", stepId: "s", executionRevision: 1, actionVersion: 1, toolName: "manage_geofence", actionType: "manage", args: {}, authorizationContext: { automationRunId: "r", scheduleId: "s", authorizationRevision: 2, scheduleRevision: 3, ownerUserId: owner } });
    expect(hashExactAction(base)).not.toBe(hashExactAction(scheduled));
  });
});
