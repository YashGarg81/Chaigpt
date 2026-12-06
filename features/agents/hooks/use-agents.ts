"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  decideAgentApproval,
  getAgentTask,
  listAgentApprovals,
  listAgentEvents,
  listAgentSteps,
  listAgentTasks,
  updateAgentTask,
  type AgentEvent,
} from "../api";

const keys = {
  tasks: ["agents", "tasks"] as const,
  detail: (id: string) => ["agents", "task", id] as const,
  steps: (id: string) => ["agents", "task", id, "steps"] as const,
  approvals: (id: string) => ["agents", "task", id, "approvals"] as const,
};

const terminal = new Set(["COMPLETED", "FAILED", "CANCELLED"]);

export function useAgentTasks() {
  return useQuery({ queryKey: keys.tasks, queryFn: () => listAgentTasks(), refetchInterval: () => typeof document !== "undefined" && document.hidden ? 10_000 : 2_000 });
}

export function useAgentTask(id: string) {
  return useQuery({ queryKey: keys.detail(id), queryFn: () => getAgentTask(id), enabled: Boolean(id) });
}

export function useAgentSteps(id: string) {
  return useQuery({ queryKey: keys.steps(id), queryFn: () => listAgentSteps(id), enabled: Boolean(id) });
}

export function useAgentApprovals(id: string) {
  return useQuery({ queryKey: keys.approvals(id), queryFn: () => listAgentApprovals(id), enabled: Boolean(id) });
}

export function useAgentEvents(id: string, status?: string) {
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [after, setAfter] = useState(0);
  const seen = useRef(new Set<number>());
  const active = Boolean(id) && !terminal.has(status ?? "");
  const query = useQuery({
    queryKey: ["agents", "task", id, "events", after],
    queryFn: () => listAgentEvents(id, after),
    enabled: active,
    refetchInterval: () => typeof document !== "undefined" && document.hidden ? 10_000 : 2_000,
  });

  useEffect(() => {
    if (!query.data?.events) return;
    setEvents((current) => {
      const next = [...current];
      for (const event of query.data.events) {
        if (seen.current.has(event.sequence)) continue;
        seen.current.add(event.sequence);
        next.push(event);
      }
      next.sort((a, b) => a.sequence - b.sequence);
      return next;
    });
    const max = query.data.events.reduce((value, event) => Math.max(value, event.sequence), after);
    if (max > after) setAfter(max);
  }, [after, query.data]);

  return { ...query, data: useMemo(() => ({ events }), [events]) };
}

function invalidateTask(queryClient: ReturnType<typeof useQueryClient>, id: string) {
  void queryClient.invalidateQueries({ queryKey: keys.detail(id) });
  void queryClient.invalidateQueries({ queryKey: keys.steps(id) });
  void queryClient.invalidateQueries({ queryKey: keys.approvals(id) });
  void queryClient.invalidateQueries({ queryKey: keys.tasks });
}

export function useAgentTaskAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, checkpoint }: { id: string; action: "pause" | "resume" | "cancel"; checkpoint?: unknown }) => updateAgentTask(id, action, checkpoint),
    onSuccess: (_result, input) => invalidateTask(queryClient, input.id),
    onError: (error: Error) => toast.error(error.message),
  });
}

export function useAgentApprovalDecision() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, approvalId, decision, rejectionReason, editedArgs }: { taskId: string; approvalId: string; decision: "approved" | "rejected" | "approved_with_edits"; rejectionReason?: string; editedArgs?: unknown }) => decideAgentApproval(taskId, approvalId, decision, rejectionReason, editedArgs),
    onSuccess: (_result, input) => invalidateTask(queryClient, input.taskId),
    onError: (error: Error) => toast.error(error.message),
  });
}
