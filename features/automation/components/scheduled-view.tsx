"use client";

import * as React from "react";
import { CalendarClockIcon, LoaderCircleIcon, PencilIcon, PlusIcon, RefreshCwIcon, Trash2Icon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WorkspacePageHeader } from "@/components/ui/workspace-page-header";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type ScheduleRecord = {
  id: string;
  name: string;
  schedule: string;
  timezone: string;
  enabled: boolean;
  objective?: string;
  lastRunKey?: string | null;
  agent?: string; model?: string | null; outputMode?: string;
};

export function ScheduledView({ embedded = false }: { embedded?: boolean }) {
  const [schedules, setSchedules] = React.useState<ScheduleRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [mutatingId, setMutatingId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [name, setName] = React.useState("");
  const [schedule, setSchedule] = React.useState("");
  const [timezone, setTimezone] = React.useState("UTC");
  const [prompt, setPrompt] = React.useState("");
  const [agent, setAgent] = React.useState("scheduled-agent");
  const [model, setModel] = React.useState("");
  const [outputMode, setOutputMode] = React.useState("new_chat");
  const [deleteTarget, setDeleteTarget] = React.useState<ScheduleRecord | null>(null);
  const [editTarget, setEditTarget] = React.useState<ScheduleRecord | null>(null);
  const [statusFilter, setStatusFilter] = React.useState<"all" | "enabled" | "paused">("all");
  const [runTarget, setRunTarget] = React.useState<string | null>(null);
  const [history, setHistory] = React.useState<Record<string, Array<{ id: string; occurrenceAt: string; status: string; lastError: string | null }>>>({});
  const [health, setHealth] = React.useState<{ active: boolean; ageSeconds: number | null }>({ active: false, ageSeconds: null });
  const [preview, setPreview] = React.useState<{ nextRunAt: string | null; nextRuns?: string[]; error?: string }>({ nextRunAt: null });
  const timezones = React.useMemo(() => typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : ["UTC", "Asia/Calcutta", "America/New_York", "Europe/London"], []);

  const loadSchedules = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/automations", { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Could not load saved schedules.");
      setSchedules(Array.isArray(body.schedules) ? body.schedules as ScheduleRecord[] : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load saved schedules.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    const timer = setTimeout(() => { void loadSchedules(); }, 0);
    return () => clearTimeout(timer);
  }, [loadSchedules]);

  React.useEffect(() => {
    const refresh = async () => { const response = await fetch("/api/schedules/health", { cache: "no-store" }); const body = await response.json().catch(() => ({})); if (response.ok) setHealth(body.scheduler ?? { active: false, ageSeconds: null }); };
    void refresh(); const timer = setInterval(() => void refresh(), 30_000); return () => clearInterval(timer);
  }, []);

  React.useEffect(() => {
    if (!schedule.trim() || !timezone.trim()) { const timer = setTimeout(() => setPreview({ nextRunAt: null }), 0); return () => clearTimeout(timer); }
    const timer = setTimeout(async () => {
      const candidate = schedules.find((item) => item.id === editTarget?.id);
      const endpoint = candidate ? `/api/automations/${candidate.id}/preview` : `/api/automations/draft/preview? schedule=${encodeURIComponent(schedule)}&timezone=${encodeURIComponent(timezone)}`.replace("? ", "?");
      const response = await fetch(endpoint, { cache: "no-store" }); const body = await response.json().catch(() => ({}));
      setPreview(response.ok ? { nextRunAt: body.nextRunAt, nextRuns: body.nextRuns } : { nextRunAt: null, error: body.error ?? "Invalid schedule or timezone" });
    }, 250);
    return () => clearTimeout(timer);
  }, [schedule, timezone, editTarget?.id, schedules]);

  async function createSchedule(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const editing = Boolean(editTarget);
      const response = await fetch("/api/automations", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing ? { id: editTarget?.id, name, schedule, timezone, prompt, agent, model: model || undefined, outputMode } : { name, schedule, timezone, prompt, agent, model: model || undefined, outputMode }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? (editing ? "Could not update this schedule." : "Could not save this schedule."));
      setName("");
      setSchedule("");
      setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
      setPrompt("");
      setEditTarget(null);
      setMessage(editing ? "Schedule configuration updated." : "Schedule configuration saved.");
      await loadSchedules();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this schedule.");
    } finally {
      setSaving(false);
    }
  }

  function startEdit(item: ScheduleRecord) {
    setEditTarget(item);
    setName(item.name);
    setSchedule(item.schedule);
    setTimezone(item.timezone);
    setPrompt(item.objective ?? "");
    setAgent(item.agent ?? "scheduled-agent"); setModel(item.model ?? ""); setOutputMode(item.outputMode ?? "new_chat");
    setError(null);
    setMessage(null);
  }

  function cancelEdit() {
    setEditTarget(null);
    setName("");
    setSchedule("");
    setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    setPrompt("");
  }

  async function toggleSchedule(item: ScheduleRecord) {
    setMutatingId(item.id);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/automations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, enabled: !item.enabled }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Could not update this schedule.");
      setSchedules((current) => current.map((scheduleItem) => scheduleItem.id === item.id ? body.schedule : scheduleItem));
      setMessage(body.schedule.enabled ? "Schedule configuration enabled." : "Schedule configuration paused.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update this schedule.");
    } finally {
      setMutatingId(null);
    }
  }

  async function runNow(item: ScheduleRecord) {
    setRunTarget(item.id); setError(null); setMessage(null);
    try {
      const response = await fetch(`/api/automations/${item.id}/run-now`, { method: "POST" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Could not start this schedule.");
      setMessage("Run queued. The protected worker will execute it.");
      await loadHistory(item.id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not start this schedule."); }
    finally { setRunTarget(null); }
  }

  async function loadHistory(id: string) {
    const response = await fetch(`/api/automations/${id}/runs?limit=5`, { cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    if (response.ok) setHistory((current) => ({ ...current, [id]: body.runs ?? [] }));
  }

  async function deleteSchedule() {
    if (!deleteTarget) return;
    setMutatingId(deleteTarget.id);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch(`/api/automations?id=${encodeURIComponent(deleteTarget.id)}`, { method: "DELETE" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Could not delete this schedule.");
      setSchedules((current) => current.filter((item) => item.id !== deleteTarget.id));
      setMessage("Schedule configuration deleted.");
      setDeleteTarget(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete this schedule.");
    } finally {
      setMutatingId(null);
    }
  }

  const content = (
    <div className="space-y-6">
      <div className={`rounded-xl border p-4 text-sm ${health.active ? "border-emerald-500/30 bg-emerald-500/5" : "border-amber-500/30 bg-amber-500/5"}`}>
        <h2 className="font-medium">Scheduled agent runs</h2>
        <p className="mt-1 text-muted-foreground">{health.active ? `Scheduler active · last check ${health.ageSeconds ?? 0}s ago` : <>Scheduler worker is not running. Start it with <code className="font-mono">npm run worker</code>.</>}</p>
      </div>

      <form onSubmit={(event) => void createSchedule(event)} className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="grid gap-1.5 text-sm font-medium">Name<Input className="h-10" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required placeholder="Daily research summary" /></label>
        <label className="grid gap-1.5 text-sm font-medium lg:col-span-1">Schedule string<div className="flex h-10"><Input className="h-10 rounded-r-none" value={schedule} onChange={(event) => setSchedule(event.target.value)} maxLength={60} required placeholder="0 9 * * *" /><select className="h-10 max-w-24 rounded-r-md border border-l-0 bg-background px-1 text-xs" aria-label="Cron preset" defaultValue="" onChange={(event) => { if (event.target.value) setSchedule(event.target.value); }}><option value="">Preset</option><option value="0 9 * * *">Daily 9 AM</option><option value="0 9 * * 1-5">Weekdays</option><option value="0 9 * * 1">Monday</option><option value="0 * * * *">Hourly</option></select></div>{preview.error ? <span className="text-xs text-destructive">{preview.error}</span> : preview.nextRuns?.length ? <div className="space-y-0.5 text-xs text-muted-foreground">{preview.nextRuns.slice(0, 5).map((run) => <div key={run}>{new Date(run).toLocaleString([], { timeZone: timezone })}</div>)}</div> : null}</label>
        <label className="grid gap-1.5 text-sm font-medium">IANA timezone<select value={timezone} onChange={(event) => setTimezone(event.target.value)} required className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="">Select timezone</option>{timezones.map((zone) => <option key={zone} value={zone}>{zone}</option>)}</select></label>
        <label className="grid gap-1.5 text-sm font-medium sm:col-span-2 lg:col-span-3">Prompt<textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} maxLength={10_000} required rows={3} className="min-h-24 rounded-md border border-input bg-background px-3 py-2 text-sm" placeholder="Summarize my unread research notes" /></label>
        <label className="grid gap-1.5 text-sm font-medium">Agent<select value={agent} onChange={(event) => setAgent(event.target.value)} className="h-10 rounded-md border bg-background px-3"><option value="scheduled-agent">Scheduled agent</option></select></label>
        <label className="grid gap-1.5 text-sm font-medium">Model<Input value={model} onChange={(event) => setModel(event.target.value)} placeholder="Default model" /></label>
        <label className="grid gap-1.5 text-sm font-medium">Output<select value={outputMode} onChange={(event) => setOutputMode(event.target.value)} className="h-10 rounded-md border bg-background px-3"><option value="new_chat">New chat</option><option value="append_to_chat">Append to existing chat</option></select></label>
        <div className="flex items-end gap-2"><Button type="submit" disabled={saving || !name.trim() || !schedule.trim() || !timezone.trim() || !prompt.trim()}>{editTarget ? <PencilIcon /> : <PlusIcon />} {saving ? "Saving..." : editTarget ? "Update schedule" : "Save schedule"}</Button>{editTarget ? <Button type="button" variant="ghost" size="icon-sm" aria-label="Cancel schedule edit" onClick={cancelEdit}><XIcon /></Button> : null}</div>
        <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-4">Five fields: minute hour day-of-month month day-of-week. Example: <span className="font-mono">0 9 * * *</span> runs every day at 9:00 in the selected timezone.</p>
      </form>

      {error ? <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}<Button variant="outline" size="sm" onClick={() => void loadSchedules()}><RefreshCwIcon /> Retry</Button></div> : null}
      {message ? <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{message}</p> : null}
      {loading ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircleIcon className="size-4 animate-spin motion-reduce:animate-none" /> Loading saved schedules...</p> : null}
      {!loading && !error && schedules.length === 0 ? <div className="rounded-2xl border border-dashed border-border p-8 text-center"><CalendarClockIcon className="mx-auto size-7 text-muted-foreground" /><p className="mt-3 text-sm font-medium">No saved schedules</p><p className="mt-1 text-sm text-muted-foreground">Create a configuration above. It will remain saved until you change or delete it.</p></div> : null}
      {!loading && schedules.length > 0 ? (
        <div className="flex flex-wrap gap-2" aria-label="Filter schedules">
          {(["all", "enabled", "paused"] as const).map((filter) => (
            <Button key={filter} type="button" size="sm" variant={statusFilter === filter ? "default" : "outline"} onClick={() => setStatusFilter(filter)}>
              {filter === "all" ? "All" : filter === "enabled" ? "Enabled" : "Paused"}
            </Button>
          ))}
        </div>
      ) : null}
      {!loading && schedules.length > 0 && schedules.filter((item) => statusFilter === "all" || (statusFilter === "enabled" ? item.enabled : !item.enabled)).length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center"><p className="text-sm font-medium">No {statusFilter} schedules</p><p className="mt-1 text-sm text-muted-foreground">Choose another filter or create a configuration.</p></div>
      ) : null}
      {!loading && schedules.length > 0 ? (
        <ul className="space-y-3">
          {schedules.filter((item) => statusFilter === "all" || (statusFilter === "enabled" ? item.enabled : !item.enabled)).map((item) => (
            <li key={item.id} className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><h3 className="truncate font-medium">{item.name}</h3><span className={`rounded-full px-2 py-0.5 text-xs ${item.enabled ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>{item.enabled ? "Enabled configuration" : "Paused configuration"}</span></div>
                <p className="mt-1 break-all font-mono text-sm text-foreground">{item.schedule}</p>
                <p className="mt-1 text-xs text-muted-foreground">Timezone: {item.timezone} · {item.lastRunKey ? `Last occurrence: ${item.lastRunKey}` : "No run recorded yet"}</p>
                {item.objective ? <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{item.objective}</p> : null}
              </div>
              <div className="flex shrink-0 gap-2">
                <Button type="button" variant="outline" size="sm" disabled={!item.enabled || runTarget === item.id} onClick={() => void runNow(item)}>{runTarget === item.id ? "Starting..." : "Run now"}</Button>
                <Button type="button" variant="outline" size="sm" disabled={mutatingId === item.id} onClick={() => void toggleSchedule(item)}>{item.enabled ? "Pause" : "Enable"}</Button>
                <Button type="button" variant="outline" size="icon-sm" aria-label={`Edit schedule ${item.name}`} disabled={mutatingId === item.id} onClick={() => startEdit(item)}><PencilIcon /></Button>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Delete schedule ${item.name}`} disabled={mutatingId === item.id} onClick={() => setDeleteTarget(item)}><Trash2Icon /></Button>
              </div>
              {history[item.id]?.length ? <div className="basis-full border-t pt-2 text-xs text-muted-foreground">{history[item.id].map((run) => <div key={run.id} className="flex justify-between gap-2"><span>{new Date(run.occurrenceAt).toLocaleString()}</span><span>{run.status}</span></div>)}</div> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );

  const deleteDialog = (
    <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open && !mutatingId) setDeleteTarget(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Delete schedule configuration?</AlertDialogTitle><AlertDialogDescription>This removes the selected schedule. This app does not keep execution history.</AlertDialogDescription></AlertDialogHeader>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={Boolean(mutatingId)}>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={Boolean(mutatingId)} onClick={(event) => { event.preventDefault(); void deleteSchedule(); }}>{mutatingId ? "Deleting..." : "Delete schedule"}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return embedded ? <>{content}{deleteDialog}</> : (
    <main className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6 lg:p-8">
      <WorkspacePageHeader title="Scheduled" description="Manage saved schedule configurations using the current automation API." />
      {content}
      {deleteDialog}
    </main>
  );
}
