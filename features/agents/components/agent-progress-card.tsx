"use client";

import Link from "next/link";
import { Bot, CheckCircle2, Clock3, XCircle } from "lucide-react";
import { useAgentTasks } from "../hooks/use-agents";

function icon(status: string) {
  if (status === "COMPLETED") return <CheckCircle2 className="size-4 text-emerald-500" />;
  if (["FAILED", "CANCELLED", "BLOCKED"].includes(status)) return <XCircle className="size-4 text-destructive" />;
  return <Clock3 className="size-4 text-primary" />;
}

export function AgentProgressCard({ conversationId }: { conversationId: string }) {
  const tasks = useAgentTasks();
  const task = tasks.data?.tasks.find((item) => item.conversationId === conversationId);
  if (!task) return null;
  return (
    <div className="rounded-xl border bg-card/80 p-3 text-sm shadow-sm">
      <div className="flex items-center gap-2">
        <Bot className="size-4 text-primary" />{icon(task.status)}<span className="font-medium">Agent task</span>
        <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[11px]">{task.status.replaceAll("_", " ")}</span>
      </div>
      <p className="mt-2 line-clamp-2 text-muted-foreground">{task.objective}</p>
      <Link href={`/agents/${task.id}`} className="mt-2 inline-block text-xs font-medium text-primary hover:underline">Open progress and approvals</Link>
    </div>
  );
}
