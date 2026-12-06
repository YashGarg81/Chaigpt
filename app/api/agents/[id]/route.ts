import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { getConversationRole } from "@/features/collaboration/membership";
import { canView } from "@/features/collaboration/roles";
import { claimExecution } from "@/features/agents/autonomous/persistence";
import { requestExecutionCancellation } from "@/features/agents/autonomous/execution";
import { pauseExecutionSafe, resumeExecutionSafe } from "@/features/agents/autonomous/pause-resume";

const updateSchema = z.object({
  action: z.enum(["cancel", "pause", "resume"]),
  stepId: z.string().trim().min(1).max(200).optional(),
  checkpoint: z.record(z.string(), z.unknown()).optional(),
}).strict();

async function accessibleTask(taskId: string, userId: string) {
  const task = await prisma.agentTask.findFirst({
    where: { id: taskId },
    select: { id: true, userId: true, agent: true, objective: true, status: true, conversationId: true, executionRevision: true, leaseToken: true, leaseOwner: true, leaseExpiresAt: true, checkpointJson: true, resultJson: true, errorCode: true, createdAt: true, updatedAt: true, steps: { orderBy: [{ order: "asc" }, { id: "asc" }] } },
  });
  if (!task) return null;
  if (task.userId === userId) return task;
  if (!task.conversationId) return null;
  const role = await getConversationRole(task.conversationId, userId);
  return canView(role) ? task : null;
}

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  await auth.protect();
  const user = await requireUser();
  const limited = await enforceApiRateLimit(user.id, "agents:detail", 60);
  if (limited) return limited;
  const { id } = await context.params;
  const task = await accessibleTask(id, user.id);
  if (!task) return NextResponse.json({ error: "Task not found" }, { status: 404 });

  return NextResponse.json({
    task: {
      id: task.id,
      agent: task.agent,
      objective: task.objective,
      status: task.status,
      conversationId: task.conversationId,
      result: task.resultJson ? (() => { try { return JSON.parse(task.resultJson); } catch { return null; } })() : null,
      errorCode: task.errorCode,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
      steps: task.steps.map((step) => ({
        id: step.id,
        order: step.order,
        title: step.title,
        description: step.description,
        status: step.status,
        approvalRequired: step.approvalRequired,
        completedAt: step.completedAt,
      })),
    },
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  await auth.protect();
  const user = await requireUser();
  const limited = await enforceApiRateLimit(user.id, "agents:action", 30);
  if (limited) return limited;
  const { id } = await context.params;
  const parsed = updateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid task action" }, { status: 400 });

  const task = await prisma.agentTask.findFirst({
    where: { id, userId: user.id },
    select: { id: true, status: true, executionRevision: true, leaseToken: true, leaseOwner: true, leaseExpiresAt: true, checkpointJson: true },
  });
  if (!task) return NextResponse.json({ error: "Task not found" }, { status: 404 });

  if (parsed.data.action === "cancel") {
    const claim = task.leaseToken && task.leaseOwner && task.leaseExpiresAt && task.leaseExpiresAt > new Date()
      ? { fencingToken: task.leaseToken, leaseOwner: task.leaseOwner, executionRevision: task.executionRevision }
      : await claimExecution({ taskId: task.id, ownerUserId: user.id, workerId: `api-${crypto.randomUUID()}`, leaseMs: 30_000 });
    if (!claim) return NextResponse.json({ error: "Task cannot be cancelled" }, { status: 409 });
    const workerId = "leaseOwner" in claim && claim.leaseOwner ? claim.leaseOwner : (task.leaseOwner ?? `api-${crypto.randomUUID()}`);
    const step = await prisma.agentStep.findFirst({ where: { taskId: task.id }, orderBy: { order: "asc" } });
    await requestExecutionCancellation({
      taskId: task.id,
      stepId: step?.id ?? task.id,
      ownerUserId: user.id,
      workerId,
      fencingToken: claim.fencingToken,
      executionRevision: claim.executionRevision,
      cancelledByUserId: user.id,
    });
    return NextResponse.json({ task: { id: task.id, status: "CANCELLED" } });
  }

  if (parsed.data.action === "pause") {
    const claim = await claimExecution({ taskId: task.id, ownerUserId: user.id, workerId: `api-${crypto.randomUUID()}`, leaseMs: 30_000, expectedRevision: task.executionRevision });
    if (!claim) return NextResponse.json({ error: "Task cannot be paused" }, { status: 409 });
    await pauseExecutionSafe({
      taskId: task.id,
      ownerUserId: user.id,
      workerId: claim.leaseOwner!,
      fencingToken: claim.fencingToken,
      executionRevision: claim.executionRevision,
      stepId: parsed.data.stepId,
    });
    return NextResponse.json({ task: { id: task.id, status: "PAUSED" } });
  }

  if (!task.checkpointJson) return NextResponse.json({ error: "No resumable checkpoint" }, { status: 409 });
  let checkpoint: unknown;
  try { checkpoint = parsed.data.checkpoint ?? JSON.parse(task.checkpointJson); } catch { return NextResponse.json({ error: "Invalid checkpoint" }, { status: 400 }); }
  if (!task.leaseToken) {
    const result = await resumeExecutionSafe({
      taskId: task.id,
      ownerUserId: user.id,
      workerId: `api-${crypto.randomUUID()}`,
      fencingToken: "",
      executionRevision: task.executionRevision,
      checkpoint,
    });
    return NextResponse.json({ task: { id: result.task.id, status: "RUNNING", executionRevision: result.executionRevision } });
  }
  const result = await resumeExecutionSafe({
    taskId: task.id,
    ownerUserId: user.id,
    workerId: `api-${crypto.randomUUID()}`,
    fencingToken: task.leaseToken,
    executionRevision: task.executionRevision,
    checkpoint,
  });
  return NextResponse.json({ task: { id: result.task.id, status: "RUNNING", executionRevision: result.executionRevision } });
}
