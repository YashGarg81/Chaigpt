"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Activity, Bot, ChevronRight, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAgentTasks } from "../hooks/use-agents";

const filters = ["ALL", "READY", "RUNNING", "WAITING_FOR_APPROVAL", "PAUSED", "COMPLETED", "FAILED", "CANCELLED"] as const;

export function AgentsWorkspace() {
  const { data, isLoading, isError, refetch } = useAgentTasks();
  const [filter, setFilter] = useState<(typeof filters)[number]>("ALL");
  const tasks = useMemo(() => (data?.tasks ?? []).filter((task) => filter === "ALL" || task.status === filter), [data?.tasks, filter]);

  return <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 md:p-8">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div><p className="text-sm text-muted-foreground">Autonomous work</p><h1 className="text-3xl font-semibold tracking-tight">Agents</h1><p className="mt-1 text-sm text-muted-foreground">Track plans, approvals and durable execution progress.</p></div>
      <Button variant="outline" onClick={() => void refetch()}><RefreshCw className="mr-2 size-4" />Refresh</Button>
    </header>
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter agent tasks">
      {filters.map((item) => <button key={item} type="button" role="tab" aria-selected={filter === item} onClick={() => setFilter(item)} className={`rounded-full border px-3 py-1.5 text-xs transition-colors ${filter === item ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{item.replaceAll("_", " ")}</button>)}
    </div>
    {isLoading ? <div className="rounded-xl border p-8 text-sm text-muted-foreground">Loading agent tasks…</div> : isError ? <div className="rounded-xl border border-destructive/40 p-8 text-sm text-destructive">Unable to load agent tasks.</div> : tasks.length === 0 ? <div className="rounded-xl border border-dashed p-12 text-center"><Bot className="mx-auto mb-3 size-8 text-muted-foreground" /><h2 className="font-medium">No agent tasks yet</h2><p className="mt-1 text-sm text-muted-foreground">Complex work started from chat will appear here.</p></div> : <div className="grid gap-3">{tasks.map((task) => <Link key={task.id} href={`/agents/${task.id}`} className="group rounded-xl border bg-card p-4 transition-colors hover:bg-muted/40"><div className="flex items-start justify-between gap-4"><div className="min-w-0"><div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground"><Activity className="size-3.5" />{task.agent}<span>·</span>{new Date(task.updatedAt).toLocaleString()}</div><h2 className="truncate font-medium">{task.objective}</h2></div><div className="flex shrink-0 items-center gap-2"><span className="rounded-full bg-muted px-2.5 py-1 text-xs">{task.status.replaceAll("_", " ")}</span><ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-1" /></div></div></Link>)}</div>}
  </main>;
}
