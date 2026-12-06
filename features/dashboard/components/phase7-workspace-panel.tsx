"use client";

import { useCallback, useEffect, useState } from "react";
import { ScheduledView } from "@/features/automation/components/scheduled-view";
import { IntegrationsView } from "@/features/integrations/components/integrations-view";

type TabKey = "memory" | "projects" | "tasks" | "automations" | "knowledge" | "workspaces" | "integrations" | "quality";

export function Phase7WorkspacePanel() {
  const [activeTab, setActiveTab] = useState<TabKey>("memory");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [items, setItems] = useState<Record<string, unknown>[]>([]);
  const [inputText, setInputText] = useState("");
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(() =>
    typeof window !== "undefined" ? window.localStorage.getItem("chaigpt_active_workspace_id") : null
  );
  const [memberUserId, setMemberUserId] = useState("");
  const [memberRole, setMemberRole] = useState<"viewer" | "editor">("viewer");

  const loadTab = useCallback(async (tab: TabKey) => {
    setLoading(true);
    setError(null);
    try {
      const endpointMap: Record<TabKey, string> = {
        memory: "/api/memory",
        projects: "/api/projects",
        tasks: "/api/tasks",
        automations: "/api/automations",
        knowledge: "/api/knowledge?q=",
        workspaces: "/api/workspaces",
        integrations: "/api/integrations",
        quality: "/api/quality",
      };
      const res = await fetch(endpointMap[tab]);
      if (!res.ok) {
        throw new Error(`Failed to load ${tab} (${res.status})`);
      }
      const data = await res.json();
      const list =
        data.memories ??
        data.projects ??
        data.tasks ??
        data.schedules ??
        data.edges ??
        data.workspaces ??
        data.connections ??
        data.evaluations ??
        [];
      setItems(Array.isArray(list) ? list : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load data");
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (activeTab === "automations" || activeTab === "integrations") {
      return () => { cancelled = true; };
    }
    const endpointMap: Record<TabKey, string> = {
      memory: "/api/memory",
      projects: "/api/projects",
      tasks: "/api/tasks",
      automations: "/api/automations",
      knowledge: "/api/knowledge?q=",
      workspaces: "/api/workspaces",
      integrations: "/api/integrations",
      quality: "/api/quality",
    };
    fetch(endpointMap[activeTab])
      .then(async (res) => {
        if (!res.ok) throw new Error(`Failed to load ${activeTab} (${res.status})`);
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        const list =
          data.memories ??
          data.projects ??
          data.tasks ??
          data.schedules ??
          data.edges ??
          data.workspaces ??
          data.connections ??
          data.evaluations ??
          [];
        setItems(Array.isArray(list) ? list : []);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load data");
        setItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  async function handleQuickCreate() {
    const trimmed = inputText.trim();
    if (!trimmed) {
      setError("Please enter a value before submitting.");
      return;
    }
    setError(null);
    setStatusMessage(null);
    try {
      let res: Response;
      if (activeTab === "memory") {
        res = await fetch("/api/memory", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ category: "preferences", content: trimmed }),
        });
      } else if (activeTab === "projects") {
        res = await fetch("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: trimmed }),
        });
      } else if (activeTab === "tasks") {
        res = await fetch("/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            agent: "research",
            objective: trimmed,
            stepTitles: ["Analyze objective", "Execute and verify"],
          }),
        });
      } else if (activeTab === "workspaces") {
        res = await fetch("/api/workspaces", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: trimmed }),
        });
      } else {
        return;
      }

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `Request failed (${res.status})`);
      }
      setInputText("");
      setStatusMessage(`Saved to ${activeTab}.`);
      await loadTab(activeTab);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    }
  }

  async function handleDeleteMemory(id: string) {
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/memory?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`Delete failed (${res.status})`);
      setStatusMessage("Memory deleted.");
      await loadTab("memory");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    }
  }

  async function handleEditMemory(id: string, currentContent: string) {
    const next = typeof window !== "undefined" ? window.prompt("Edit memory:", currentContent) : null;
    if (!next || !next.trim()) return;
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/memory", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, content: next.trim() }),
      });
      if (!res.ok) throw new Error(`Update failed (${res.status})`);
      setStatusMessage("Memory updated.");
      await loadTab("memory");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
    }
  }

  function selectWorkspace(workspaceId: string) {
    setActiveWorkspaceId(workspaceId);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("chaigpt_active_workspace_id", workspaceId);
    }
    setStatusMessage("Active workspace updated.");
  }

  async function handleWorkspaceMemberAction(
    workspaceId: string,
    action: "invite" | "change_role" | "revoke",
    targetUserId: string,
    role?: "viewer" | "editor"
  ) {
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/workspaces", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId, action, targetUserId, role }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
      setMemberUserId("");
      setStatusMessage(`Workspace ${action} succeeded.`);
      await loadTab("workspaces");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Workspace update failed");
    }
  }

  const tabs: { key: TabKey; label: string }[] = [
    { key: "memory", label: "Memory" },
    { key: "projects", label: "Projects" },
    { key: "tasks", label: "Tasks" },
    { key: "automations", label: "Automations" },
    { key: "knowledge", label: "Knowledge" },
    { key: "workspaces", label: "Workspaces" },
    { key: "integrations", label: "Integrations" },
    { key: "quality", label: "Quality" },
  ];

  const canQuickCreate =
    activeTab === "memory" ||
    activeTab === "projects" ||
    activeTab === "tasks" ||
    activeTab === "workspaces";

  return (
    <section className="rounded-xl border border-border bg-card p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-foreground">Intelligence &amp; Workspace Hub</h2>
          <p className="text-xs text-muted-foreground">
            Manage persistent memory, agent tasks, automations, knowledge, workspaces, integrations, and quality.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                setError(null);
                setStatusMessage(null);
                setActiveTab(tab.key);
              }}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                activeTab === tab.key
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {canQuickCreate && (
        <div className="flex gap-2">
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder={`Add new ${activeTab} entry...`}
            className="flex-1 rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground"
          />
          <button
            type="button"
            onClick={() => void handleQuickCreate()}
            className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
          >
            Add
          </button>
        </div>
      )}

      {error && <p className="text-xs text-destructive">{error}</p>}
      {statusMessage && <p className="text-xs text-emerald-600">{statusMessage}</p>}

      {activeTab === "automations" ? (
        <ScheduledView embedded />
      ) : activeTab === "integrations" ? (
        <IntegrationsView embedded />
      ) : loading ? (
        <p className="text-xs text-muted-foreground">Loading {activeTab}...</p>
      ) : items.length === 0 ? (
        <p className="text-xs text-muted-foreground">No {activeTab} records yet.</p>
      ) : (
        <ul className="space-y-2 max-h-64 overflow-y-auto">
          {items.map((item, idx) => (
            <li
              key={String(item.id ?? idx)}
              className="rounded-md border border-border/60 bg-background/60 p-2.5 text-xs text-foreground"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {String(
                    item.content ??
                      item.objective ??
                      item.name ??
                      item.provider ??
                      (item.sourceEntity ? `${item.sourceEntity} → ${item.relation} → ${item.targetEntity}` : null) ??
                      (typeof item.passed === "boolean"
                        ? `Evaluation: ${item.passed ? "Passed" : "Flagged"} (${item.latencyMs}ms)`
                        : JSON.stringify(item))
                  )}
                </span>
                {activeTab === "memory" && typeof item.id === "string" && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleEditMemory(String(item.id), String(item.content ?? ""))}
                      className="rounded border border-border px-2 py-0.5 text-[11px] hover:bg-muted"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteMemory(String(item.id))}
                      className="rounded border border-destructive/40 px-2 py-0.5 text-[11px] text-destructive hover:bg-destructive/10"
                    >
                      Delete
                    </button>
                  </div>
                )}
                {activeTab === "workspaces" && typeof item.id === "string" && (
                  <button
                    type="button"
                    onClick={() => selectWorkspace(String(item.id))}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                      activeWorkspaceId === item.id
                        ? "bg-primary text-primary-foreground"
                        : "border border-border text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {activeWorkspaceId === item.id ? "Active" : "Switch"}
                  </button>
                )}
              </div>
              {activeTab === "workspaces" && typeof item.id === "string" && activeWorkspaceId === item.id && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-border/50 pt-2">
                  <input
                    type="text"
                    value={memberUserId}
                    onChange={(e) => setMemberUserId(e.target.value)}
                    placeholder="Member userId..."
                    className="rounded border border-border bg-background px-2 py-0.5 text-[11px]"
                  />
                  <select
                    value={memberRole}
                    onChange={(e) => setMemberRole(e.target.value as "viewer" | "editor")}
                    className="rounded border border-border bg-background px-1.5 py-0.5 text-[11px]"
                  >
                    <option value="viewer">viewer</option>
                    <option value="editor">editor</option>
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      void handleWorkspaceMemberAction(String(item.id), "invite", memberUserId.trim(), memberRole)
                    }
                    className="rounded border border-border px-2 py-0.5 text-[11px] hover:bg-muted"
                  >
                    Invite
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleWorkspaceMemberAction(String(item.id), "change_role", memberUserId.trim(), memberRole)
                    }
                    className="rounded border border-border px-2 py-0.5 text-[11px] hover:bg-muted"
                  >
                    Change Role
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleWorkspaceMemberAction(String(item.id), "revoke", memberUserId.trim())
                    }
                    className="rounded border border-destructive/40 px-2 py-0.5 text-[11px] text-destructive hover:bg-destructive/10"
                  >
                    Revoke
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
