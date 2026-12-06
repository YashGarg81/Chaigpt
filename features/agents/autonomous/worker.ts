import { prisma } from "@/lib/db";
import { appendEventTx } from "./events";
import { claimExecution, updateTaskFenced } from "./persistence";
import { executeRegisteredStepFenced } from "./execution";
import { scheduleNextReadyStep } from "./scheduler";
import { reconcileAutomationRunForTask } from "@/features/automation/scheduler/automation-runs";

const DEFAULT_LEASE_MS = 30_000;
const DEFAULT_BATCH_SIZE = 10;

type PersistedStepInput = { toolName?: string | null; args?: unknown; safety?: "idempotent" | "reversible" | "non_idempotent"; timeoutMs?: number };
function parseInput(value: string | null): PersistedStepInput {
  try { const parsed = JSON.parse(value ?? "{}"); return parsed && typeof parsed === "object" ? parsed as PersistedStepInput : {}; } catch { return {}; }
}

/**
 * Claims and advances durable tasks. This is intentionally a separate process
 * boundary: the API persists READY work, while this worker owns execution.
 */
export async function runAgentWorkerOnce(options: { workerId?: string; batchSize?: number; leaseMs?: number; taskId?: string; signal?: AbortSignal; stopSignal?: AbortSignal; onClaim?: () => void; onClaimSettled?: () => void } = {}) {
  if (options.stopSignal?.aborted || options.signal?.aborted) return { discovered: 0, claimed: 0 };
  const workerId = options.workerId ?? `agent-worker-${crypto.randomUUID()}`;
  const now = new Date();
  const candidates = await prisma.agentTask.findMany({
    where: { ...(options.taskId ? { id: options.taskId } : {}), status: { in: ["READY", "RUNNING"] }, OR: [{ leaseToken: null }, { leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }] },
    select: { id: true, userId: true, executionRevision: true },
    orderBy: { createdAt: "asc" }, take: Math.max(1, Math.min(options.batchSize ?? DEFAULT_BATCH_SIZE, 50)),
  });
  let claimed = 0;
  for (const candidate of candidates) {
    if (options.stopSignal?.aborted || options.signal?.aborted) break;
    const task = await claimExecution({ taskId: candidate.id, ownerUserId: candidate.userId, workerId, leaseMs: options.leaseMs ?? DEFAULT_LEASE_MS, expectedRevision: candidate.executionRevision });
    if (!task) continue;
    claimed++;
    options.onClaim?.();
    try { await processClaim(task, workerId, options.signal); }
    finally { options.onClaimSettled?.(); }
  }
  return { discovered: candidates.length, claimed };
}

