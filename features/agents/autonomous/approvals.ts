import crypto from "node:crypto";
import type { Prisma } from "@/lib/generated/prisma/client";
import { createPrismaClient, prisma } from "@/lib/db";
import { getConversationRole } from "@/features/collaboration/membership";
import { appendEventTx } from "./events";
import { validateRegisteredToolInput } from "./tool-adapter";

export const EXACT_APPROVAL_ACTION_VERSION = 1;

export type ApprovalDecision = "approved" | "rejected" | "approved_with_edits";

export interface ExactActionApprovalInput {
  taskId: string;
  stepId: string;
  ownerUserId: string;
  workerId: string;
  fencingToken: string;
  executionRevision: number;
  toolName: string;
  actionType: string;
  target?: string;
  args: unknown;
  expiresInMs?: number;
  idempotencyKey?: string;
  approverUserId?: string;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.keys(record).sort().reduce<Record<string, unknown>>((out, key) => {
      if (key !== "__proto__" && key !== "constructor" && key !== "prototype") out[key] = canonicalize(record[key]);
      return out;
    }, {});
  }
  return value;
}

export function canonicalExactAction(input: {
  taskId: string;
  stepId: string;
  executionRevision: number;
  actionVersion: number;
  toolName: string;
  actionType: string;
  target?: string;
  args: unknown;
  authorizationContext?: { automationRunId: string; scheduleId: string; authorizationRevision: number; scheduleRevision: number; ownerUserId: string };
}): Record<string, unknown> {
  return canonicalize({
    taskId: input.taskId,
    stepId: input.stepId,
    executionRevision: input.executionRevision,
    actionVersion: input.actionVersion,
    toolName: input.toolName,
    actionType: input.actionType,
    ...(input.target ? { target: input.target } : {}),
    args: input.args,
    ...(input.authorizationContext ? { authorizationContext: input.authorizationContext } : {}),
  }) as Record<string, unknown>;
}

type ApprovalDb = Prisma.TransactionClient | typeof prisma;
type ScheduledAuthorizationContext = { automationRunId: string; scheduleId: string; authorizationRevision: number; scheduleRevision: number; ownerUserId: string };

async function getScheduledAuthorizationContext(taskId: string, db: ApprovalDb): Promise<ScheduledAuthorizationContext | null> {
  const run = await db.automationRun.findFirst({
    where: { agentTaskId: taskId },
    select: { id: true, scheduleId: true, authorizationRevision: true, schedule: { select: { userId: true, authorizationState: true, authorizationRevision: true, revision: true } } },
  });
  if (!run) return null;
  if (run.schedule.authorizationState !== "AUTHORIZED" || run.schedule.authorizationRevision !== run.authorizationRevision) throw new Error("SCHEDULE_AUTHORIZATION_REVOKED");
  return { automationRunId: run.id, scheduleId: run.scheduleId, authorizationRevision: run.authorizationRevision, scheduleRevision: run.schedule.revision, ownerUserId: run.schedule.userId };
}

export function hashExactAction(input: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(canonicalize(input))).digest("hex");
}

async function authorizeOwnerOrEditor(taskId: string, userId: string, db: Prisma.TransactionClient | typeof prisma = prisma) {
  const task = await db.agentTask.findFirst({
    where: { id: taskId },
    select: { userId: true, conversationId: true },
  });
  if (!task) throw new Error("NOT_FOUND");
  if (!task.conversationId) return task.userId === userId;
  const role = await getConversationRole(task.conversationId, userId, db);
  return task.userId === userId || role === "OWNER" || role === "EDITOR";
}

