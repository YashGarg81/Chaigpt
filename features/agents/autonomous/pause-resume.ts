import crypto from "node:crypto";
import { prisma } from "@/lib/db";
import { validateCheckpoint } from "./checkpoint";
import { appendEventTx } from "./events";
import { abortExecutionWorker } from "./execution";

export interface PauseResumeFence {
  taskId: string;
  ownerUserId: string;
  workerId: string;
  fencingToken: string;
  executionRevision: number;
}

export async function pauseExecutionSafe(input: PauseResumeFence & { stepId?: string }) {
  const checkpoint = await prisma.$transaction(async (tx) => {
    const task = await tx.agentTask.findFirst({
      where: {
        id: input.taskId,
        userId: input.ownerUserId,
        leaseToken: input.fencingToken,
        leaseOwner: input.workerId,
        executionRevision: input.executionRevision,
        leaseExpiresAt: { gt: new Date() },
        cancelRequestedAt: null,
        status: { in: ["READY", "RUNNING", "AWAITING_APPROVAL"] },
      },
    });
    if (!task) throw new Error("STALE_WORKER");

    if (input.stepId) {
      const step = await tx.agentStep.findFirst({
        where: { id: input.stepId, taskId: input.taskId },
        select: { status: true },
      });
      if (!step || (step.status !== "ready" && step.status !== "awaiting_approval" && step.status !== "paused")) {
        throw new Error("PAUSE_SAFE_BOUNDARY_REQUIRED");
      }
    }

    const previous = task.checkpointJson ? JSON.parse(task.checkpointJson) as unknown : {};
    const checkpoint = validateCheckpoint({
      ...(typeof previous === "object" && previous ? previous as object : {}),
      taskState: "PAUSED",
      currentStepId: input.stepId ?? null,
      executionRevision: input.executionRevision,
      recovery: { safeResume: true, sideEffectUncertain: false, requiresReconciliation: false },
    }, input.executionRevision);

    await appendEventTx(tx, {
      taskId: input.taskId,
      ownerUserId: input.ownerUserId,
      workerId: input.workerId,
      fencingToken: input.fencingToken,
      executionRevision: input.executionRevision,
      stepId: input.stepId ?? null,
      type: "task.paused",
      idempotencyKey: `task.paused:${input.taskId}:${input.executionRevision}`,
      payload: { currentStepId: input.stepId ?? null },
      conversationId: task.conversationId,
    });

    const updated = await tx.agentTask.updateMany({
      where: {
        id: input.taskId,
        userId: input.ownerUserId,
        leaseToken: input.fencingToken,
        leaseOwner: input.workerId,
        executionRevision: input.executionRevision,
      },
      data: {
        status: "PAUSED",
        pausedAt: new Date(),
        checkpointJson: JSON.stringify(checkpoint),
        leaseToken: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        executionRevision: { increment: 1 },
      },
    });
    if (updated.count !== 1) throw new Error("STALE_WORKER");

    if (input.stepId) {
      await tx.agentStep.updateMany({
        where: { id: input.stepId, taskId: input.taskId, status: { in: ["ready", "awaiting_approval"] } },
        data: { status: "paused" },
      });
    }

    const pausedRevision = input.executionRevision + 1;
    checkpoint.executionRevision = pausedRevision;
    await tx.agentTask.updateMany({
      where: { id: input.taskId, userId: input.ownerUserId, executionRevision: pausedRevision },
      data: { checkpointJson: JSON.stringify(checkpoint) },
    });
    return checkpoint;
  }, { maxWait: 30_000, timeout: 60_000 });
  abortExecutionWorker(input.taskId, input.stepId);
  return checkpoint;
}

export async function resumeExecutionSafe(input: PauseResumeFence & {
  workerId: string;
  leaseMs?: number;
  checkpoint: unknown;
}) {
  const leaseMs = Math.max(1_000, Math.min(input.leaseMs ?? 30_000, 300_000));
  return prisma.$transaction(async (tx) => {
    const task = await tx.agentTask.findFirst({
      where: {
        id: input.taskId,
        userId: input.ownerUserId,
        status: "PAUSED",
      },
    });
    if (!task) throw new Error("STALE_WORKER");

    let checkpointJson: unknown;
    try {
      checkpointJson = JSON.parse(task.checkpointJson ?? "{}");
    } catch {
      throw new Error("INVALID_CHECKPOINT");
    }
    if (!checkpointJson || typeof checkpointJson !== "object") throw new Error("INVALID_CHECKPOINT");
    const expectedRevision = task.executionRevision;
    const checkpoint = validateCheckpoint(input.checkpoint, expectedRevision);
    const persisted = validateCheckpoint(checkpointJson, expectedRevision);
    if (checkpoint.taskState !== "PAUSED" ||
        persisted.taskState !== "PAUSED" ||
        checkpoint.executionRevision !== persisted.executionRevision ||
        checkpoint.currentStepId !== persisted.currentStepId ||
        checkpoint.recovery.safeResume !== true ||
        persisted.recovery.safeResume !== true) {
      throw new Error("INVALID_CHECKPOINT");
    }
    if (input.executionRevision !== expectedRevision) throw new Error("STALE_WORKER");

    const now = new Date();
    const leaseToken = crypto.randomUUID();
    const updated = await tx.agentTask.updateMany({
      where: {
        id: input.taskId,
        userId: input.ownerUserId,
        status: "PAUSED",
        executionRevision: input.executionRevision,
      },
      data: {
        status: "RUNNING",
        pausedAt: null,
        leaseToken,
        leaseOwner: input.workerId,
        leaseExpiresAt: new Date(now.getTime() + leaseMs),
        executionRevision: { increment: 1 },
        checkpointJson: JSON.stringify(checkpoint),
      },
    });
    if (updated.count !== 1) throw new Error("STALE_WORKER");

    const resumed = await tx.agentTask.findFirstOrThrow({
      where: { id: input.taskId, userId: input.ownerUserId, leaseToken },
      include: { steps: true },
    });
    await appendEventTx(tx, {
      taskId: input.taskId,
      ownerUserId: input.ownerUserId,
      workerId: input.workerId,
      fencingToken: leaseToken,
      executionRevision: resumed.executionRevision,
      stepId: checkpoint.currentStepId,
      type: "task.resumed",
      idempotencyKey: `task.resumed:${input.taskId}:${resumed.executionRevision}`,
      payload: { fromExecutionRevision: input.executionRevision, currentStepId: checkpoint.currentStepId },
      conversationId: resumed.conversationId,
    });
    return { task: resumed, leaseToken, executionRevision: resumed.executionRevision };
  }, { maxWait: 30_000, timeout: 60_000 });
}
