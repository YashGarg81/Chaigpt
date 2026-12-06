export type AgentTaskStatus = string;

export type AgentTaskSummary = {
  id: string;
  agent: string;
  objective: string;
  status: AgentTaskStatus;
  conversationId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AgentStep = {
  id: string;
  order: number;
  title: string;
  description: string;
  status: string;
  approvalRequired: boolean;
  startedAt?: string | null;
  completedAt?: string | null;
  errorCode?: string | null;
};

export type AgentApproval = {
  id: string;
  stepId: string | null;
  status: string;
  toolName: string;
  actionType: string;
  target?: string | null;
  parameterVersion: number;
  expiresAt: string;
  resolvedAt?: string | null;
  resolvedByUserId?: string | null;
  rejectionReason?: string | null;
  createdAt: string;
};

export type AgentEvent = {
  sequence: number;
  type: string;
  stepId: string | null;
  payload: unknown;
  createdAt: string;
};

export type AgentTaskDetail = AgentTaskSummary & {
  result: unknown;
  errorCode: string | null;
  steps: AgentStep[];
};

async function request<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const response = await fetch(input, { ...init, cache: "no-store" });
  const body = await response.json().catch(() => null) as { error?: string } | T | null;
  if (!response.ok) {
    const message = body && typeof body === "object" && "error" in body && typeof body.error === "string"
      ? body.error
      : `Agents request failed (${response.status})`;
    throw new Error(message);
  }
  return body as T;
}

export async function listAgentTasks(limit = 25, cursor?: string) {
  const params = new URLSearchParams({ limit: String(Math.min(100, Math.max(1, limit))) });
  if (cursor) params.set("cursor", cursor);
  return request<{ tasks: AgentTaskSummary[]; nextCursor: string | null }>(`/api/agents?${params}`);
}

export async function createAgentTask(input: { agent: string; goal: string; conversationId?: string }) {
  return request<{ task: AgentTaskSummary }>("/api/agents", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      agent: input.agent,
      goal: input.goal,
      conversationId: input.conversationId,
      constraints: [],
      idempotencyKey: `chat-agent:${input.conversationId ?? "none"}:${input.goal.trim().slice(0, 120)}`,
    }),
  });
}

export async function getAgentTask(id: string) {
  const result = await request<{ task: AgentTaskDetail }>(`/api/agents/${encodeURIComponent(id)}`);
  return result.task;
}

export async function listAgentSteps(id: string) {
  return request<{ steps: AgentStep[] }>(`/api/agents/${encodeURIComponent(id)}/steps`);
}

export async function listAgentApprovals(id: string) {
  return request<{ approvals: AgentApproval[] }>(`/api/agents/${encodeURIComponent(id)}/approvals`);
}

export async function listAgentEvents(id: string, after = 0, limit = 100) {
  const params = new URLSearchParams({ after: String(Math.max(0, after)), limit: String(Math.min(100, Math.max(1, limit))) });
  return request<{ events: AgentEvent[] }>(`/api/agents/${encodeURIComponent(id)}/events?${params}`);
}

export async function decideAgentApproval(taskId: string, approvalId: string, decision: "approved" | "rejected" | "approved_with_edits", rejectionReason?: string, editedArgs?: unknown) {
  return request<{ approval: AgentApproval }>(`/api/agents/${encodeURIComponent(taskId)}/approvals/${encodeURIComponent(approvalId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ decision, rejectionReason, editedArgs, idempotencyKey: `ui:${approvalId}:${decision}` }),
  });
}

export async function updateAgentTask(id: string, action: "pause" | "resume" | "cancel", checkpoint?: unknown) {
  return request<{ task: AgentTaskSummary }>(`/api/agents/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, checkpoint }),
  });
}