async function processClaim(task: Awaited<ReturnType<typeof claimExecution>>, workerId: string, signal?: AbortSignal) {
  if (!task) return;
  const claim = { taskId: task.id, ownerUserId: task.userId, workerId, fencingToken: task.fencingToken, executionRevision: task.executionRevision };
  const scheduledRun = await prisma.automationRun.findFirst({
    where: { agentTaskId: task.id },
    select: { authorizationRevision: true, schedule: { select: { userId: true, authorizationState: true, authorizationRevision: true } } },
  });
  if (scheduledRun && (scheduledRun.schedule.userId !== task.userId || scheduledRun.schedule.authorizationState !== "AUTHORIZED" || scheduledRun.schedule.authorizationRevision !== scheduledRun.authorizationRevision)) {
    await updateTaskFenced({ ...claim, data: { status: "BLOCKED", errorCode: "SCHEDULE_AUTHORIZATION_REVOKED", completedAt: new Date() } });
    return;
  }
  for (;;) {
    if (signal?.aborted) return;
    const scheduled = await scheduleNextReadyStep({ ...claim, resumeReady: true });
    if (!scheduled.scheduled) return;
    const step = await prisma.agentStep.findFirst({ where: { taskId: task.id, idempotencyKey: scheduled.scheduled }, select: { id: true, inputJson: true, requiredTools: true } });
    if (!step) return;
    const input = parseInput(step.inputJson);
    if (!input.toolName) {
      await prisma.$transaction(async tx => {
        const current = await tx.agentTask.findFirst({ where: { id: task.id, userId: task.userId, leaseToken: claim.fencingToken, leaseOwner: workerId, executionRevision: claim.executionRevision, leaseExpiresAt: { gt: new Date() } }, select: { conversationId: true } });
        if (!current) throw new Error("STALE_WORKER");
        await appendEventTx(tx, { ...claim, stepId: step.id, type: "step.blocked", idempotencyKey: `step.blocked:${step.id}:${claim.executionRevision}`, payload: { reason: "No registered tool selected; reasoning execution is not available to the worker" }, conversationId: current.conversationId });
        await tx.agentStep.updateMany({ where: { id: step.id, taskId: task.id, status: "ready" }, data: { status: "blocked", errorCode: "NO_TOOL_SELECTED", completedAt: new Date() } });
        await tx.agentTask.updateMany({ where: { id: task.id, userId: task.userId, leaseToken: claim.fencingToken, leaseOwner: workerId, executionRevision: claim.executionRevision, status: "RUNNING" }, data: { status: "BLOCKED", errorCode: "NO_TOOL_SELECTED" } });
      }, { maxWait: 10_000, timeout: 15_000 });
      return;
    }
    // Approval is durable state, not step input. Resume the exact approved action.
    const approval = await prisma.agentApproval.findFirst({
      where: { taskId: task.id, stepId: step.id, status: "approved" },
      orderBy: { createdAt: "desc" },
      select: { id: true, actionJson: true },
    });
    let executionArgs: unknown = input.args ?? null;
    if (approval?.actionJson) {
      try {
        const action = JSON.parse(approval.actionJson) as { args?: unknown };
        if (Object.prototype.hasOwnProperty.call(action, "args")) executionArgs = action.args;
      } catch { /* malformed approval is rejected by exact hash validation */ }
    }
    const outcome = await executeRegisteredStepFenced({ ...claim, stepId: step.id, toolName: input.toolName, args: executionArgs, approvalId: approval?.id, timeoutMs: input.timeoutMs, signal, context: { ...(task.conversationId ? { conversationId: task.conversationId } : {}) } });
    if (outcome.status !== "completed") {
      if (outcome.error === "Awaiting exact approval") return;
      await reconcileAutomationRunForTask({ taskId: task.id, status: outcome.status === "failed" ? "FAILED" : "BLOCKED", error: outcome.error });
      return;
    }
    const current = await prisma.agentTask.findUnique({ where: { id: task.id }, select: { status: true } });
    if (!current || ["COMPLETED", "FAILED", "CANCELLED", "BLOCKED"].includes(current.status)) {
      await reconcileAutomationRunForTask({ taskId: task.id, status: current?.status === "COMPLETED" ? "COMPLETED" : "FAILED", error: current?.status === "COMPLETED" ? undefined : "Canonical task ended without successful completion" });
      return;
    }
  }
}

export async function runAgentWorker(options: { pollMs?: number; signal?: AbortSignal; stopSignal?: AbortSignal; workerId?: string; heartbeat?: (activeClaims: number) => void } = {}) {
  const pollMs = Math.max(250, options.pollMs ?? 2_000);
  const workerId = options.workerId ?? `agent-worker-${crypto.randomUUID()}`;
  let activeClaims = 0;
  const publish = () => options.heartbeat?.(activeClaims);
  do {
    publish();
    await runAgentWorkerOnce({ signal: options.signal, stopSignal: options.stopSignal, workerId, onClaim: () => { activeClaims++; publish(); }, onClaimSettled: () => { activeClaims = Math.max(0, activeClaims - 1); publish(); } });
    if (options.stopSignal?.aborted || options.signal?.aborted) break;
    await new Promise<void>(resolve => {
      const done = () => { clearTimeout(timer); options.signal?.removeEventListener("abort", done); resolve(); };
      const timer = setTimeout(done, pollMs);
      if (options.stopSignal?.aborted || options.signal?.aborted) done(); else { options.stopSignal?.addEventListener("abort", done, { once: true }); options.signal?.addEventListener("abort", done, { once: true }); }
    });
  } while (!options.stopSignal?.aborted && !options.signal?.aborted);
}
