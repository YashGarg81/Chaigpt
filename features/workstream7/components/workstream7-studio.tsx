"use client";

import * as React from "react";
import { sanitizePreviewHtml, sanitizePreviewUrl } from "../preview-sanitizer";
import {
  appendStructuredLog,
  buildCodexProposal,
  type CodexProposal,
  type StructuredTaskLog,
} from "@/features/workstream9/codex-workflow";

interface DocRevision {
  id: string;
  version: number;
  title: string;
  content: string;
  summary?: string | null;
  createdAt: string;
}

interface DocRecord {
  id: string;
  title: string;
  content: string;
  version: number;
  updatedAt: string;
  revisions?: DocRevision[];
}

interface WorkTask {
  id: string;
  agent: string;
  objective: string;
  status: string;
  stepsJson: string;
  createdAt: string;
}

interface PageRecord {
  id: string;
  title: string;
  slug: string;
  content: string;
  updatedAt: string;
}

interface SiteRecord {
  id: string;
  title: string;
  description?: string | null;
  sectionsJson: string;
  navJson: string;
  updatedAt: string;
}

type StudioTab = "documents" | "work" | "pages" | "sites";

export function Workstream7Studio() {
  const [tab, setTab] = React.useState<StudioTab>("documents");
  const [docs, setDocs] = React.useState<DocRecord[]>([]);
  const [docSearch, setDocSearch] = React.useState("");
  const [activeDoc, setActiveDoc] = React.useState<DocRecord | null>(null);
  const [docTitle, setDocTitle] = React.useState("");
  const [docContent, setDocContent] = React.useState("");
  const [saveState, setSaveState] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const [docError, setDocError] = React.useState<string | null>(null);
  const [compareRevId, setCompareRevId] = React.useState<string | null>(null);

  const [tasks, setTasks] = React.useState<WorkTask[]>([]);
  const [workObjective, setWorkObjective] = React.useState("");
  const [workError, setWorkError] = React.useState<string | null>(null);
  const [codexRepo, setCodexRepo] = React.useState("");
  const [codexBranch, setCodexBranch] = React.useState("main");
  const [codexLogs, setCodexLogs] = React.useState<StructuredTaskLog[]>([]);
  const [codexProposal, setCodexProposal] = React.useState<CodexProposal | null>(null);
  const [codexApproval, setCodexApproval] = React.useState<"pending" | "approved" | "rejected">("pending");

  const [pages, setPages] = React.useState<PageRecord[]>([]);
  const [activePage, setActivePage] = React.useState<PageRecord | null>(null);
  const [pageTitle, setPageTitle] = React.useState("");
  const [pageSlug, setPageSlug] = React.useState("");
  const [pageContent, setPageContent] = React.useState("");
  const [showPagePreview, setShowPagePreview] = React.useState(false);

  const [sites, setSites] = React.useState<SiteRecord[]>([]);
  const [activeSite, setActiveSite] = React.useState<SiteRecord | null>(null);
  const [siteTitle, setSiteTitle] = React.useState("");
  const [siteDesc, setSiteDesc] = React.useState("");
  const [siteSectionHeading, setSiteSectionHeading] = React.useState("Overview");
  const [siteSectionBody, setSiteSectionBody] = React.useState("");
  const [showSitePreview, setShowSitePreview] = React.useState(false);
  const [previewMobile, setPreviewMobile] = React.useState(false);

  const loadDocuments = React.useCallback(async (q = "") => {
    const res = await fetch(`/api/documents${q ? `?q=${encodeURIComponent(q)}` : ""}`);
    if (res.ok) {
      const data = await res.json();
      setDocs(data.documents ?? []);
    }
  }, []);

  const loadTasks = React.useCallback(async () => {
    const res = await fetch("/api/tasks");
    if (res.ok) {
      const data = await res.json();
      setTasks(data.tasks ?? []);
    }
  }, []);

  const loadPages = React.useCallback(async () => {
    const res = await fetch("/api/pages");
    if (res.ok) {
      const data = await res.json();
      setPages(data.pages ?? []);
    }
  }, []);

  const loadSites = React.useCallback(async () => {
    const res = await fetch("/api/sites");
    if (res.ok) {
      const data = await res.json();
      setSites(data.sites ?? []);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    void Promise.all([
      fetch("/api/documents").then((r) => (r.ok ? r.json() : null)),
      fetch("/api/tasks").then((r) => (r.ok ? r.json() : null)),
      fetch("/api/pages").then((r) => (r.ok ? r.json() : null)),
      fetch("/api/sites").then((r) => (r.ok ? r.json() : null)),
    ]).then(([d, t, p, s]) => {
      if (!active) return;
      if (d?.documents) setDocs(d.documents);
      if (t?.tasks) setTasks(t.tasks);
      if (p?.pages) setPages(p.pages);
      if (s?.sites) setSites(s.sites);
    });
    return () => {
      active = false;
    };
  }, []);

  async function openDocument(id: string) {
    setDocError(null);
    const res = await fetch(`/api/documents/${id}`);
    if (!res.ok) {
      setDocError("Failed to load document.");
      return;
    }
    const data = await res.json();
    const doc = data.document as DocRecord;
    setActiveDoc(doc);
    setDocTitle(doc.title);
    setDocContent(doc.content);
    setSaveState("idle");
    setCompareRevId(null);
  }

  async function createDocument() {
    setDocError(null);
    const res = await fetch("/api/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Untitled Document", content: "# New Document\n\nStart writing..." }),
    });
    if (!res.ok) {
      setDocError("Could not create document.");
      return;
    }
    const data = await res.json();
    await loadDocuments(docSearch);
    await openDocument(data.document.id);
  }

  const saveDocument = React.useCallback(
    async (createRevision: boolean) => {
      if (!activeDoc) return;
      setSaveState("saving");
      setDocError(null);
      const res = await fetch(`/api/documents/${activeDoc.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: docTitle.trim() || "Untitled Document",
          content: docContent,
          expectedVersion: activeDoc.version,
          createRevision,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setSaveState("error");
        setDocError(err.error ?? "Save failed.");
        return;
      }
      const data = await res.json();
      setActiveDoc((prev) =>
        prev ? { ...prev, ...data.document, revisions: prev.revisions } : data.document
      );
      if (createRevision) {
        await openDocument(activeDoc.id);
      }
      setSaveState("saved");
      await loadDocuments(docSearch);
    },
    [activeDoc, docTitle, docContent, docSearch, loadDocuments]
  );

  React.useEffect(() => {
    if (!activeDoc) return;
    if (docTitle === activeDoc.title && docContent === activeDoc.content) return;
    const timer = setTimeout(() => {
      void saveDocument(false);
    }, 1200);
    return () => clearTimeout(timer);
  }, [activeDoc, docTitle, docContent, saveDocument]);

  async function restoreRevision(revisionId: string) {
    if (!activeDoc) return;
    const res = await fetch(`/api/documents/${activeDoc.id}/revisions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revisionId, expectedVersion: activeDoc.version }),
    });
    if (!res.ok) {
      setDocError("Could not restore revision.");
      return;
    }
    await openDocument(activeDoc.id);
    await loadDocuments(docSearch);
  }

  function exportActiveMarkdown() {
    if (!activeDoc) return;
    const blob = new Blob([`# ${docTitle}\n\n${docContent}`], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(docTitle || "document").replace(/[^a-z0-9-_]+/gi, "-")}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function startWorkRun() {
    if (!workObjective.trim()) return;
    setWorkError(null);
    const res = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        agent: "documents",
        objective: workObjective.trim(),
        stepTitles: ["Analyze objective", "Gather context", "Produce deliverable"],
      }),
    });
    if (!res.ok) {
      setWorkError("Failed to start work run.");
      return;
    }
    setWorkObjective("");
    await loadTasks();
  }

  async function updateWorkRun(id: string, action: "cancel" | "retry" | "complete") {
    await fetch("/api/tasks", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action }),
    });
    await loadTasks();
  }

  async function savePage() {
    const slug = (pageSlug || pageTitle).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") || "page";
    if (activePage) {
      const res = await fetch(`/api/pages/${activePage.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: pageTitle, content: pageContent }),
      });
      if (res.ok) {
        const data = await res.json();
        setActivePage(data.page);
        await loadPages();
      }
      return;
    }
    const res = await fetch("/api/pages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: pageTitle || "New Page", slug, content: pageContent }),
    });
    if (res.ok) {
      const data = await res.json();
      setActivePage(data.page);
      setPageSlug(data.page.slug);
      await loadPages();
    }
  }

  async function saveSite() {
    const sections = [{ id: "main", heading: siteSectionHeading || "Overview", body: siteSectionBody }];
    const nav = [{ label: "Home", href: sanitizePreviewUrl("#main") ?? "#main" }];
    if (activeSite) {
      const res = await fetch(`/api/sites/${activeSite.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: siteTitle, description: siteDesc, sections, nav }),
      });
      if (res.ok) {
        const data = await res.json();
        setActiveSite(data.site);
        await loadSites();
      }
      return;
    }
    const res = await fetch("/api/sites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: siteTitle || "My Site", description: siteDesc, sections, nav }),
    });
    if (res.ok) {
      const data = await res.json();
      setActiveSite(data.site);
      await loadSites();
    }
  }

  const comparedRevision = activeDoc?.revisions?.find((r) => r.id === compareRevId) ?? null;

  return (
    <section id="documents" aria-label="Workstream 7 Studio" className="mt-6 rounded-xl border border-border bg-card p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">Studio: Documents, Work, Pages &amp; Sites</h2>
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Studio sections">
          {(["documents", "work", "pages", "sites"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`rounded-md px-3 py-1 text-xs font-medium capitalize ${
                tab === t ? "bg-primary text-primary-foreground" : "border border-border text-muted-foreground"
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {tab === "documents" && (
        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-2">
            <div className="flex gap-1.5">
              <input
                type="search"
                value={docSearch}
                onChange={(e) => {
                  setDocSearch(e.target.value);
                  void loadDocuments(e.target.value);
                }}
                placeholder="Search documents..."
                className="flex-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs"
              />
              <button
                type="button"
                onClick={() => void createDocument()}
                className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
              >
                New
              </button>
            </div>
            <ul className="space-y-1 max-h-64 overflow-y-auto">
              {docs.length === 0 ? (
                <li className="text-xs text-muted-foreground">No documents yet.</li>
              ) : (
                docs.map((d) => (
                  <li key={d.id}>
                    <button
                      type="button"
                      onClick={() => void openDocument(d.id)}
                      className={`w-full rounded-md border px-2.5 py-1.5 text-left text-xs ${
                        activeDoc?.id === d.id ? "border-primary bg-primary/5" : "border-border"
                      }`}
                    >
                      <div className="font-medium truncate">{d.title}</div>
                      <div className="text-[10px] text-muted-foreground">v{d.version}</div>
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>

          <div className="md:col-span-2 space-y-2">
            {!activeDoc ? (
              <p className="text-xs text-muted-foreground">Select or create a document to edit.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={docTitle}
                    onChange={(e) => setDocTitle(e.target.value)}
                    aria-label="Document title"
                    className="flex-1 rounded-md border border-border bg-background px-2.5 py-1 text-sm font-medium"
                  />
                  <span className="text-[11px] text-muted-foreground">
                    {saveState === "saving"
                      ? "Saving..."
                      : saveState === "saved"
                        ? `Saved v${activeDoc.version}`
                        : saveState === "error"
                          ? "Save error"
                          : `v${activeDoc.version}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => void saveDocument(true)}
                    className="rounded-md border border-border px-2.5 py-1 text-xs font-medium"
                  >
                    Save Snapshot
                  </button>
                  <button
                    type="button"
                    onClick={exportActiveMarkdown}
                    className="rounded-md border border-border px-2.5 py-1 text-xs"
                  >
                    Export MD
                  </button>
                </div>
                {docError && <p className="text-xs text-destructive">{docError}</p>}
                <textarea
                  value={docContent}
                  onChange={(e) => setDocContent(e.target.value)}
                  rows={8}
                  aria-label="Document content"
                  className="w-full rounded-md border border-border bg-background p-2.5 font-mono text-xs"
                />
                <div className="space-y-1.5 border-t border-border pt-2">
                  <h3 className="text-xs font-semibold">Revision History</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {(activeDoc.revisions ?? []).map((r) => (
                      <div key={r.id} className="flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px]">
                        <span>v{r.version}</span>
                        <button
                          type="button"
                          onClick={() => setCompareRevId(compareRevId === r.id ? null : r.id)}
                          className="text-primary hover:underline"
                        >
                          {compareRevId === r.id ? "Hide" : "Compare"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void restoreRevision(r.id)}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          Restore
                        </button>
                      </div>
                    ))}
                  </div>
                  {comparedRevision && (
                    <div className="rounded-md border border-border bg-muted/30 p-2 text-xs">
                      <div className="font-medium">
                        Comparing v{comparedRevision.version} ({comparedRevision.title}) vs Current v{activeDoc.version}
                      </div>
                      <pre className="mt-1 whitespace-pre-wrap text-[11px] text-muted-foreground">
                        {comparedRevision.content}
                      </pre>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {tab === "work" && (
        <div className="space-y-3">
          <div className="flex gap-2">
            <input
              type="text"
              value={workObjective}
              onChange={(e) => setWorkObjective(e.target.value)}
              placeholder="Enter work run objective..."
              className="flex-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs"
            />
            <button
              type="button"
              onClick={() => void startWorkRun()}
              className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground"
            >
              Start Work Run
            </button>
          </div>
          {workError && <p className="text-xs text-destructive">{workError}</p>}
          <div className="rounded-md border border-border bg-muted/20 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold">Codex Read-Only Repository Task</span>
              <span className="rounded bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                Read-Only • Human Approval Required
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={codexRepo}
                onChange={(e) => setCodexRepo(e.target.value)}
                placeholder="owner/repo (e.g. acme/chai-app)"
                className="flex-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs"
              />
              <input
                type="text"
                value={codexBranch}
                onChange={(e) => setCodexBranch(e.target.value)}
                placeholder="branch (e.g. main)"
                className="w-32 rounded-md border border-border bg-background px-2.5 py-1 text-xs"
              />
              <button
                type="button"
                onClick={() => {
                  if (!codexRepo.trim() || !workObjective.trim()) return;
                  const proposal = buildCodexProposal({
                    repoFullName: codexRepo.trim(),
                    branch: codexBranch.trim() || "main",
                    objective: workObjective.trim(),
                  });
                  setCodexProposal(proposal);
                  setCodexApproval("pending");
                  setCodexLogs((prev) =>
                    appendStructuredLog(prev, {
                      level: "info",
                      event: "codex_proposal_generated",
                      message: `Generated read-only diff proposal for ${proposal.repoFullName}@${proposal.branch}`,
                    })
                  );
                }}
                className="rounded-md border border-border px-2.5 py-1 text-xs font-medium"
              >
                Propose Diff
              </button>
            </div>
            {codexProposal && (
              <div className="space-y-2 rounded border border-border bg-background p-2 text-xs">
                <div className="font-medium">
                  Proposed Diff ({codexProposal.repoFullName}@{codexProposal.branch}) — Status: {codexApproval}
                </div>
                <pre className="whitespace-pre-wrap rounded bg-muted/40 p-2 text-[11px] font-mono">
                  {codexProposal.proposedDiff}
                </pre>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setCodexApproval("approved")}
                    className="rounded bg-primary px-2.5 py-1 text-[11px] text-primary-foreground"
                  >
                    Approve Proposal
                  </button>
                  <button
                    type="button"
                    onClick={() => setCodexApproval("rejected")}
                    className="rounded border border-border px-2.5 py-1 text-[11px]"
                  >
                    Reject
                  </button>
                </div>
              </div>
            )}
            {codexLogs.length > 0 && (
              <ul className="space-y-1 text-[11px] text-muted-foreground">
                {codexLogs.map((l, idx) => (
                  <li key={`${l.ts}-${idx}`}>
                    [{l.level}] {l.event}: {l.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <ul className="space-y-2">
            {tasks.length === 0 ? (
              <li className="text-xs text-muted-foreground">No work runs yet.</li>
            ) : (
              tasks.map((t) => (
                <li key={t.id} className="rounded-md border border-border p-2.5 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{t.objective}</span>
                    <span className="rounded bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase">{t.status}</span>
                  </div>
                  <div className="flex gap-2 pt-1">
                    {t.status !== "CANCELLED" && t.status !== "COMPLETED" && (
                      <>
                        <button
                          type="button"
                          onClick={() => void updateWorkRun(t.id, "complete")}
                          className="rounded border border-border px-2 py-0.5 text-[11px]"
                        >
                          Complete
                        </button>
                        <button
                          type="button"
                          onClick={() => void updateWorkRun(t.id, "cancel")}
                          className="rounded border border-border px-2 py-0.5 text-[11px]"
                        >
                          Cancel
                        </button>
                      </>
                    )}
                    {(t.status === "FAILED" || t.status === "CANCELLED") && (
                      <button
                        type="button"
                        onClick={() => void updateWorkRun(t.id, "retry")}
                        className="rounded border border-border px-2 py-0.5 text-[11px]"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                </li>
              ))
            )}
          </ul>
        </div>
      )}

      {tab === "pages" && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={pageTitle}
              onChange={(e) => setPageTitle(e.target.value)}
              placeholder="Page title"
              className="rounded-md border border-border bg-background px-2.5 py-1 text-xs"
            />
            <input
              type="text"
              value={pageSlug}
              onChange={(e) => setPageSlug(e.target.value)}
              placeholder="page-slug"
              className="rounded-md border border-border bg-background px-2.5 py-1 text-xs"
            />
            <button
              type="button"
              onClick={() => void savePage()}
              className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground"
            >
              Save Page
            </button>
            <button
              type="button"
              onClick={() => setShowPagePreview((p) => !p)}
              className="rounded-md border border-border px-3 py-1 text-xs"
            >
              {showPagePreview ? "Hide Preview" : "Local Preview"}
            </button>
          </div>
          <textarea
            value={pageContent}
            onChange={(e) => setPageContent(e.target.value)}
            rows={5}
            placeholder="Page HTML / Markdown content..."
            className="w-full rounded-md border border-border bg-background p-2 text-xs font-mono"
          />
          {showPagePreview && (
            <iframe
              title="Page Local Preview"
              sandbox=""
              srcDoc={`<!doctype html><html><body style="font-family:sans-serif;padding:12px;"><h1>${sanitizePreviewHtml(pageTitle)}</h1><div>${sanitizePreviewHtml(pageContent)}</div></body></html>`}
              className="h-48 w-full rounded-md border border-border bg-white"
            />
          )}
          <div className="flex flex-wrap gap-1.5">
            {pages.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setActivePage(p);
                  setPageTitle(p.title);
                  setPageSlug(p.slug);
                  setPageContent(p.content);
                }}
                className="rounded border border-border px-2 py-1 text-xs"
              >
                {p.title} (/{p.slug})
              </button>
            ))}
          </div>
        </div>
      )}

      {tab === "sites" && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={siteTitle}
              onChange={(e) => setSiteTitle(e.target.value)}
              placeholder="Site title"
              className="rounded-md border border-border bg-background px-2.5 py-1 text-xs"
            />
            <input
              type="text"
              value={siteDesc}
              onChange={(e) => setSiteDesc(e.target.value)}
              placeholder="Site description"
              className="flex-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs"
            />
            <button
              type="button"
              onClick={() => void saveSite()}
              className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground"
            >
              Save Site
            </button>
            <button
              type="button"
              onClick={() => setShowSitePreview((p) => !p)}
              className="rounded-md border border-border px-3 py-1 text-xs"
            >
              {showSitePreview ? "Hide Preview" : "Local Preview"}
            </button>
            {showSitePreview && (
              <button
                type="button"
                onClick={() => setPreviewMobile((m) => !m)}
                className="rounded-md border border-border px-2.5 py-1 text-xs"
              >
                {previewMobile ? "Desktop" : "375px Mobile"}
              </button>
            )}
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            <input
              type="text"
              value={siteSectionHeading}
              onChange={(e) => setSiteSectionHeading(e.target.value)}
              placeholder="Section heading"
              className="rounded-md border border-border bg-background px-2.5 py-1 text-xs"
            />
            <input
              type="text"
              value={siteSectionBody}
              onChange={(e) => setSiteSectionBody(e.target.value)}
              placeholder="Section body"
              className="rounded-md border border-border bg-background px-2.5 py-1 text-xs"
            />
          </div>
          {showSitePreview && (
            <iframe
              title="Site Local Preview"
              sandbox=""
              srcDoc={`<!doctype html><html><body style="font-family:sans-serif;padding:12px;"><header><h1>${sanitizePreviewHtml(siteTitle)}</h1><p>${sanitizePreviewHtml(siteDesc)}</p></header><main><section><h2>${sanitizePreviewHtml(siteSectionHeading)}</h2><p>${sanitizePreviewHtml(siteSectionBody)}</p></section></main></body></html>`}
              className={`h-48 rounded-md border border-border bg-white ${previewMobile ? "w-[375px]" : "w-full"}`}
            />
          )}
          <div className="flex flex-wrap gap-1.5">
            {sites.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setActiveSite(s);
                  setSiteTitle(s.title);
                  setSiteDesc(s.description ?? "");
                }}
                className="rounded border border-border px-2 py-1 text-xs"
              >
                {s.title}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
