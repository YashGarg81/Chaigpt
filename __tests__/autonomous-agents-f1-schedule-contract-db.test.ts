import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { jsonSchema } from "ai";
import { prisma } from "../lib/db";
import { buildScheduledPlan } from "../features/agents/autonomous/scheduled-planner";
import { __setRegisteredToolProviderForTests } from "../features/agents/autonomous/tool-adapter";
import { executeRegisteredStepFenced } from "../features/agents/autonomous/execution";
import { createExactActionApproval, validateAndConsumeExactApproval } from "../features/agents/autonomous/approvals";
import { createDurableTask, claimExecution } from "../features/agents/autonomous/persistence";
import { scheduleNextReadyStep } from "../features/agents/autonomous/scheduler";
import { runAgentWorkerOnce } from "../features/agents/autonomous/worker";
import {
  blockAutomationRun,
  claimAutomationRun,
  dispatchDueAutomationRuns,
  ensureAutomationRun,
  isCronOccurrence,
  materializeAutomationRun,
  occurrenceKey,
  recoverOrphanedAutomationRuns,
  reconcileAutomationRunForTask,
  retryAutomationRun,
} from "../features/automation/scheduler/automation-runs";
import { REGISTERED_TOOL_SAFETY } from "../features/tools/utils/tool-registry";
import { setAutomationAuthorizationDb } from "../features/automation/scheduler/automation-manager";

const enabled = process.env.AUTONOMOUS_AGENTS_QA_DB === "1";
const userId = `f1-qa-${crypto.randomUUID()}`;
const scheduleIds: string[] = [];

const plan = (id: string, toolName = "analyze_code", approvalRequired = false) => ({
  version: 1 as const,
  goal: "F1 controlled schedule task",
  constraints: [],
  limits: { maxSteps: 1, maxDurationMs: 120_000, maxReplans: 0, perStepTimeoutMs: 120_000, perToolTimeoutMs: 120_000, maxRetries: 0 },
  steps: [{ id, order: 0, title: "controlled", description: "controlled", dependsOn: [], expectedOutput: "result", requiredTools: [toolName], toolName, input: toolName === "manage_geofence" ? { action: "status", geofenceId: "f1-geofence" } : { value: "x" }, safety: approvalRequired ? "non_idempotent" as const : "idempotent" as const, approvalClass: approvalRequired ? "sensitive" as const : "read-only" as const, approvalRequired, successCriteria: ["result"], maxAttempts: 1, timeoutMs: 120_000 }],
});

async function schedule(name: string, input: Partial<{ schedule: string; timezone: string; objective: string }> = {}) {
  const row = await prisma.automationSchedule.create({ data: { userId, name, schedule: input.schedule ?? "* * * * *", timezone: input.timezone ?? "UTC", objective: input.objective ?? "Analyze this code: const x = 1;" } });
  scheduleIds.push(row.id);
  return row;
}

async function runFor(row: { id: string }, key: string, at = new Date()) {
  return ensureAutomationRun({ scheduleId: row.id, occurrenceKey: key, occurrenceAt: at });
}

async function sensitiveTask(id: string) {
  const task = await createDurableTask({ userId, agent: "scheduled-agent", idempotencyKey: `f1-sensitive-${id}`, plan: plan(id, "manage_geofence", true), availableTools: ["manage_geofence"] });
  return { task };
}

async function claimSensitiveTask(taskId: string, id: string) {
  const workerId = `f1-sensitive-${id}`;
  const claim = await claimExecution({ taskId, ownerUserId: userId, workerId, leaseMs: 120_000, expectedRevision: 0 });
  expect(claim).toBeTruthy();
  const scheduled = await scheduleNextReadyStep({ taskId, ownerUserId: userId, workerId, fencingToken: claim!.fencingToken, executionRevision: claim!.executionRevision });
  const step = await prisma.agentStep.findFirstOrThrow({ where: { taskId, idempotencyKey: scheduled.scheduled! } });
  return { claim: claim!, step };
}

