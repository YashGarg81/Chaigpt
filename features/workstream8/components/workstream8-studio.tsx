"use client";

import * as React from "react";
import { WORKSTREAM8_SELECTABLE_TOOLS } from "@/features/workstream8/tool-names";
import { IntegrationsView } from "@/features/integrations/components/integrations-view";

interface AssistantVersion {
  id: string;
  version: number;
  name: string;
  description: string;
  instructions: string;
  modelId?: string | null;
  responseStyle: string;
  allowedTools: string[];
  createdAt: string;
}

interface AssistantRecord {
  id: string;
  name: string;
  description: string;
  instructions: string;
  modelId?: string | null;
  responseStyle: string;
  startersJson: string;
  allowedTools: string[];
  version: number;
  publishedVersionId?: string | null;
  archivedAt?: string | null;
  versions?: AssistantVersion[];
}

export function Workstream8Studio() {
  const [section, setSection] = React.useState<"assistants" | "integrations">("assistants");
  const [showArchived, setShowArchived] = React.useState(false);
  const [assistants, setAssistants] = React.useState<AssistantRecord[]>([]);
  const [active, setActive] = React.useState<AssistantRecord | null>(null);

  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [instructions, setInstructions] = React.useState("");
  const [modelId, setModelId] = React.useState("");
  const [responseStyle, setResponseStyle] = React.useState<"balanced" | "concise" | "detailed" | "creative">("balanced");
  const [allowedTools, setAllowedTools] = React.useState<string[]>([]);
  const [compareVersionId, setCompareVersionId] = React.useState<string | null>(null);
  const [statusMsg, setStatusMsg] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const loadAssistants = React.useCallback(async (archived = showArchived) => {
    const res = await fetch(`/api/assistants${archived ? "?archived=true" : ""}`);
    if (res.ok) {
      const data = await res.json();
      setAssistants(data.assistants ?? []);
    }
  }, [showArchived]);

  React.useEffect(() => {
    let mounted = true;
    void fetch("/api/assistants").then((r) => (r.ok ? r.json() : null)).then((a) => {
      if (!mounted) return;
      if (a?.assistants) setAssistants(a.assistants);
    });
    return () => {
      mounted = false;
    };
  }, []);

  async function openAssistant(id: string) {
    setErrorMsg(null);
    const res = await fetch(`/api/assistants/${id}`);
    if (!res.ok) {
      setErrorMsg("Failed to load assistant.");
      return;
    }
    const data = await res.json();
    const a = data.assistant as AssistantRecord;
    setActive(a);
    setName(a.name);
    setDescription(a.description);
    setInstructions(a.instructions);
    setModelId(a.modelId ?? "");
    setResponseStyle((a.responseStyle as typeof responseStyle) || "balanced");
    setAllowedTools(a.allowedTools ?? []);
    setCompareVersionId(null);
  }

  async function createAssistant() {
    setErrorMsg(null);
    setStatusMsg(null);
    const res = await fetch("/api/assistants", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "New Custom Assistant",
        description: "Draft assistant",
        instructions: "Be helpful and concise.",
        allowedTools: ["web_search"],
      }),
    });
    if (!res.ok) {
      setErrorMsg("Could not create assistant.");
      return;
    }
    const data = await res.json();
    await loadAssistants();
    await openAssistant(data.assistant.id);
    setStatusMsg("Created draft assistant.");
  }

  async function saveDraft() {
    if (!active) return;
    setErrorMsg(null);
    setStatusMsg(null);
    const res = await fetch(`/api/assistants/${active.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: name.trim() || "Untitled Assistant",
        description,
        instructions,
        modelId: modelId.trim() || null,
        responseStyle,
        allowedTools,
      }),
    });
    if (!res.ok) {
      setErrorMsg("Failed to save draft.");
      return;
    }
    await openAssistant(active.id);
    await loadAssistants();
    setStatusMsg("Draft saved.");
  }

  async function publishVersion() {
    if (!active) return;
    setErrorMsg(null);
    const res = await fetch(`/api/assistants/${active.id}/versions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "publish" }),
    });
    if (!res.ok) {
      setErrorMsg("Failed to publish version.");
      return;
    }
    await openAssistant(active.id);
    await loadAssistants();
    setStatusMsg("Published new immutable version.");
  }

  async function restoreVersion(versionId: string) {
    if (!active) return;
    const res = await fetch(`/api/assistants/${active.id}/versions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "restore", versionId }),
    });
    if (!res.ok) {
      setErrorMsg("Failed to restore version.");
      return;
    }
    await openAssistant(active.id);
    setStatusMsg("Restored version into draft.");
  }

  async function runAssistantAction(action: "duplicate" | "archive" | "restore") {
    if (!active) return;
    const res = await fetch(`/api/assistants/${active.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    if (res.ok) {
      const data = await res.json();
      await loadAssistants();
      await openAssistant(data.assistant.id);
      setStatusMsg(`Assistant ${action}d.`);
    }
  }

  async function deleteAssistant() {
    if (!active) return;
    if (typeof window !== "undefined" && !window.confirm(`Delete assistant "${active.name}"?`)) return;
    const res = await fetch(`/api/assistants/${active.id}`, { method: "DELETE" });
    if (res.ok) {
      setActive(null);
      await loadAssistants();
      setStatusMsg("Assistant deleted.");
    }
  }

  const compared = active?.versions?.find((v) => v.id === compareVersionId) ?? null;

  return (
    <section aria-label="Custom Assistants and Integrations" className="mt-6 rounded-xl border border-border bg-card p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">Custom Assistants &amp; Integrations</h2>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setStatusMsg(null);
              setSection("assistants");
            }}
            className={`rounded-md px-3 py-1 text-xs font-medium ${
              section === "assistants" ? "bg-primary text-primary-foreground" : "border border-border text-muted-foreground"
            }`}
          >
            Assistants
          </button>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setStatusMsg(null);
              setSection("integrations");
            }}
            className={`rounded-md px-3 py-1 text-xs font-medium ${
              section === "integrations" ? "bg-primary text-primary-foreground" : "border border-border text-muted-foreground"
            }`}
          >
            Integrations
          </button>
        </div>
      </div>

      {statusMsg && <p className="text-xs text-emerald-600">{statusMsg}</p>}
      {errorMsg && <p className="text-xs text-destructive">{errorMsg}</p>}

      {section === "assistants" && (
        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = !showArchived;
                  setShowArchived(next);
                  void loadAssistants(next);
                }}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                {showArchived ? "Showing All (incl. Archived)" : "Show Archived"}
              </button>
              <button
                type="button"
                onClick={() => void createAssistant()}
                className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
              >
                Create Assistant
              </button>
            </div>
            <ul className="space-y-1 max-h-64 overflow-y-auto">
              {assistants.length === 0 ? (
                <li className="text-xs text-muted-foreground">No custom assistants yet.</li>
              ) : (
                assistants.map((a) => (
                  <li key={a.id}>
                    <button
                      type="button"
                      onClick={() => void openAssistant(a.id)}
                      className={`w-full rounded-md border px-2.5 py-1.5 text-left text-xs ${
                        active?.id === a.id ? "border-primary bg-primary/5" : "border-border"
                      }`}
                    >
                      <div className="font-medium truncate">{a.name}</div>
                      <div className="text-[10px] text-muted-foreground">
                        v{a.version} {a.publishedVersionId ? "• Published" : "• Draft"} {a.archivedAt ? "• Archived" : ""}
                      </div>
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>

          <div className="md:col-span-2 space-y-3">
            {!active ? (
              <p className="text-xs text-muted-foreground">Select or create an assistant to configure.</p>
            ) : (
              <>
                <div className="grid gap-2 md:grid-cols-2">
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Assistant name"
                    className="rounded-md border border-border bg-background px-2.5 py-1 text-xs"
                  />
                  <input
                    type="text"
                    value={modelId}
                    onChange={(e) => setModelId(e.target.value)}
                    placeholder="Model ID (optional, e.g. openrouter/free)"
                    className="rounded-md border border-border bg-background px-2.5 py-1 text-xs"
                  />
                </div>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Description"
                  className="w-full rounded-md border border-border bg-background px-2.5 py-1 text-xs"
                />
                <textarea
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  rows={4}
                  placeholder="System instructions (untrusted data; cannot override platform security)"
                  className="w-full rounded-md border border-border bg-background p-2 text-xs font-mono"
                />
                <div className="space-y-1">
                  <span className="text-xs font-medium">Allowed Tools ({allowedTools.length})</span>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto rounded border border-border p-2">
                    {WORKSTREAM8_SELECTABLE_TOOLS.map((tool) => {
                      const checked = allowedTools.includes(tool);
                      return (
                        <label key={tool} className="flex items-center gap-1 text-[11px]">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setAllowedTools((prev) =>
                                checked ? prev.filter((t) => t !== tool) : [...prev, tool]
                              )
                            }
                          />
                          {tool}
                        </label>
                      );
                    })}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => void saveDraft()}
                    className="rounded-md border border-border px-2.5 py-1 text-xs font-medium"
                  >
                    Save Draft
                  </button>
                  <button
                    type="button"
                    onClick={() => void publishVersion()}
                    className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
                  >
                    Publish Version
                  </button>
                  <button
                    type="button"
                    onClick={() => void runAssistantAction("duplicate")}
                    className="rounded-md border border-border px-2.5 py-1 text-xs"
                  >
                    Duplicate
                  </button>
                  <button
                    type="button"
                    onClick={() => void runAssistantAction(active.archivedAt ? "restore" : "archive")}
                    className="rounded-md border border-border px-2.5 py-1 text-xs"
                  >
                    {active.archivedAt ? "Restore" : "Archive"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteAssistant()}
                    className="rounded-md border border-destructive/40 px-2.5 py-1 text-xs text-destructive"
                  >
                    Delete
                  </button>
                </div>

                <div className="border-t border-border pt-2 space-y-1.5">
                  <h3 className="text-xs font-semibold">Version History</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {(active.versions ?? []).map((v) => (
                      <div key={v.id} className="flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px]">
                        <span>v{v.version}</span>
                        <button
                          type="button"
                          onClick={() => setCompareVersionId(compareVersionId === v.id ? null : v.id)}
                          className="text-primary hover:underline"
                        >
                          {compareVersionId === v.id ? "Hide" : "Compare"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void restoreVersion(v.id)}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          Restore Draft
                        </button>
                      </div>
                    ))}
                  </div>
                  {compared && (
                    <div className="rounded border border-border bg-muted/30 p-2 text-xs">
                      <div className="font-medium">
                        Published v{compared.version}: {compared.name} ({compared.allowedTools.length} tools)
                      </div>
                      <pre className="mt-1 whitespace-pre-wrap text-[11px] text-muted-foreground">
                        {compared.instructions}
                      </pre>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {section === "integrations" && <IntegrationsView embedded />}
    </section>
  );
}