export async function createExactActionApproval(input: ExactActionApprovalInput) {
  const ttl = Math.max(60_000, Math.min(input.expiresInMs ?? 15 * 60_000, 24 * 60 * 60_000));
  const approver = input.approverUserId ?? input.ownerUserId;
  // Keep the ownership preflight isolated from the shared post-claim client path.
  const preflightClient = createPrismaClient();
  let authorized: boolean;
  try {
    authorized = await authorizeOwnerOrEditor(input.taskId, approver, preflightClient as typeof prisma);
  } finally {
    await preflightClient.$disconnect();
  }
  if (!authorized) throw new Error("FORBIDDEN");

  const key = (input.idempotencyKey?.trim() || `approval:${input.stepId}:${input.executionRevision}`).slice(0, 200);

  try {
    return await prisma.$transaction(async (tx) => {
      const taskLocked = await tx.agentTask.updateMany({
        where: {
          id: input.taskId,
          userId: input.ownerUserId,
          leaseToken: input.fencingToken,
          leaseOwner: input.workerId,
          executionRevision: input.executionRevision,
          leaseExpiresAt: { gt: new Date() },
        },
        data: {},
      });
      if (taskLocked.count !== 1) throw new Error("STALE_WORKER");

      const task = await tx.agentTask.findFirstOrThrow({
        where: { id: input.taskId, userId: input.ownerUserId },
        select: { conversationId: true },
      });
      const authorizationContext = await getScheduledAuthorizationContext(input.taskId, tx);
      if (task.conversationId) {
        const role = await getConversationRole(task.conversationId, approver, tx);
        if (task.conversationId && role !== "OWNER" && role !== "EDITOR" && approver !== input.ownerUserId) {
          throw new Error("FORBIDDEN");
        }
      }

      const step = await tx.agentStep.findFirst({
        where: { id: input.stepId, taskId: input.taskId },
        select: { id: true, requiredTools: true, approvalRequired: true },
      });
      if (!step?.approvalRequired) throw new Error("APPROVAL_NOT_REQUIRED");
      const action = canonicalExactAction({ taskId: input.taskId, stepId: input.stepId, executionRevision: input.executionRevision, actionVersion: EXACT_APPROVAL_ACTION_VERSION, toolName: input.toolName, actionType: input.actionType, target: input.target, args: input.args, authorizationContext: authorizationContext ?? undefined });
      const actionJson = JSON.stringify(action);
      const actionSha256 = hashExactAction(action);
      try {
        const tools = JSON.parse(step.requiredTools) as unknown;
        if (!Array.isArray(tools) || !tools.includes(input.toolName)) throw new Error("ACTION_MISMATCH");
      } catch {
        throw new Error("ACTION_MISMATCH");
      }

      const existing = await tx.agentApproval.findFirst({
        where: { taskId: input.taskId, idempotencyKey: key },
      });
      if (existing) {
        if (existing.stepId !== input.stepId ||
            existing.toolName !== input.toolName ||
            existing.actionSha256 !== actionSha256 ||
            existing.parameterVersion !== EXACT_APPROVAL_ACTION_VERSION ||
            existing.status === "rejected" ||
            existing.status === "used" ||
            existing.expiresAt <= new Date()) return existing;
        return existing;
      }

      const created = await tx.agentApproval.create({
        data: {
          taskId: input.taskId,
          stepId: input.stepId,
          requestedByUserId: input.ownerUserId,
          approverUserId: approver,
          status: "pending",
          toolName: input.toolName,
          actionType: input.actionType,
          target: input.target?.slice(0, 500) ?? null,
          actionJson,
          actionSha256,
          parameterVersion: EXACT_APPROVAL_ACTION_VERSION,
          idempotencyKey: key,
          expiresAt: new Date(Date.now() + ttl),
        },
      });
      await appendEventTx(tx, {
        taskId: input.taskId,
        ownerUserId: input.ownerUserId,
        workerId: input.workerId,
        fencingToken: input.fencingToken,
        executionRevision: input.executionRevision,
        stepId: input.stepId,
        type: "approval.requested",
        idempotencyKey: `approval.requested:${created.id}:${input.executionRevision}`,
        payload: { approvalId: created.id, toolName: input.toolName, actionSha256, actionVersion: EXACT_APPROVAL_ACTION_VERSION },
        conversationId: task.conversationId,
      });
      return created;
    }, { maxWait: 30_000, timeout: 60_000 });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "P2002") {
      const existing = await prisma.agentApproval.findFirst({
        where: { taskId: input.taskId, idempotencyKey: key },
      });
      if (existing) return existing;
    }
    throw error;
  }
}

