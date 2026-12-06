import { getAuthenticatedUserId } from "@/lib/api-auth";
import { NextResponse } from "next/server";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  cancelAgentTaskDb,
  createAgentTaskDb,
  listAgentTasksDb,
} from "@/features/agents/core/task-engine";
import { redactSecrets } from "@/features/workstream9/codex-workflow";

const CreateTaskSchema = z.object({
  agent: z.enum(["research", "coding", "planning", "documents", "data", "productivity", "maps"]),
  objective: z.string().min(1).max(300),
  stepTitles: z.array(z.string().min(1).max(120)).min(1).max(10),
  repoFullName: z.string().trim().max(120).optional(),
  branch: z.string().trim().max(120).optional(),
  proposedDiff: z.string().max(50_000).optional(),
});

const UpdateTaskSchema = z.object({
  id: z.string().min(1),
  action: z.enum(["cancel", "checkpoint", "retry", "resume", "complete"]),
  stepIndex: z.number().int().min(0).max(20).optional(),
});

export async function GET() {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "tasks");
  if (rateLimited) return rateLimited;

  const tasks = await listAgentTasksDb(userId, 25);
  return NextResponse.json({ tasks });
}

export async function POST(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "tasks");
  if (rateLimited) return rateLimited;

  const parsed = CreateTaskSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid task payload" }, { status: 400 });
  }

  const task = await createAgentTaskDb({
    userId,
    agent: parsed.data.agent,
    objective: parsed.data.objective,
    stepTitles: parsed.data.stepTitles,
  });

  if (parsed.data.repoFullName || parsed.data.branch || parsed.data.proposedDiff) {
    const updated = await prisma.agentTask.update({
      where: { id: task.id },
      data: {
        repoFullName: parsed.data.repoFullName ?? null,
        branch: parsed.data.branch ?? null,
        proposedDiff: parsed.data.proposedDiff ? redactSecrets(parsed.data.proposedDiff) : null,
      },
    });
    return NextResponse.json({ task: { ...task, repoFullName: updated.repoFullName, branch: updated.branch, proposedDiff: updated.proposedDiff } }, { status: 201 });
  }

  return NextResponse.json({ task }, { status: 201 });
}

export async function PATCH(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "tasks");
  if (rateLimited) return rateLimited;

  const parsed = UpdateTaskSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid task update payload" }, { status: 400 });
  }

  if (parsed.data.action === "cancel") {
    const task = await cancelAgentTaskDb(userId, parsed.data.id);
    if (!task) return NextResponse.json({ error: "Task not found" }, { status: 404 });
    return NextResponse.json({ task });
  }

  const existing = await prisma.agentTask.findFirst({
    where: { id: parsed.data.id, userId },
  });
  if (!existing) return NextResponse.json({ error: "Task not found" }, { status: 404 });

  const steps = JSON.parse(existing.stepsJson) as { id: string; title: string; status: string }[];
  let nextStatus = existing.status;

  if (parsed.data.action === "checkpoint" && typeof parsed.data.stepIndex === "number") {
    if (steps[parsed.data.stepIndex]) {
      steps[parsed.data.stepIndex].status = "completed";
    }
    nextStatus = "in_progress";
  } else if (parsed.data.action === "retry" || parsed.data.action === "resume") {
    nextStatus = "in_progress";
  } else if (parsed.data.action === "complete") {
    if (existing.status === "cancelled") {
      return NextResponse.json({ error: "Cannot complete a cancelled task" }, { status: 409 });
    }
    nextStatus = "completed";
    for (const s of steps) {
      if (s.status === "pending" || s.status === "in_progress") s.status = "completed";
    }
  }

  const updated = await prisma.agentTask.update({
    where: { id: existing.id },
    data: { status: nextStatus, stepsJson: JSON.stringify(steps) },
  });

  return NextResponse.json({
    task: {
      id: updated.id,
      userId: updated.userId,
      agent: updated.agent,
      objective: updated.objective,
      status: updated.status,
      steps,
      createdAt: updated.createdAt.toISOString(),
    },
  });
}
