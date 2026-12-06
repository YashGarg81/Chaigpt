"use client";

import * as React from "react";
import Image from "next/image";
import {
  AlertCircleIcon,
  CheckIcon,
  FileIcon,
  FileTextIcon,
  ImageIcon,
  LayoutGridIcon,
  ListIcon,
  LoaderCircleIcon,
  Music2Icon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { AttachmentPreviewDialog, type PreviewRequest } from "@/features/attachments/components/attachment-preview";
import { WorkspacePageHeader } from "@/components/ui/workspace-page-header";

type ConversationOption = { id: string; title: string; lastMessageAt: string };
type AttachmentItem = {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  fileExtension: string;
  processingStatus: string;
  messageId: string | null;
  createdAt: string;
};
type Category = "all" | "images" | "documents" | "audio" | "other";

function categoryOf(file: AttachmentItem): Exclude<Category, "all"> {
  if (file.mimeType.startsWith("image/")) return "images";
  if (file.mimeType.startsWith("audio/")) return "audio";
  if (
    file.mimeType.startsWith("text/") ||
    file.mimeType.includes("pdf") ||
    file.mimeType.includes("word") ||
    file.mimeType.includes("spreadsheet") ||
    file.mimeType.includes("presentation")
  ) return "documents";
  return "other";
}

export function filterAttachmentItems(
  files: AttachmentItem[],
  category: Category,
  query: string,
  imagesOnly: boolean
): AttachmentItem[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  return files.filter((file) => {
    if (imagesOnly && categoryOf(file) !== "images") return false;
    if (category !== "all" && categoryOf(file) !== category) return false;
    return !normalizedQuery ||
      file.originalName.toLocaleLowerCase().includes(normalizedQuery) ||
      file.mimeType.toLocaleLowerCase().includes(normalizedQuery);
  });
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AttachmentLibrary({ imagesOnly = false }: { imagesOnly?: boolean }) {
  const [conversations, setConversations] = React.useState<ConversationOption[]>([]);
  const [conversationListTruncated, setConversationListTruncated] = React.useState(false);
  const [selectedConversationId, setSelectedConversationId] = React.useState("");
  const [conversationLoading, setConversationLoading] = React.useState(true);
  const [conversationError, setConversationError] = React.useState<string | null>(null);
  const [files, setFiles] = React.useState<AttachmentItem[]>([]);
  const [truncated, setTruncated] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [retry, setRetry] = React.useState(0);
  const [query, setQuery] = React.useState("");
  const [category, setCategory] = React.useState<Category>(imagesOnly ? "images" : "all");
  const [view, setView] = React.useState<"grid" | "list">("grid");
  const [preview, setPreview] = React.useState<PreviewRequest | null>(null);
  const [deleting, setDeleting] = React.useState<AttachmentItem | null>(null);
  const [deleteBusy, setDeleteBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const loadConversations = React.useCallback(async () => {
    setConversationLoading(true);
    setConversationError(null);
    try {
      const conversationUrl = imagesOnly
        ? "/api/attachments/conversations?imagesOnly=true"
        : "/api/attachments/conversations";
      const response = await fetch(conversationUrl, { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Could not load conversations.");
      const items = Array.isArray(body.conversations) ? body.conversations as ConversationOption[] : [];
      setConversations(items);
      setConversationListTruncated(Boolean(body.truncated));
      setSelectedConversationId((current) => items.some((item) => item.id === current) ? current : "");
    } catch (cause) {
      setConversationError(cause instanceof Error ? cause.message : "Could not load conversations.");
    } finally {
      setConversationLoading(false);
    }
  }, [imagesOnly]);

  React.useEffect(() => {
    const timer = setTimeout(() => { void loadConversations(); }, 0);
    return () => clearTimeout(timer);
  }, [loadConversations]);

  React.useEffect(() => {
    if (!selectedConversationId) {
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(
          `/api/attachments?conversationId=${encodeURIComponent(selectedConversationId)}`,
          { cache: "no-store", signal: controller.signal }
        );
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error ?? "Could not load files.");
        if (!controller.signal.aborted) {
          setFiles(Array.isArray(body.attachments) ? body.attachments as AttachmentItem[] : []);
          setTruncated(Boolean(body.truncated));
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load files.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [selectedConversationId, retry]);

  const visibleFiles = React.useMemo(
    () => filterAttachmentItems(files, category, query, imagesOnly),
    [files, category, query, imagesOnly]
  );

  async function confirmDelete() {
    if (!deleting) return;
    setDeleteBusy(true);
    setActionError(null);
    try {
      const response = await fetch(`/api/attachments/${encodeURIComponent(deleting.id)}`, { method: "DELETE" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Could not delete this file.");
      setFiles((current) => current.filter((item) => item.id !== deleting.id));
      setPreview((current) => current?.id === deleting.id ? null : current);
      setDeleting(null);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Could not delete this file.");
    } finally {
      setDeleteBusy(false);
    }
  }

  const pageTitle = imagesOnly ? "Images" : "Library";
  const description = imagesOnly
    ? "Browse image attachments from a conversation you own. Open Create or History for generated images."
    : "Browse files attached to a conversation you own, or open the document workspace for your saved documents.";

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6 lg:p-8">
      <WorkspacePageHeader
        title={pageTitle}
        description={description}
        actions={!imagesOnly ? <a href="/dashboard" className="text-sm font-medium text-primary underline-offset-4 hover:underline">Open document workspace</a> : undefined}
      />

      <section className="space-y-4" aria-label={`${pageTitle} from conversations`}>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(14rem,20rem)] sm:items-end">
          <label className="grid gap-1.5 text-sm font-medium">
            Choose one of your conversations
            <select
              value={selectedConversationId}
              onChange={(event) => {
                setFiles([]);
                setTruncated(false);
                setError(null);
                setLoading(Boolean(event.target.value));
                setSelectedConversationId(event.target.value);
              }}
              disabled={conversationLoading || conversations.length === 0}
              className="h-10 rounded-xl border border-border bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">Select a conversation</option>
              {conversations.map((conversation) => (
                <option key={conversation.id} value={conversation.id}>{conversation.title || "Untitled conversation"}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Search files
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by filename or type" disabled={!selectedConversationId} />
          </label>
        </div>

        {conversationLoading ? <p role="status" className="text-sm text-muted-foreground">Loading your conversations...</p> : null}
        {conversationError ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertCircleIcon className="size-4" /> {conversationError}
            <Button variant="outline" size="sm" onClick={() => void loadConversations()}><RefreshCwIcon /> Retry</Button>
          </div>
        ) : null}
        {!conversationLoading && !conversationError && conversations.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">
            {imagesOnly
              ? "No owned conversations with image attachments are available yet."
              : "No owned conversations with attachments are available yet."}
          </p>
        ) : null}
        {conversationListTruncated ? <p className="text-xs text-muted-foreground">Only the 500 most recently active conversations with attachments are listed here.</p> : null}

        {selectedConversationId ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-3">
              {imagesOnly ? (
                <p className="text-sm text-muted-foreground">Images are loaded only for the selected conversation.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter files by type">
                  {(["all", "images", "documents", "audio", "other"] as const).map((value) => (
                    <button key={value} type="button" aria-pressed={category === value} onClick={() => setCategory(value)} className={`rounded-full px-3 py-1.5 text-xs capitalize ${category === value ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground"}`}>
                      {value}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex gap-1" role="group" aria-label="File view">
                <Button variant={view === "grid" ? "secondary" : "ghost"} size="icon-sm" aria-label="Grid view" aria-pressed={view === "grid"} onClick={() => setView("grid")}><LayoutGridIcon /></Button>
                <Button variant={view === "list" ? "secondary" : "ghost"} size="icon-sm" aria-label="List view" aria-pressed={view === "list"} onClick={() => setView("list")}><ListIcon /></Button>
              </div>
            </div>

            {loading ? <div role="status" className="flex items-center gap-2 py-10 text-sm text-muted-foreground"><LoaderCircleIcon className="size-4 animate-spin motion-reduce:animate-none" /> Loading attachments...</div> : null}
            {error ? <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}<Button variant="outline" size="sm" onClick={() => { setError(null); setLoading(true); setRetry((value) => value + 1); }}><RefreshCwIcon /> Retry</Button></div> : null}
            {actionError ? <p role="alert" className="text-sm text-destructive">{actionError}</p> : null}
            {!loading && !error && files.length === 0 ? <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No attachments in this conversation yet.</p> : null}
            {!loading && !error && files.length > 0 && visibleFiles.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                {imagesOnly && !query.trim() && !files.some((file) => categoryOf(file) === "images")
                  ? "No images are attached to this conversation yet."
                  : query.trim()
                    ? "No files match this search."
                    : "No files match this filter."}
              </p>
            ) : null}
            {truncated && files.length > 0 ? <p className="text-xs text-muted-foreground">The attachment list reached its per-conversation limit; older items may not appear.</p> : null}

            {visibleFiles.length > 0 ? (
              <ul className={view === "grid" ? "grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" : "space-y-2"}>
                {visibleFiles.map((file) => {
                  const isImage = categoryOf(file) === "images";
                  const Icon = isImage ? ImageIcon : categoryOf(file) === "documents" ? FileTextIcon : categoryOf(file) === "audio" ? Music2Icon : FileIcon;
                  return (
                    <li key={file.id} className={view === "grid" ? "min-w-0 overflow-hidden rounded-2xl border border-border bg-card" : "flex min-w-0 items-center gap-3 rounded-xl border border-border bg-card p-2.5"}>
                      <button type="button" onClick={() => setPreview({ id: file.id, originalName: file.originalName, mimeType: file.mimeType, fileExtension: file.fileExtension })} className={view === "grid" ? "block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" : "flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"} aria-label={`Open ${file.originalName}`}>
                        {view === "grid" ? (
                          <div className="flex aspect-4/3 items-center justify-center overflow-hidden bg-muted/40">
                            {isImage ? <Image src={`/api/attachments/${encodeURIComponent(file.id)}`} alt={file.originalName} width={480} height={360} unoptimized className="h-full w-full object-cover" /> : <Icon className="size-10 text-muted-foreground" />}
                          </div>
                        ) : (
                          <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted/50">
                            {isImage ? <Image src={`/api/attachments/${encodeURIComponent(file.id)}`} alt="" width={40} height={40} unoptimized className="h-full w-full object-cover" /> : <Icon className="size-5 text-muted-foreground" />}
                          </span>
                        )}
                        <span className={view === "grid" ? "block min-w-0 p-3" : "min-w-0 flex-1 py-1"}>
                          <span className="block truncate text-sm font-medium">{file.originalName}</span>
                          <span className="mt-1 block truncate text-xs text-muted-foreground">{file.mimeType} · {formatSize(file.sizeBytes)}</span>
                          <span className="mt-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground"><CheckIcon className="size-3" /> {file.processingStatus.toLowerCase().replaceAll("_", " ")}</span>
                        </span>
                      </button>
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Delete ${file.originalName}`} disabled={deleteBusy} onClick={() => { setActionError(null); setDeleting(file); }}><Trash2Icon className="text-muted-foreground" /></Button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </>
        ) : !conversationLoading && conversations.length > 0 ? (
          <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Select a conversation to browse its {imagesOnly ? "image attachments" : "files"}.</p>
        ) : null}
      </section>

      <AttachmentPreviewDialog request={preview} onOpenChange={(open) => { if (!open) setPreview(null); }} />
      <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open && !deleteBusy) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this attachment?</AlertDialogTitle>
            <AlertDialogDescription>This removes “{deleting?.originalName}” from its conversation. This action cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={deleteBusy} onClick={(event) => { event.preventDefault(); void confirmDelete(); }}>{deleteBusy ? "Deleting..." : "Delete attachment"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
