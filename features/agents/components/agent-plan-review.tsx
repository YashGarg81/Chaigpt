"use client";

import Link from "next/link";
import { useState } from "react";
import { Bot, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { createAgentTask } from "../api";

export function AgentPlanReview({ conversationId }: { conversationId: string }) {
  const [open, setOpen] = useState(false);
  const [goal, setGoal] = useState("");
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  async function confirm() {
    const trimmed = goal.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true); setError(null);
    try {
      const result = await createAgentTask({ agent: "autonomous", goal: trimmed, conversationId });
      setCreatedId(result.task.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create agent task");
    } finally { setSubmitting(false); }
  }
  return <>
    <Button type="button" variant="outline" size="sm" className="h-7 rounded-full border-primary/40 bg-accent/50 px-2.5 text-[11px] shadow-sm hover:bg-accent" onClick={() => { setOpen(true); setCreatedId(null); setError(null); }}><Bot className="mr-1.5 size-3.5" />Plan with Agent</Button>
    <Dialog open={open} onOpenChange={setOpen}><DialogContent>
      <DialogHeader><DialogTitle>Plan an agent task</DialogTitle><DialogDescription>Review the objective below before creating a durable task. Nothing executes until you confirm.</DialogDescription></DialogHeader>
      {createdId ? <div className="rounded-lg border bg-muted/30 p-4"><p className="text-sm">Task created and ready in your Agents workspace.</p><Link className="mt-3 inline-flex items-center text-sm font-medium text-primary hover:underline" href={`/agents/${createdId}`} onClick={() => setOpen(false)}>Open task <ExternalLink className="ml-1 size-3.5" /></Link></div> : <><label htmlFor="agent-goal" className="text-sm font-medium">Objective</label><textarea id="agent-goal" value={goal} onChange={(event) => setGoal(event.target.value)} placeholder="Describe the outcome you want the agent to work toward…" className="min-h-28 w-full rounded-lg border bg-background p-3 text-sm outline-none focus:ring-2 focus:ring-ring" /><div className="rounded-lg border p-3 text-sm"><p className="font-medium">Plan preview</p><p className="mt-1 text-muted-foreground">1. Complete and verify the objective</p><p className="mt-2 text-xs text-muted-foreground">Sensitive actions still require exact approval.</p></div>{error && <p role="alert" className="text-sm text-destructive">{error}</p>}</>}
      {!createdId && <DialogFooter><Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button type="button" disabled={!goal.trim() || submitting} onClick={() => void confirm()}>{submitting ? "Creating…" : "Confirm plan"}</Button></DialogFooter>}
    </DialogContent></Dialog>
  </>;
}
