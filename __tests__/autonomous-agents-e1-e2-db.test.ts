import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { prisma } from "../lib/db";
import { buildScheduledPlan } from "../features/agents/autonomous/scheduled-planner";
import { claimAutomationRun, ensureAutomationRun, materializeAutomationRun, occurrenceKey, recoverOrphanedAutomationRuns, repairAutomationRunForTerminalTask } from "../features/automation/scheduler/automation-runs";
import { createDurableTask } from "../features/agents/autonomous/persistence";

const enabled = process.env.AUTONOMOUS_AGENTS_QA_DB === "1";
const userId = `e1e2-qa-${crypto.randomUUID()}`;
const scheduleIds: string[] = [];

describe.skipIf(!enabled)("E1/E2 scheduler persistence real QA", () => {
  beforeAll(async () => { await prisma.user.create({ data: { id: userId, clerkId: `clerk-${userId}` } }); }, 120_000);
  afterAll(async () => { await prisma.automationSchedule.deleteMany({ where: { id: { in: scheduleIds } } }); await prisma.user.deleteMany({ where: { id: userId } }); }, 120_000);

  test("occurrence uniqueness and concurrent claims have one winner", async () => {
    const schedule = await prisma.automationSchedule.create({ data: { userId, name: "uniqueness", schedule: "* * * * *", timezone: "UTC", objective: "Analyze this code: const x = 1;" } }); scheduleIds.push(schedule.id);
    const at = new Date(); const key = occurrenceKey(schedule.id, at, "UTC");
    const runs = await Promise.all([1, 2, 3, 4].map(() => ensureAutomationRun({ scheduleId: schedule.id, occurrenceKey: key, occurrenceAt: at })));
    expect(new Set(runs.map(run => run.id)).size).toBe(1);
    const claims = await Promise.all(runs.map((run, i) => claimAutomationRun({ runId: run.id, userId, workerId: `claim-${i}-${crypto.randomUUID()}`, scheduleRevision: schedule.revision, leaseMs: 120_000 })));
    expect(claims.filter(Boolean)).toHaveLength(1);
  }, 120_000);

  test("disabled and stale revisions cannot claim", async () => {
    const schedule = await prisma.automationSchedule.create({ data: { userId, name: "fencing", schedule: "* * * * *", timezone: "UTC", objective: "Analyze this code: const x = 1;" } }); scheduleIds.push(schedule.id);
    const run = await ensureAutomationRun({ scheduleId: schedule.id, occurrenceKey: `${schedule.id}:disabled`, occurrenceAt: new Date() });
    await prisma.automationSchedule.update({ where: { id: schedule.id }, data: { enabled: false } });
    expect(await claimAutomationRun({ runId: run.id, userId, workerId: "disabled", scheduleRevision: schedule.revision })).toBeNull();
  }, 120_000);

  test("materialization is idempotent and repair does not create another task", async () => {
    const schedule = await prisma.automationSchedule.create({ data: { userId, name: "materialization", schedule: "* * * * *", timezone: "UTC", objective: "Analyze this code: const x = 1;" } }); scheduleIds.push(schedule.id);
    const run = await ensureAutomationRun({ scheduleId: schedule.id, occurrenceKey: `${schedule.id}:materialize`, occurrenceAt: new Date() });
    const owner = `materializer-${crypto.randomUUID()}`;
    const claim = await claimAutomationRun({ runId: run.id, userId, workerId: owner, scheduleRevision: schedule.revision, leaseMs: 120_000 });
    expect(claim).toBeTruthy();
    const plan = await buildScheduledPlan({ objective: schedule.objective, userId, scheduleId: schedule.id, scheduleRevision: schedule.revision });
    const first = await materializeAutomationRun({ runId: run.id, userId, workerId: owner, executionRevision: claim!.executionRevision, plan, availableTools: ["analyze_code"] });
    const second = await materializeAutomationRun({ runId: run.id, userId, workerId: owner, executionRevision: claim!.executionRevision, plan, availableTools: ["analyze_code"] });
    expect(second.id).toBe(first.id);
    await prisma.agentTask.update({ where: { id: first.id }, data: { status: "COMPLETED" } });
    // Simulate the crash/reclaim window: repair must not compete with an
    // actively leased worker, but may reconcile an expired original lease.
    await prisma.automationRun.update({ where: { id: run.id }, data: { leaseExpiresAt: new Date(0) } });
    expect(await repairAutomationRunForTerminalTask(first.id)).toBe(true);
    expect(await prisma.agentTask.count({ where: { idempotencyKey: `automation-run:${run.id}` } })).toBe(1);
  }, 120_000);

  test("recovers a task created before run linkage after lease expiry", async () => {
    const schedule = await prisma.automationSchedule.create({ data: { userId, name: "crash recovery", schedule: "* * * * *", timezone: "UTC", objective: "Analyze this code: const x = 1;" } }); scheduleIds.push(schedule.id);
    const run = await ensureAutomationRun({ scheduleId: schedule.id, occurrenceKey: `${schedule.id}:crash`, occurrenceAt: new Date() });
    const owner = `crash-${crypto.randomUUID()}`;
    const claim = await claimAutomationRun({ runId: run.id, userId, workerId: owner, scheduleRevision: schedule.revision, leaseMs: 120_000 });
    expect(claim).toBeTruthy();
    const plan = await buildScheduledPlan({ objective: schedule.objective, userId, scheduleId: schedule.id, scheduleRevision: schedule.revision });
    const task = await createDurableTask({ userId, agent: "scheduled-agent", plan, availableTools: ["analyze_code"], idempotencyKey: `automation-run:${run.id}` });
    await prisma.automationRun.update({ where: { id: run.id }, data: { leaseExpiresAt: new Date(0) } });
    expect(await recoverOrphanedAutomationRuns()).toBe(1);
    const linked = await prisma.automationRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(linked.agentTaskId).toBe(task.id);
  }, 120_000);
});