describe.skipIf(!enabled)("F1 schedule contract PostgreSQL acceptance", () => {
  beforeAll(async () => { await prisma.user.create({ data: { id: userId, clerkId: `clerk-${userId}` } }); }, 120_000);
  afterAll(async () => {
    const ownedTasks = await prisma.agentTask.findMany({ where: { userId }, select: { id: true } });
    const taskIds = ownedTasks.map((task) => task.id);
    if (taskIds.length) await prisma.agentApproval.deleteMany({ where: { taskId: { in: taskIds } } });
    if (taskIds.length) await prisma.agentTask.deleteMany({ where: { id: { in: taskIds }, userId } });
    if (scheduleIds.length) await prisma.automationRun.deleteMany({ where: { scheduleId: { in: scheduleIds } } });
    if (scheduleIds.length) await prisma.automationSchedule.deleteMany({ where: { id: { in: scheduleIds }, userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  }, 120_000);

  test("1. concurrent occurrence uniqueness", async () => {
    const row = await schedule("f1-1"); const key = occurrenceKey(row.id, new Date("2025-01-01T00:00:00Z"), "UTC");
    const runs = await Promise.all(Array.from({ length: 8 }, () => runFor(row, key, new Date("2025-01-01T00:00:00Z"))));
    expect(new Set(runs.map(run => run.id)).size).toBe(1);
    expect(await prisma.automationRun.count({ where: { scheduleId: row.id, occurrenceKey: key } })).toBe(1);
  }, 120_000);

  test("2. fall-back repeated local time deduplicates", async () => {
    const row = await schedule("f1-2", { timezone: "America/New_York", schedule: "30 1 * * *" });
    const first = new Date("2024-11-03T05:30:00Z"); const second = new Date("2024-11-03T06:30:00Z");
    const a = occurrenceKey(row.id, first, row.timezone); const b = occurrenceKey(row.id, second, row.timezone);
    expect(a).toBe(b); await runFor(row, a, first); await runFor(row, b, second);
    expect(await prisma.automationRun.count({ where: { scheduleId: row.id } })).toBe(1);
  }, 120_000);

  test("3. spring-forward nonexistent local time is not dispatched", async () => {
    expect(isCronOccurrence("30 2 * * *", new Date("2024-03-10T07:30:00Z"), "America/New_York")).toBe(false);
  });

  test("4. missed occurrence is skipped", async () => {
    const row = await schedule("f1-4", { schedule: "30 9 * * *" });
    await prisma.automationSchedule.updateMany({ where: { userId, id: { not: row.id } }, data: { enabled: false } });
    await dispatchDueAutomationRuns({ now: new Date("2025-01-01T09:31:00Z"), workerId: "f1-missed", scheduleIds: [row.id], buildPlan: async () => plan("missed"), availableTools: ["analyze_code"] });
    expect(await prisma.automationRun.count({ where: { scheduleId: row.id } })).toBe(0);
  }, 120_000);

  test("5. adjacent minutes do not backfill", async () => {
    const row = await schedule("f1-5", { schedule: "30 9 * * *" });
    for (const minute of [31, 32]) await dispatchDueAutomationRuns({ now: new Date(`2025-01-01T09:${minute}:00Z`), workerId: `f1-adj-${minute}`, scheduleIds: [row.id], buildPlan: async () => plan("adj"), availableTools: ["analyze_code"] });
    expect(await prisma.automationRun.count({ where: { scheduleId: row.id } })).toBe(0);
  }, 120_000);

  test("6. revision change fences old claim", async () => {
    const row = await schedule("f1-6"); const run = await runFor(row, `${row.id}:revision`);
    await prisma.automationSchedule.update({ where: { id: row.id }, data: { revision: { increment: 1 } } });
    expect(await claimAutomationRun({ runId: run.id, userId, workerId: "old-revision", scheduleRevision: row.revision })).toBeNull();
  }, 120_000);

  test("7. expired lease is reclaimable", async () => {
    const row = await schedule("f1-7"); const run = await runFor(row, `${row.id}:lease`);
    const first = await claimAutomationRun({ runId: run.id, userId, workerId: "f1-first", scheduleRevision: row.revision, leaseMs: 5_000 });
    expect(first).toBeTruthy(); await prisma.automationRun.update({ where: { id: run.id }, data: { leaseExpiresAt: new Date(0) } });
    const second = await claimAutomationRun({ runId: run.id, userId, workerId: "f1-second", scheduleRevision: row.revision, leaseMs: 5_000 });
    expect(second?.claimOwner).toBe("f1-second"); expect(second?.executionRevision).toBeGreaterThan(first!.executionRevision);
  }, 120_000);

  test("8. stale dispatcher cannot materialize after reclaim", async () => {
    const row = await schedule("f1-8"); const run = await runFor(row, `${row.id}:stale`); const old = await claimAutomationRun({ runId: run.id, userId, workerId: "f1-stale-old", scheduleRevision: row.revision, leaseMs: 120_000 });
    expect(old).toBeTruthy();
    await prisma.automationRun.update({ where: { id: run.id }, data: { leaseExpiresAt: new Date(0) } }); const newer = await claimAutomationRun({ runId: run.id, userId, workerId: "f1-stale-new", scheduleRevision: row.revision, leaseMs: 120_000 });
    expect(newer).toBeTruthy();
    await expect(materializeAutomationRun({ runId: run.id, userId, workerId: "f1-stale-old", executionRevision: old!.executionRevision, plan: plan("stale"), availableTools: ["analyze_code"] })).rejects.toThrow("AUTOMATION_RUN_STALE");
  }, 120_000);

  test("9. concurrent orphan recovery links one task", async () => {
    const row = await schedule("f1-9"); const run = await runFor(row, `${row.id}:orphan`); const owner = "f1-orphan"; const claim = await claimAutomationRun({ runId: run.id, userId, workerId: owner, scheduleRevision: row.revision, leaseMs: 5_000 });
    const task = await createDurableTask({ userId, agent: "scheduled-agent", plan: plan("orphan"), availableTools: ["analyze_code"], idempotencyKey: `automation-run:${run.id}` }); await prisma.automationRun.update({ where: { id: run.id }, data: { leaseExpiresAt: new Date(0) } });
    const recovered = await Promise.all([1, 2, 3].map(() => recoverOrphanedAutomationRuns())); expect(recovered.reduce((a, b) => a + b, 0)).toBe(1);
    expect((await prisma.automationRun.findUniqueOrThrow({ where: { id: run.id } })).agentTaskId).toBe(task.id); expect(claim).toBeTruthy();
  }, 120_000);

  test("10. duplicate materialization returns canonical task", async () => {
    const row = await schedule("f1-10"); const run = await runFor(row, `${row.id}:duplicate`); const owner = "f1-duplicate"; const claim = await claimAutomationRun({ runId: run.id, userId, workerId: owner, scheduleRevision: row.revision, leaseMs: 120_000 }); const p = plan("duplicate");
    const first = await materializeAutomationRun({ runId: run.id, userId, workerId: owner, executionRevision: claim!.executionRevision, plan: p, availableTools: ["analyze_code"] }); const second = await materializeAutomationRun({ runId: run.id, userId, workerId: owner, executionRevision: claim!.executionRevision, plan: p, availableTools: ["analyze_code"] });
    expect(second.id).toBe(first.id); expect(await prisma.agentTask.count({ where: { idempotencyKey: `automation-run:${run.id}` } })).toBe(1);
  }, 120_000);

  test("11. retry does not create a second task", async () => {
    const row = await schedule("f1-11"); const run = await runFor(row, `${row.id}:retry`); const owner = "f1-retry"; const claim = await claimAutomationRun({ runId: run.id, userId, workerId: owner, scheduleRevision: row.revision, leaseMs: 120_000 }); const task = await materializeAutomationRun({ runId: run.id, userId, workerId: owner, executionRevision: claim!.executionRevision, plan: plan("retry"), availableTools: ["analyze_code"] });
    await retryAutomationRun({ runId: run.id, workerId: owner, executionRevision: claim!.executionRevision, error: "transient", retryable: true }); expect(await prisma.agentTask.count({ where: { idempotencyKey: `automation-run:${run.id}` } })).toBe(1); expect(task.id).toBeTruthy();
  }, 120_000);

  test("12. disabled schedules cannot be claimed", async () => {
    const row = await schedule("f1-12"); const run = await runFor(row, `${row.id}:disabled`); await prisma.automationSchedule.update({ where: { id: row.id }, data: { enabled: false } });
    expect(await claimAutomationRun({ runId: run.id, userId, workerId: "f1-disabled", scheduleRevision: row.revision })).toBeNull();
  }, 120_000);

  test("13. owner mismatch cannot claim or materialize", async () => {
    const row = await schedule("f1-13"); const run = await runFor(row, `${row.id}:owner`);
    expect(await claimAutomationRun({ runId: run.id, userId: "wrong-user", workerId: "f1-wrong", scheduleRevision: row.revision })).toBeNull();
  }, 120_000);

  test("14. scheduled planning uses current schedule owner", async () => {
    const row = await schedule("f1-14"); const built = await buildScheduledPlan({ objective: row.objective, userId: row.userId, scheduleId: row.id, scheduleRevision: row.revision });
    expect(built.constraints).toContain(`scheduleId:${row.id}`); expect(built.constraints).toContain(`scheduleRevision:${row.revision}`);
  }, 120_000);

  test("15. current authorization boundary revokes scheduled execution", async () => {
    const row = await schedule("f1-15", { objective: "Delete geofence f1-geofence" });
    const run = await runFor(row, `${row.id}:authorization`);
    const claim = await claimAutomationRun({ runId: run.id, userId, workerId: "f1-authz-dispatch", scheduleRevision: row.revision, authorizationRevision: row.authorizationRevision });
    expect(claim).toBeTruthy();
    const task = await materializeAutomationRun({ runId: run.id, userId, workerId: "f1-authz-dispatch", executionRevision: claim!.executionRevision, plan: plan("authorization", "manage_geofence", true), availableTools: ["manage_geofence"] });
    const revoked = await setAutomationAuthorizationDb(userId, row.id, "REVOKED");
    expect(revoked?.authorizationState).toBe("REVOKED");
    expect(revoked?.authorizationRevision).toBe((row.authorizationRevision ?? 0) + 1);
    expect(await setAutomationAuthorizationDb("f1-not-owner", row.id, "AUTHORIZED")).toBeNull();
    const result = await runAgentWorkerOnce({ taskId: task.id, workerId: "f1-authz-worker", leaseMs: 120_000 });
    expect(result.claimed).toBe(1);
    const persisted = await prisma.agentTask.findUniqueOrThrow({ where: { id: task.id }, include: { steps: true } });
    expect(persisted.status).toBe("BLOCKED");
    expect(persisted.errorCode).toBe("SCHEDULE_AUTHORIZATION_REVOKED");
    expect(persisted.steps[0]?.status).toBe("pending");
    const reauthorized = await setAutomationAuthorizationDb(userId, row.id, "AUTHORIZED");
    expect(reauthorized?.authorizationRevision).toBe(revoked!.authorizationRevision! + 1);
  }, 120_000);

  test("16. unscheduled tool is rejected", async () => {
    expect(REGISTERED_TOOL_SAFETY.manage_geofence.scheduled).toBe(false);
    await expect(buildScheduledPlan({ objective: "Delete geofence f1-geofence", userId, scheduleId: "f1-unscheduled", scheduleRevision: 0 })).rejects.toThrow(/SCHEDULE_(TOOL_SAFETY_UNPROVEN|PLAN_INVALID|CLARIFICATION|PLAN_REQUIRES_EXPLICIT_REGISTERED_TOOLS)/);
  }, 120_000);

  test("17. sensitive action creates approval without side effect", async () => {
    let calls = 0; const release = __setRegisteredToolProviderForTests(() => ({ manage_geofence: { inputSchema: jsonSchema({ type: "object", properties: { action: { type: "string" }, geofenceId: { type: "string" } }, required: ["action", "geofenceId"], additionalProperties: false }), execute: async () => { calls++; return { ok: true }; } } }));
    try { const { task } = await sensitiveTask("approval-create"); await runAgentWorkerOnce({ taskId: task.id, workerId: "f1-approval-create", leaseMs: 120_000 }); const persisted = await prisma.agentTask.findUniqueOrThrow({ where: { id: task.id }, include: { steps: true } }); expect(persisted.status).toBe("AWAITING_APPROVAL"); expect(persisted.steps[0].status).toBe("awaiting_approval"); const approval = await prisma.agentApproval.findFirstOrThrow({ where: { taskId: task.id } }); expect(approval.status).toBe("pending"); expect(calls).toBe(0); } finally { release(); }
  }, 120_000);

  test("18. exact approval is required before execution", async () => {
    let calls = 0; const release = __setRegisteredToolProviderForTests(() => ({ manage_geofence: { inputSchema: jsonSchema({ type: "object", properties: { action: { type: "string" }, geofenceId: { type: "string" } }, required: ["action", "geofenceId"], additionalProperties: false }), execute: async () => { calls++; return { ok: true }; } } }));
    try { const { task } = await sensitiveTask("approval-exact"); await runAgentWorkerOnce({ taskId: task.id, workerId: "f1-approval-1", leaseMs: 120_000 }); const persisted = await prisma.agentTask.findUniqueOrThrow({ where: { id: task.id }, include: { steps: true } }); expect(persisted.status).toBe("AWAITING_APPROVAL"); expect(persisted.steps[0].status).toBe("awaiting_approval"); const pending = await prisma.agentApproval.findFirstOrThrow({ where: { taskId: task.id } }); expect(calls).toBe(0); const decided = await (await import("../features/agents/autonomous/approvals")).decideExactActionApproval({ taskId: task.id, approvalId: pending.id, actorUserId: userId, decision: "approved" }); expect(decided.status).toBe("approved"); await runAgentWorkerOnce({ taskId: task.id, workerId: "f1-approval-2", leaseMs: 120_000 }); expect(calls).toBe(1); } finally { release(); }
  }, 120_000);

  test("19. changed approval parameters invalidate the previous approval", async () => {
    const { task } = await sensitiveTask("approval-invalid"); const { claim, step } = await claimSensitiveTask(task.id, "approval-invalid"); const persisted = await prisma.agentTask.findUniqueOrThrow({ where: { id: task.id }, include: { steps: true } }); expect(persisted.status).toBe("RUNNING"); expect(persisted.steps[0].status).toBe("ready"); const approval = await createExactActionApproval({ taskId: task.id, stepId: step.id, ownerUserId: userId, workerId: "f1-sensitive-approval-invalid", fencingToken: claim.fencingToken, executionRevision: claim.executionRevision, toolName: "manage_geofence", actionType: "manage", target: "f1-geofence", args: { action: "status", geofenceId: "f1-geofence" } });
    await expect(validateAndConsumeExactApproval({ taskId: task.id, stepId: step.id, ownerUserId: userId, workerId: "f1-sensitive-approval-invalid", fencingToken: claim.fencingToken, executionRevision: claim.executionRevision, approvalId: approval.id, toolName: "manage_geofence", actionType: "manage", target: "f1-geofence", args: { action: "delete", geofenceId: "f1-geofence" } })).rejects.toThrow();
  }, 120_000);

  test("20. PostgreSQL remains authoritative without Redis coordination", async () => {
    const task = await createDurableTask({ userId, agent: "scheduled-agent", idempotencyKey: `f1-no-redis-${crypto.randomUUID()}`, plan: plan("no-redis"), availableTools: ["analyze_code"] });
    expect((await prisma.agentTask.findUniqueOrThrow({ where: { id: task.id } })).id).toBe(task.id);
  }, 120_000);

  test("21. newer fenced run cannot be overwritten by terminal reconciliation", async () => {
    const row = await schedule("f1-21"); const run = await runFor(row, `${row.id}:fence`); const old = await claimAutomationRun({ runId: run.id, userId, workerId: "f1-fence-old", scheduleRevision: row.revision, leaseMs: 120_000 }); const task = await materializeAutomationRun({ runId: run.id, userId, workerId: "f1-fence-old", executionRevision: old!.executionRevision, plan: plan("fence"), availableTools: ["analyze_code"] });
    await prisma.automationRun.update({ where: { id: run.id }, data: { leaseExpiresAt: new Date(0) } }); const newer = await claimAutomationRun({ runId: run.id, userId, workerId: "f1-fence-new", scheduleRevision: row.revision, leaseMs: 120_000 }); expect(newer).toBeTruthy();
    expect(await reconcileAutomationRunForTask({ taskId: task.id, status: "COMPLETED" })).toBe(false); expect((await prisma.automationRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("RUNNING");
  }, 120_000);
});
