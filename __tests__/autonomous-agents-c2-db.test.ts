import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { prisma } from "../lib/db";
import { claimExecution, createDurableTask } from "../features/agents/autonomous/persistence";
import { scheduleNextReadyStep } from "../features/agents/autonomous/scheduler";
import {
  canonicalExactAction,
  createExactActionApproval,
  decideExactActionApproval,
  hashExactAction,
  validateAndConsumeExactApproval,
} from "../features/agents/autonomous/approvals";
import { pauseExecutionSafe, resumeExecutionSafe } from "../features/agents/autonomous/pause-resume";

const enabled = process.env.AUTONOMOUS_AGENTS_QA_DB === "1";
const QA_TEST_TIMEOUT_MS = 300_000;
const owner = `c2-qa-${crypto.randomUUID()}`;
const other = `c2-qa-${crypto.randomUUID()}`;
const limits = { maxSteps: 1, maxDurationMs: 10_000, maxReplans: 0, perStepTimeoutMs: 1_000, perToolTimeoutMs: 500, maxRetries: 0 };
const sensitiveStep = {
  id: "sensitive", order: 0, title: "Sensitive", description: "Managed geofence action",
  dependsOn: [], expectedOutput: "approved action", requiredTools: ["manage_geofence"],
  approvalClass: "sensitive", approvalRequired: true, successCriteria: ["validated"], maxAttempts: 1,
};
const readStep = {
  id: "read", order: 0, title: "Read", description: "Safe read",
  dependsOn: [], expectedOutput: "paused safely", requiredTools: ["analyze_code"],
  approvalClass: "read-only", approvalRequired: false, successCriteria: ["validated"], maxAttempts: 1,
};

