"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, CheckCircle2, Circle, Clock3, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAgentApprovals, useAgentApprovalDecision, useAgentEvents, useAgentSteps, useAgentTask, useAgentTaskAction } from "../hooks/use-agents";

function StepIcon({ status }: { status: string }) {
  if (status === "completed") return <CheckCircle2 className="size-4 text-emerald-500" />;
  if (["failed", "cancelled", "blocked"].includes(status)) return <XCircle className="size-4 text-destructive" />;
  if (status === "in_progress") return <Clock3 className="size-4 text-primary" />;
  return <Circle className="size-4 text-muted-foreground" />;
}

export function AgentTaskDetail({ id }: { id: string }) {
  const [editedArgs, setEditedArgs] = useState<Record<string, string>>({});
  const task = useAgentTask(id);
  const steps = useAgentSteps(id);
  const approvals = useAgentApprovals(id);
  const events = useAgentEvents(id, task.data?.status);
  const action = useAgentTaskAction();
  const decision = useAgentApprovalDecision();
  if (task.isLoading) return <main className="p-8 text-sm text-muted-foreground">Loading task…</main>;
  if (task.isError || !task.data) return <main className="p-8"><p className="text-destructive">Task not found or unavailable.</p><Link href="/agents" className="mt-4 inline-block text-sm underline">Back to Agents</Link></main>;
  const current = task.data;
  const canPause = ["READY", "RUNNING", "WAITING_FOR_APPROVAL"].includes(current.status);
  const canResume = current.status === "PAUSED";
  const canCancel = !["COMPLETED", "FAILED", "CANCELLED"].includes(current.status);
  return <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 md:p-8">
    <Link href="/agents" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" />Agents</Link>
    <header className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-sm text-muted-foreground">{current.agent}</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">{current.objective}</h1><span className="mt-3 inline-flex rounded-full bg-muted px-3 py-1 text-xs">{current.status.replaceAll("_", " ")}</span></div><div className="flex gap-2">{canPause && <Button variant="outline" onClick={() => action.mutate({ id, action: "pause" })}>Pause</Button>}{canResume && <Button variant="outline" onClick={() => action.mutate({ id, action: "resume" })}>Resume</Button>}{canCancel && <Button variant="destructive" onClick={() => action.mutate({ id, action: "cancel" })}>Cancel</Button>}</div></header>
    <div className="grid gap-6 lg:grid-cols-[1.1fr_.9fr]">
      <section className="rounded-xl border bg-card p-5"><h2 className="mb-4 font-medium">Execution steps</h2><div className="space-y-4">{(steps.data?.steps ?? current.steps).map((step) => <div key={step.id} className="flex gap-3"><StepIcon status={step.status} /><div className="min-w-0"><p className="font-medium">{step.title}</p><p className="text-sm text-muted-foreground">{step.description}</p>{step.errorCode && <p className="mt-1 text-xs text-destructive">{step.errorCode}</p>}</div></div>)}</div></section>
      <section className="rounded-xl border bg-card p-5"><h2 className="mb-4 font-medium">Approvals</h2>{(approvals.data?.approvals ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No approval requests.</p> : <div className="space-y-3">{approvals.data?.approvals.map((approval) => <div key={approval.id} className="rounded-lg border p-3"><div className="flex items-center justify-between gap-2"><p className="font-medium">{approval.toolName}</p><span className="text-xs text-muted-foreground">{approval.status}</span></div><p className="mt-1 text-sm text-muted-foreground">{approval.actionType}{approval.target ? ` · ${approval.target}` : ""}</p>{approval.status === "pending" && <div className="mt-3 space-y-2"><textarea className="min-h-16 w-full rounded-md border bg-background p-2 text-xs font-mono" aria-label={`Edited arguments for ${approval.toolName}`} placeholder="Optional JSON arguments for approve with edits" value={editedArgs[approval.id] ?? ""} onChange={(event) => setEditedArgs((current) => ({ ...current, [approval.id]: event.target.value }))} /><div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => decision.mutate({ taskId: id, approvalId: approval.id, decision: "approved" })}>Approve</Button><Button size="sm" onClick={() => { try { const value = editedArgs[approval.id]?.trim(); if (!value) return; decision.mutate({ taskId: id, approvalId: approval.id, decision: "approved_with_edits", editedArgs: JSON.parse(value) }); } catch { /* Server performs authoritative validation. */ } }}>Approve with edits</Button><Button size="sm" variant="outline" onClick={() => decision.mutate({ taskId: id, approvalId: approval.id, decision: "rejected" })}>Reject</Button></div></div>}</div>)}</div>}</section>
    </div>
    <section className="rounded-xl border bg-card p-5"><h2 className="mb-4 font-medium">Timeline</h2>{events.data?.events.length ? <ol className="space-y-3">{events.data.events.map((event) => <li key={event.sequence} className="flex gap-3 text-sm"><span className="mt-0.5 font-mono text-xs text-muted-foreground">#{event.sequence}</span><div><p className="font-medium">{event.type.replaceAll(".", " · ")}</p><p className="text-xs text-muted-foreground">{new Date(event.createdAt).toLocaleString()}</p></div></li>)}</ol> : <p className="text-sm text-muted-foreground">No execution events yet.</p>}</section>
  </main>;
}
