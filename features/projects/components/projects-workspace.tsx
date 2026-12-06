"use client";

import { useEffect, useState } from "react";

type Project = { id: string; name: string; description?: string | null; goals?: string | null; status?: string; conversations: Array<{ id: string; title: string }> };
type Activity = { id: string; type: string; createdAt: string; payload: unknown };

export function ProjectsWorkspace() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [loading, setLoading] = useState(true);
  async function load() { const response = await fetch("/api/projects", { cache: "no-store" }); if (response.ok) { const data = await response.json() as { projects: Project[]; activity: Activity[] }; setProjects(data.projects); setActivity(data.activity); } setLoading(false); }
  // The project list is an external server snapshot; load it once on mount.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, []);
  async function createProject(event: React.FormEvent) { event.preventDefault(); if (!name.trim()) return; const response = await fetch("/api/projects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, description }) }); if (response.ok) { setName(""); setDescription(""); await load(); } }
  return <main className="mx-auto w-full max-w-6xl space-y-8 p-6 md:p-10">
    <header><p className="text-sm text-muted-foreground">Personal workspace</p><h1 className="text-3xl font-semibold tracking-tight">Projects</h1><p className="mt-2 max-w-2xl text-sm text-muted-foreground">Projects keep conversations, goals, activity, and future memory in one owner-scoped workspace.</p></header>
    <form onSubmit={(event) => void createProject(event)} className="grid gap-3 rounded-2xl border bg-card p-5 md:grid-cols-[1fr_2fr_auto]"><input aria-label="Project name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Project name" className="rounded-lg border bg-background px-3 py-2" /><input aria-label="Project description" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Description (optional)" className="rounded-lg border bg-background px-3 py-2" /><button className="rounded-lg bg-primary px-4 py-2 text-primary-foreground" type="submit">Create project</button></form>
    {loading ? <p className="text-sm text-muted-foreground">Loading projects…</p> : projects.length === 0 ? <div className="rounded-2xl border border-dashed p-10 text-center text-sm text-muted-foreground">No projects yet. Create one to start organizing your work.</div> : <section className="grid gap-4 md:grid-cols-2">{projects.map((project) => <article key={project.id} className="rounded-2xl border bg-card p-5"><div className="flex items-start justify-between gap-3"><h2 className="font-medium">{project.name}</h2><span className="rounded-full bg-muted px-2 py-1 text-xs">{project.status ?? "active"}</span></div>{project.description ? <p className="mt-2 text-sm text-muted-foreground">{project.description}</p> : null}<p className="mt-4 text-xs text-muted-foreground">{project.conversations.length} conversation(s)</p></article>)}</section>}
    {activity.length ? <section><h2 className="mb-3 text-lg font-medium">Recent activity</h2><div className="space-y-2">{activity.map((event) => <div key={event.id} className="rounded-lg border px-3 py-2 text-sm"><span>{event.type.replaceAll("_", " ").toLowerCase()}</span><span className="ml-2 text-xs text-muted-foreground">{new Date(event.createdAt).toLocaleString()}</span></div>)}</div></section> : null}
  </main>;
}