export async function decideExactActionApproval(input: {
  taskId: string;
  approvalId: string;
  actorUserId: string;
  decision: ApprovalDecision;
  idempotencyKey?: string;
  rejectionReason?: string;
  editedArgs?: unknown;
}) {
  if (input.decision === "approved_with_edits") {
    if (input.editedArgs === undefined) throw new Error("EDITED_ARGUMENTS_REQUIRED");
    const approval = await prisma.agentApproval.findFirst({ where: { id: input.approvalId, taskId: input.taskId }, select: { toolName: true } });
    if (!approval) throw new Error("NOT_FOUND");
    const invalid = await validateRegisteredToolInput({ toolName: approval.toolName, args: input.editedArgs, context: { userId: input.actorUserId } });
    if (invalid) throw new Error(`INVALID_EDITED_ARGUMENTS: ${invalid}`);
  }
  const transactionClient = createPrismaClient();
  try {
    return await transactionClient.$transaction(async (tx) => {
    const approval = await tx.agentApproval.findFirst({
      where: { id: input.approvalId, taskId: input.taskId },
    });
    if (!approval) throw new Error("NOT_FOUND");

    const task = await tx.agentTask.findFirst({
      where: { id: input.taskId, userId: approval.requestedByUserId },
      select: { id: true, userId: true, conversationId: true, executionRevision: true },
    });
    if (!task) throw new Error("NOT_FOUND");

    if (!(await authorizeOwnerOrEditor(input.taskId, input.actorUserId, tx))) throw new Error("FORBIDDEN");
    if (approval.approverUserId !== input.actorUserId && task.userId !== input.actorUserId) {
      throw new Error("FORBIDDEN");
    }
    if (approval.status !== "pending") return approval;
    if (approval.expiresAt <= new Date()) {
      await tx.agentApproval.updateMany({
        where: { id: approval.id, taskId: input.taskId, status: "pending" },
        data: { status: "expired" },
      });
      return tx.agentApproval.findFirstOrThrow({ where: { id: approval.id } });
    }

    const status = input.decision === "approved_with_edits" ? "approved" : input.decision;
    const editedTarget = typeof input.editedArgs === "object" && input.editedArgs !== null && typeof (input.editedArgs as Record<string, unknown>).geofenceId === "string"
      ? (input.editedArgs as Record<string, unknown>).geofenceId as string
      : approval.target ?? undefined;
    const editedAction = input.decision === "approved_with_edits"
      ? canonicalExactAction({ taskId: input.taskId, stepId: approval.stepId ?? "", executionRevision: task.executionRevision, actionVersion: EXACT_APPROVAL_ACTION_VERSION, toolName: approval.toolName, actionType: approval.actionType, target: editedTarget, args: input.editedArgs, authorizationContext: await getScheduledAuthorizationContext(input.taskId, tx) ?? undefined })
      : null;
    const updated = await tx.agentApproval.updateMany({
      where: { id: approval.id, taskId: input.taskId, status: "pending" },
      data: {
        status,
        resolvedAt: new Date(),
        resolvedByUserId: input.actorUserId,
        rejectionReason: input.decision === "rejected" ? input.rejectionReason?.slice(0, 1000) ?? null : null,
        ...(editedAction ? { actionJson: JSON.stringify(editedAction), actionSha256: hashExactAction(editedAction) } : {}),
      },
    });
    if (updated.count !== 1) return tx.agentApproval.findFirstOrThrow({ where: { id: approval.id } });

    if (approval.stepId) {
      await tx.agentTask.update({
        where: { id: input.taskId },
        data: { eventSequence: { increment: 1 } },
        select: { eventSequence: true },
      }).then(async (updated) => {
        await tx.agentTaskEvent.create({
          data: {
            taskId: input.taskId,
            conversationId: task.conversationId,
            stepId: approval.stepId,
            sequence: updated.eventSequence,
            type: `approval.${input.decision}`,
            actorUserId: input.actorUserId,
            payload: JSON.stringify({
              approvalId: approval.id,
              toolName: approval.toolName,
              actionSha256: approval.actionSha256,
              actionVersion: EXACT_APPROVAL_ACTION_VERSION,
            }),
            idempotencyKey: `approval.${input.decision}:${approval.id}:${task.executionRevision}`,
          },
        });
      });
      if (input.decision === "approved") {
        await tx.agentStep.updateMany({ where: { id: approval.stepId, taskId: input.taskId, status: "awaiting_approval" }, data: { status: "ready" } });
        await tx.agentTask.updateMany({ where: { id: input.taskId, status: "AWAITING_APPROVAL" }, data: { status: "READY", leaseToken: null, leaseOwner: null, leaseExpiresAt: null } });
      } else {
        await tx.agentStep.updateMany({ where: { id: approval.stepId, taskId: input.taskId, status: "awaiting_approval" }, data: { status: "blocked", errorCode: "APPROVAL_REJECTED", completedAt: new Date() } });
        await tx.agentTask.updateMany({ where: { id: input.taskId, status: { in: ["AWAITING_APPROVAL", "READY"] } }, data: { status: "BLOCKED", errorCode: "APPROVAL_REJECTED", completedAt: new Date() } });
      }
    }
    return tx.agentApproval.findFirstOrThrow({ where: { id: approval.id } });
    }, { maxWait: 30_000, timeout: 60_000 });
  } finally {
    await transactionClient.$disconnect();
  }
}

