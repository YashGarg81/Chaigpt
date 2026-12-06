import { prisma } from "@/lib/db";

export type AgentRole =
  | "research"
  | "coding"
  | "planning"
  | "documents"
  | "data"
  | "productivity"
  | "maps";

export type TaskStatus = "pending" | "in_progress" | "awaiting_approval" | "completed" | "cancelled" | "failed";

export interface TaskStep {
  id: string;
  title: string;
  status: TaskStatus;
}

export interface TaskWorkspaceRecord {
  id: string;
  userId: string;
  agent: AgentRole;
  objective: string;
  status: TaskStatus;
  steps: TaskStep[];
  createdAt: string;
}

const CONSEQUENTIAL_ACTION_RE =
  /\b(delete|publish|send email|send message|deploy|purchase|spend|billing|production)\b/i;

/** 7.3: Enforces human approval before consequential external actions. */
export function requiresHumanApproval(actionDescription: string): boolean {
  return CONSEQUENTIAL_ACTION_RE.test(actionDescription);
}

/** 7.14: Creates an owner-scoped task workspace with ordered steps. */
export function createTaskWorkspace(input: {
  userId: string;
  agent: AgentRole;
  objective: string;
  stepTitles: string[];
}): TaskWorkspaceRecord {
  const needsApproval = requiresHumanApproval(input.objective);
  return {
    id: crypto.randomUUID(),
    userId: input.userId,
    agent: input.agent,
    objective: input.objective.trim().slice(0, 300),
    status: needsApproval ? "awaiting_approval" : "in_progress",
    steps: input.stepTitles.map((title) => ({
      id: crypto.randomUUID(),
      title: title.trim().slice(0, 120),
      status: "pending",
    })),
    createdAt: new Date().toISOString(),
  };
}

/** Cancels a user-owned task workspace. */
export function cancelTaskWorkspace(
  task: TaskWorkspaceRecord,
  userId: string
): TaskWorkspaceRecord {
  if (task.userId !== userId) {
    throw new Error("Unauthorized task access");
  }
  return {
    ...task,
    status: "cancelled",
    steps: task.steps.map((s) => (s.status === "pending" || s.status === "in_progress" ? { ...s, status: "cancelled" } : s)),
  };
}

/** Persists a new owner-scoped agent task workspace in PostgreSQL. */
export async function createAgentTaskDb(input: {
  userId: string;
  agent: AgentRole;
  objective: string;
  stepTitles: string[];
}): Promise<TaskWorkspaceRecord> {
  const draft = createTaskWorkspace(input);
  const row = await prisma.agentTask.create({
    data: {
      id: draft.id,
      userId: draft.userId,
      agent: draft.agent,
      objective: draft.objective,
      status: draft.status,
      stepsJson: JSON.stringify(draft.steps),
    },
  });
  return {
    id: row.id,
    userId: row.userId,
    agent: row.agent as AgentRole,
    objective: row.objective,
    status: row.status as TaskStatus,
    steps: JSON.parse(row.stepsJson) as TaskStep[],
    createdAt: row.createdAt.toISOString(),
  };
}

/** Lists persisted agent tasks for a user. */
export async function listAgentTasksDb(userId: string, limit = 25): Promise<TaskWorkspaceRecord[]> {
  const rows = await prisma.agentTask.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(limit, 1), 100),
  });
  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    agent: row.agent as AgentRole,
    objective: row.objective,
    status: row.status as TaskStatus,
    steps: JSON.parse(row.stepsJson) as TaskStep[],
    createdAt: row.createdAt.toISOString(),
  }));
}

/** Cancels a user-owned persisted agent task. */
export async function cancelAgentTaskDb(
  userId: string,
  taskId: string
): Promise<TaskWorkspaceRecord | null> {
  const row = await prisma.agentTask.findFirst({ where: { id: taskId, userId } });
  if (!row) return null;
  const current: TaskWorkspaceRecord = {
    id: row.id,
    userId: row.userId,
    agent: row.agent as AgentRole,
    objective: row.objective,
    status: row.status as TaskStatus,
    steps: JSON.parse(row.stepsJson) as TaskStep[],
    createdAt: row.createdAt.toISOString(),
  };
  const cancelled = cancelTaskWorkspace(current, userId);
  const updated = await prisma.agentTask.update({
    where: { id: row.id },
    data: {
      status: cancelled.status,
      stepsJson: JSON.stringify(cancelled.steps),
    },
  });
  return {
    ...cancelled,
    status: updated.status as TaskStatus,
  };
}
