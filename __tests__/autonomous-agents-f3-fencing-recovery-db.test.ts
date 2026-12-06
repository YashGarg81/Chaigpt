import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { prisma } from "../lib/db";
import { setAutomationAuthorizationDb } from "../features/automation/scheduler/automation-manager";
import { claimAutomationRun, completeAutomationRun, ensureAutomationRun, materializeAutomationRun, recoverOrphanedAutomationRuns, reconcileAutomationRunForTask } from "../features/automation/scheduler/automation-runs";
import { createDurableTask } from "../features/agents/autonomous/persistence";

const enabled = process.env.AUTONOMOUS_AGENTS_QA_DB === "1";
const userId = `f3-qa-${crypto.randomUUID()}`;
const scheduleIds: string[] = [];
const taskIds: string[] = [];
const plan = (id: string) => ({ version: 1 as const, goal: "F3", constraints: [], limits: { maxSteps: 1, maxDurationMs: 10_000, maxReplans: 0, perStepTimeoutMs: 10_000, perToolTimeoutMs: 10_000, maxRetries: 0 }, steps: [{ id, order: 0, title: "read", description: "read", dependsOn: [], expectedOutput: "result", requiredTools: ["analyze_code"], toolName: "analyze_code", input: { value: "f3" }, safety: "idempotent" as const, approvalClass: "read-only" as const, approvalRequired: false, successCriteria: ["result"], maxAttempts: 1, timeoutMs: 10_000 }] });