export async function validateAndConsumeExactApproval(input: {
  taskId: string;
  stepId: string;
  ownerUserId: string;
  workerId: string;
  fencingToken: string;
  executionRevision: number;
  approvalId: string;
  toolName: string;
  actionType: string;
  target?: string;
  args: unknown;
}) {
  // Reject terminal or mismatched approvals before the fenced consumption transaction.
  const preflightClient = createPrismaClient();
  let preflight: { status: string; toolName: string; actionSha256: string; parameterVersion: number; actionJson: string } | null;
  let authorizationContext: ScheduledAuthorizationContext | null;
  try {
    preflight = await preflightClient.agentApproval.findFirst({
      where: { id: input.approvalId, taskId: input.taskId, stepId: input.stepId },
      select: { status: true, toolName: true, actionSha256: true, parameterVersion: true, actionJson: true },
    });
    authorizationContext = await getScheduledAuthorizationContext(input.taskId, preflightClient as typeof prisma);
  } finally {
    await preflightClient.$disconnect();
  }
  if (!preflight) throw new Error("APPROVAL_NOT_FOUND");
  const action = canonicalExactAction({ taskId: input.taskId, stepId: input.stepId, executionRevision: input.executionRevision, actionVersion: EXACT_APPROVAL_ACTION_VERSION, toolName: input.toolName, actionType: input.actionType, target: input.target, args: input.args, authorizationContext: authorizationContext ?? undefined });
  const hash = hashExactAction(action);
  if (preflight.status === "used") throw new Error("APPROVAL_ALREADY_USED");
  if (preflight.status === "rejected" || preflight.status === "expired") throw new Error("APPROVAL_NOT_APPROVED");
  if (preflight.toolName !== input.toolName || preflight.actionSha256 !== hash || preflight.parameterVersion !== EXACT_APPROVAL_ACTION_VERSION) {
    throw new Error("APPROVAL_ACTION_MISMATCH");
  }

  const transactionClient = createPrismaClient();
  try {
    return await transactionClient.$transaction(async (tx) => {
    const taskLocked = await tx.agentTask.updateMany({
      where: {
        id: input.taskId,
        userId: input.ownerUserId,
        leaseToken: input.fencingToken,
        leaseOwner: input.workerId,
        executionRevision: input.executionRevision,
        leaseExpiresAt: { gt: new Date() },
      },
      data: {},
    });
    if (taskLocked.count !== 1) throw new Error("STALE_WORKER");

    const approval = await tx.agentApproval.findFirst({
      where: { id: input.approvalId, taskId: input.taskId, stepId: input.stepId },
    });
    const currentAuthorizationContext = await getScheduledAuthorizationContext(input.taskId, tx);
    if (JSON.stringify(currentAuthorizationContext) !== JSON.stringify(authorizationContext)) throw new Error("SCHEDULE_AUTHORIZATION_REVOKED");
    if (!approval) throw new Error("APPROVAL_NOT_FOUND");
    if (approval.status === "used") throw new Error("APPROVAL_ALREADY_USED");
    if (approval.status !== "approved") throw new Error("APPROVAL_NOT_APPROVED");
    if (approval.expiresAt <= new Date()) throw new Error("APPROVAL_EXPIRED");
    if (approval.requestedByUserId !== input.ownerUserId) throw new Error("OWNER_REQUIRED");

    if (approval.toolName !== input.toolName ||
        approval.actionSha256 !== hash ||
        approval.parameterVersion !== EXACT_APPROVAL_ACTION_VERSION) {
      throw new Error("APPROVAL_ACTION_MISMATCH");
    }

    const consumed = await tx.agentApproval.updateMany({
      where: { id: approval.id, taskId: input.taskId, status: "approved" },
      data: { status: "used", resolvedAt: approval.resolvedAt ?? new Date() },
    });
    if (consumed.count !== 1) throw new Error("APPROVAL_ALREADY_USED");
    return approval;
    }, { maxWait: 30_000, timeout: 60_000 });
  } finally {
    await transactionClient.$disconnect();
  }
}