async function expectC2Rejection(operation: Promise<unknown>, message?: string) {
  let error: unknown;
  try {
    await operation;
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(Error);
  if (message) expect((error as Error).message).toContain(message);
}

async function setup(step = sensitiveStep) {
  const task = await createDurableTask({
    userId: owner,
    agent: "c2",
    idempotencyKey: crypto.randomUUID(),
    plan: { version: 1, goal: "C2 QA", constraints: [], steps: [step], limits },
  });
  // QA Neon latency can exceed the short worker lease across the approval
  // preflight, decision, and exact-consumption sequence.
  const claim = await claimExecution({ taskId: task.id, ownerUserId: owner, workerId: "worker", leaseMs: 120_000 });
  await scheduleNextReadyStep({
    taskId: task.id,
    ownerUserId: owner,
    workerId: "worker",
    fencingToken: claim!.fencingToken,
    executionRevision: claim!.executionRevision,
  });
  const dbStep = task.steps.find((candidate) => candidate.idempotencyKey === step.id);
  if (!dbStep) throw new Error("C2 fixture step was not persisted");
  return {
    task,
    step: dbStep,
    fence: {
      taskId: task.id,
      stepId: dbStep.id,
      ownerUserId: owner,
      workerId: "worker",
      fencingToken: claim!.fencingToken,
      executionRevision: claim!.executionRevision,
    },
  };
}

describe.serial.skipIf(!enabled)("C2 exact approvals and pause/resume real QA PostgreSQL", () => {
  beforeAll(async () => {
    await prisma.$connect();
    await prisma.user.createMany({
      data: [
        { id: owner, clerkId: `clerk-${owner}` },
        { id: other, clerkId: `clerk-${other}` },
      ],
    });
  }, QA_TEST_TIMEOUT_MS);
  afterAll(async () => {
    try {
      await prisma.user.deleteMany({ where: { id: { in: [owner, other] } } });
    } finally {
      await prisma.$disconnect();
    }
  }, QA_TEST_TIMEOUT_MS);

  test("canonical hash is deterministic and parameter-sensitive", () => {
    const a = canonicalExactAction({
      taskId: "task", stepId: "step", executionRevision: 3, actionVersion: 1,
      toolName: "manage_geofence", actionType: "create", args: { b: 2, a: 1 },
    });
    const b = canonicalExactAction({
      taskId: "task", stepId: "step", executionRevision: 3, actionVersion: 1,
      toolName: "manage_geofence", actionType: "create", args: { a: 1, b: 2 },
    });
    expect(hashExactAction(a)).toBe(hashExactAction(b));
    expect(hashExactAction({ ...a, args: { a: 9, b: 2 } })).not.toBe(hashExactAction(a));
  });

  test("exact approval approval/replay and parameter mismatch", async () => {
    const s = await setup();
    const args = { action: "create", geofenceId: "geo-1", points: [1, 2] };
    const approval = await createExactActionApproval({
      ...s.fence,
      toolName: "manage_geofence",
      actionType: "create",
      target: "geo-1",
      args,
      expiresInMs: 15 * 60_000,
    });
    await decideExactActionApproval({
      taskId: s.task.id,
      approvalId: approval.id,
      actorUserId: owner,
      decision: "approved",
    });
    await validateAndConsumeExactApproval({
      ...s.fence,
      approvalId: approval.id,
      toolName: "manage_geofence",
      actionType: "create",
      target: "geo-1",
      args,
    });
    let replayError: unknown;
    let replayResolved = false;
    try {
      await validateAndConsumeExactApproval({
        ...s.fence,
        approvalId: approval.id,
        toolName: "manage_geofence",
        actionType: "create",
        target: "geo-1",
        args,
      });
      replayResolved = true;
    } catch (error) {
      replayError = error;
    }
    expect(replayResolved).toBe(false);
    expect(replayError).toBeInstanceOf(Error);
    expect((replayError as Error).message).toContain("APPROVAL_ALREADY_USED");
    const consumed = await prisma.agentApproval.findUniqueOrThrow({ where: { id: approval.id } });
    expect(consumed.status).toBe("used");

    const mismatch = await createExactActionApproval({
      ...s.fence,
      toolName: "manage_geofence",
      actionType: "create",
      target: "geo-2",
      args: { ...args, geofenceId: "geo-2" },
      idempotencyKey: `approval-mismatch-${crypto.randomUUID()}`,
    });
    await decideExactActionApproval({
      taskId: s.task.id,
      approvalId: mismatch.id,
      actorUserId: owner,
      decision: "approved",
    });
    await expectC2Rejection(validateAndConsumeExactApproval({
      ...s.fence,
      approvalId: mismatch.id,
      toolName: "manage_geofence",
      actionType: "create",
      target: "geo-1",
      args,
    }), "APPROVAL_ACTION_MISMATCH");
  }, QA_TEST_TIMEOUT_MS);

  test("rejected expired and stale approvals are denied", async () => {
    const s = await setup();
    const rejected = await createExactActionApproval({
      ...s.fence,
      toolName: "manage_geofence",
      actionType: "delete",
      target: "geo-x",
      args: { action: "delete", geofenceId: "geo-x" },
      idempotencyKey: `rejected-${crypto.randomUUID()}`,
    });
    await decideExactActionApproval({
      taskId: s.task.id,
      approvalId: rejected.id,
      actorUserId: owner,
      decision: "rejected",
      rejectionReason: "Not authorized",
    });
    await expectC2Rejection(validateAndConsumeExactApproval({
      ...s.fence,
      approvalId: rejected.id,
      toolName: "manage_geofence",
      actionType: "delete",
      target: "geo-x",
      args: { action: "delete", geofenceId: "geo-x" },
    }), "APPROVAL_NOT_APPROVED");

    const stale = await createExactActionApproval({
      ...s.fence,
      toolName: "manage_geofence",
      actionType: "create",
      args: { action: "create" },
      idempotencyKey: `stale-${crypto.randomUUID()}`,
    });
    await decideExactActionApproval({
      taskId: s.task.id,
      approvalId: stale.id,
      actorUserId: owner,
      decision: "approved",
    });
    await expectC2Rejection(validateAndConsumeExactApproval({
      ...s.fence,
      executionRevision: s.fence.executionRevision + 1,
      approvalId: stale.id,
      toolName: "manage_geofence",
      actionType: "create",
      args: { action: "create" },
    }));
  }, QA_TEST_TIMEOUT_MS);

  test("concurrent approval decisions produce one outcome", async () => {
    const s = await setup();
    const approval = await createExactActionApproval({
      ...s.fence,
      toolName: "manage_geofence",
      actionType: "create",
      args: { action: "create" },
      idempotencyKey: `decision-${crypto.randomUUID()}`,
    });
    const decisions = await Promise.allSettled([
      decideExactActionApproval({ taskId: s.task.id, approvalId: approval.id, actorUserId: owner, decision: "approved" }),
      decideExactActionApproval({ taskId: s.task.id, approvalId: approval.id, actorUserId: owner, decision: "rejected", rejectionReason: "conflict" }),
    ]);
    expect(decisions.filter((result) => result.status === "fulfilled").length).toBe(2);
    const final = await prisma.agentApproval.findUniqueOrThrow({ where: { id: approval.id } });
    expect(["approved", "rejected"]).toContain(final.status);
  }, QA_TEST_TIMEOUT_MS);

  test("pause persists checkpoint and concurrent resume yields one winner", async () => {
    const s = await setup(readStep);
    const checkpoint = await pauseExecutionSafe({ ...s.fence, stepId: s.step.id });
    const paused = await prisma.agentTask.findUniqueOrThrow({ where: { id: s.task.id } });
    expect(paused.status).toBe("PAUSED");
    expect(paused.checkpointJson).not.toBeNull();

    const resumes = await Promise.allSettled([
      resumeExecutionSafe({
        taskId: s.task.id,
        ownerUserId: owner,
        workerId: "resume-a",
        fencingToken: s.fence.fencingToken,
        executionRevision: checkpoint.executionRevision,
        checkpoint,
      }),
      resumeExecutionSafe({
        taskId: s.task.id,
        ownerUserId: owner,
        workerId: "resume-b",
        fencingToken: s.fence.fencingToken,
        executionRevision: checkpoint.executionRevision,
        checkpoint,
      }),
    ]);
    expect(resumes.filter((result) => result.status === "fulfilled").length).toBe(1);
  }, QA_TEST_TIMEOUT_MS);

  test("invalid checkpoint and stale worker recovery are rejected", async () => {
    const s = await setup(readStep);
    const checkpoint = await pauseExecutionSafe({ ...s.fence, stepId: s.step.id });
    await expectC2Rejection(resumeExecutionSafe({
      taskId: s.task.id,
      ownerUserId: owner,
      workerId: "resume",
      fencingToken: s.fence.fencingToken,
      executionRevision: checkpoint.executionRevision,
      checkpoint: { ...checkpoint, taskState: "RUNNING" },
    }), "INVALID_CHECKPOINT");
    await expectC2Rejection(resumeExecutionSafe({
      taskId: s.task.id,
      ownerUserId: owner,
      workerId: "resume",
      fencingToken: s.fence.fencingToken,
      executionRevision: checkpoint.executionRevision + 1,
      checkpoint,
    }));
  }, QA_TEST_TIMEOUT_MS);

  test("cross-owner approval authorization is denied", async () => {
    const s = await setup();
    await expectC2Rejection(createExactActionApproval({
      ...s.fence,
      ownerUserId: other,
      approverUserId: other,
      toolName: "manage_geofence",
      actionType: "create",
      args: { action: "create" },
    }));
  }, 300_000);
});