describe.skipIf(!enabled)("F3 fencing, leases and recovery", () => {
  beforeAll(async () => { await prisma.user.create({ data: { id: userId, clerkId: `clerk-${userId}` } }); }, 120_000);
  afterAll(async () => {
    if (taskIds.length) await prisma.agentApproval.deleteMany({ where: { taskId: { in: taskIds } } });
    if (taskIds.length) await prisma.agentTask.deleteMany({ where: { id: { in: taskIds }, userId } });
    if (scheduleIds.length) await prisma.automationRun.deleteMany({ where: { scheduleId: { in: scheduleIds } } });
    if (scheduleIds.length) await prisma.automationSchedule.deleteMany({ where: { id: { in: scheduleIds }, userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  }, 120_000);

  test("concurrent claims have one durable winner", async () => {
    const schedule = await prisma.automationSchedule.create({ data: { userId, name: "f3-claim", schedule: "* * * * *", timezone: "UTC", objective: "f3" } }); scheduleIds.push(schedule.id);
    const run = await ensureAutomationRun({ scheduleId: schedule.id, occurrenceKey: `${schedule.id}:claim`, occurrenceAt: new Date() });
    const claims = await Promise.all(Array.from({ length: 5 }, (_, i) => claimAutomationRun({ runId: run.id, userId, workerId: `f3-worker-${i}`, scheduleRevision: schedule.revision, authorizationRevision: schedule.authorizationRevision, leaseMs: 120_000 })));
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect((await prisma.automationRun.findUniqueOrThrow({ where: { id: run.id } })).executionRevision).toBe(1);
  }, 120_000);

  test("authorization revision fences a pre-revocation run", async () => {
    const schedule = await prisma.automationSchedule.create({ data: { userId, name: "f3-auth", schedule: "* * * * *", timezone: "UTC", objective: "f3" } }); scheduleIds.push(schedule.id);
    const run = await ensureAutomationRun({ scheduleId: schedule.id, occurrenceKey: `${schedule.id}:auth`, occurrenceAt: new Date() });
    await setAutomationAuthorizationDb(userId, schedule.id, "REVOKED");
    expect(await claimAutomationRun({ runId: run.id, userId, workerId: "f3-stale-auth", scheduleRevision: schedule.revision, authorizationRevision: schedule.authorizationRevision })).toBeNull();
  }, 120_000);

  test("expired lease is reclaimed with a higher execution revision", async () => {
    const schedule = await prisma.automationSchedule.create({ data: { userId, name: "f3-lease", schedule: "* * * * *", timezone: "UTC", objective: "f3" } }); scheduleIds.push(schedule.id);
    const run = await ensureAutomationRun({ scheduleId: schedule.id, occurrenceKey: `${schedule.id}:lease`, occurrenceAt: new Date() });
    const first = await claimAutomationRun({ runId: run.id, userId, workerId: "f3-old", scheduleRevision: schedule.revision, authorizationRevision: schedule.authorizationRevision, leaseMs: 5_000 });
    await prisma.automationRun.update({ where: { id: run.id }, data: { leaseExpiresAt: new Date(0) } });
    const second = await claimAutomationRun({ runId: run.id, userId, workerId: "f3-new", scheduleRevision: schedule.revision, authorizationRevision: schedule.authorizationRevision, leaseMs: 120_000 });
    expect(second?.executionRevision).toBeGreaterThan(first!.executionRevision);
    expect(await completeAutomationRun({ runId: run.id, workerId: "f3-old", executionRevision: first!.executionRevision, status: "COMPLETED" })).toEqual({ count: 0 });
  }, 120_000);

  test("orphan recovery links one canonical task", async () => {
    const schedule = await prisma.automationSchedule.create({ data: { userId, name: "f3-orphan", schedule: "* * * * *", timezone: "UTC", objective: "f3" } }); scheduleIds.push(schedule.id);
    const run = await ensureAutomationRun({ scheduleId: schedule.id, occurrenceKey: `${schedule.id}:orphan`, occurrenceAt: new Date() });
    const claim = await claimAutomationRun({ runId: run.id, userId, workerId: "f3-orphan-worker", scheduleRevision: schedule.revision, authorizationRevision: schedule.authorizationRevision, leaseMs: 5_000 });
    const task = await createDurableTask({ userId, agent: "scheduled-agent", plan: plan("orphan"), availableTools: ["analyze_code"], idempotencyKey: `automation-run:${run.id}` }); taskIds.push(task.id);
    await prisma.automationRun.update({ where: { id: run.id }, data: { leaseExpiresAt: new Date(0) } });
    expect(await recoverOrphanedAutomationRuns()).toBe(1);
    expect((await prisma.automationRun.findUniqueOrThrow({ where: { id: run.id } })).agentTaskId).toBe(task.id);
    expect(claim).toBeTruthy();
  }, 120_000);

  test("terminal reconciliation cannot overwrite a reclaimed newer run", async () => {
    const schedule = await prisma.automationSchedule.create({ data: { userId, name: "f3-reconcile", schedule: "* * * * *", timezone: "UTC", objective: "f3" } }); scheduleIds.push(schedule.id);
    const run = await ensureAutomationRun({ scheduleId: schedule.id, occurrenceKey: `${schedule.id}:reconcile`, occurrenceAt: new Date() });
    const old = await claimAutomationRun({ runId: run.id, userId, workerId: "f3-reconcile-old", scheduleRevision: schedule.revision, authorizationRevision: schedule.authorizationRevision, leaseMs: 120_000 });
    const task = await materializeAutomationRun({ runId: run.id, userId, workerId: "f3-reconcile-old", executionRevision: old!.executionRevision, plan: plan("reconcile"), availableTools: ["analyze_code"] }); taskIds.push(task.id);
    await prisma.automationRun.update({ where: { id: run.id }, data: { leaseExpiresAt: new Date(0) } });
    await claimAutomationRun({ runId: run.id, userId, workerId: "f3-reconcile-new", scheduleRevision: schedule.revision, authorizationRevision: schedule.authorizationRevision, leaseMs: 120_000 });
    expect(await reconcileAutomationRunForTask({ taskId: task.id, status: "COMPLETED" })).toBe(false);
    expect((await prisma.automationRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("RUNNING");
  }, 120_000);
});
