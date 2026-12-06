"use client";

import * as React from "react";
import { DownloadIcon, HistoryIcon, ImageIcon, LoaderCircleIcon, RefreshCwIcon, Trash2Icon, WandSparklesIcon } from "lucide-react";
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
import { AttachmentLibrary } from "@/features/attachments/components/attachment-library";

type GenerationKind = "TEXT_TO_IMAGE" | "IMAGE_EDIT" | "BACKGROUND_EDIT" | "VARIATION";
type OutputRecord = {
  id: string;
  mimeType: string;
  sizeBytes: number;
  position: number;
  status: string;
};
type GenerationRecord = {
  id: string;
  kind: GenerationKind;
  status: "QUEUED" | "PROCESSING" | "SUCCEEDED" | "PARTIAL" | "FAILED" | "DELETED";
  prompt: string;
  provider: string;
  model: string;
  size: string;
  quality: string;
  outputFormat: string;
  background: string;
  variationCount: number;
  createdAt: string;
  completedAt: string | null;
  errorCode: string | null;
  sourceAttachmentId: string | null;
  outputs: OutputRecord[];
};

export function ImageStudio() {
  const [tab, setTab] = React.useState<"create" | "history" | "attachments">("create");
  const [kind, setKind] = React.useState<GenerationKind>("TEXT_TO_IMAGE");
  const [prompt, setPrompt] = React.useState("");
  const [size, setSize] = React.useState("1024x1024");
  const [quality, setQuality] = React.useState("medium");
  const [outputFormat, setOutputFormat] = React.useState("png");
  const [background, setBackground] = React.useState("auto");
  const [variationCount, setVariationCount] = React.useState(1);
  const [source, setSource] = React.useState<File | null>(null);
  const [sourceAttachmentId, setSourceAttachmentId] = React.useState<string | null>(null);
  const [generating, setGenerating] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [latest, setLatest] = React.useState<GenerationRecord | null>(null);
  const [history, setHistory] = React.useState<GenerationRecord[]>([]);
  const [historyLoading, setHistoryLoading] = React.useState(false);
  const [historyLoaded, setHistoryLoaded] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<GenerationRecord | null>(null);

  const loadHistory = React.useCallback(async () => {
    setHistoryLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/images/generations", { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Could not load image history.");
      setHistory(Array.isArray(body.generations) ? body.generations as GenerationRecord[] : []);
      setHistoryLoaded(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load image history.");
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  async function generate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setGenerating(true);
    setError(null);
    setLatest(null);
    try {
      const form = new FormData();
      form.set("kind", kind);
      form.set("prompt", prompt);
      form.set("size", size);
      form.set("quality", quality);
      form.set("outputFormat", outputFormat);
      form.set("background", background);
      form.set("variationCount", String(variationCount));
      if (source) form.set("source", source);
      if (sourceAttachmentId) form.set("sourceAttachmentId", sourceAttachmentId);
      const response = await fetch("/api/images/generations", { method: "POST", body: form });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Could not generate images.");
      setLatest(body.generation as GenerationRecord);
      setHistoryLoaded(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not generate images.");
    } finally {
      setGenerating(false);
    }
  }

  async function deleteGeneration() {
    if (!deleteTarget) return;
    setError(null);
    try {
      const response = await fetch(`/api/images/generations/${encodeURIComponent(deleteTarget.id)}`, { method: "DELETE" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Could not delete this generation.");
      setHistory((current) => current.filter((item) => item.id !== deleteTarget.id));
      if (latest?.id === deleteTarget.id) setLatest(null);
      setDeleteTarget(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete this generation.");
    }
  }

  function formatKind(value: GenerationKind) {
    return value === "TEXT_TO_IMAGE" ? "Text"
      : value === "IMAGE_EDIT" ? "Edit"
      : value === "BACKGROUND_EDIT" ? "Background"
      : "Variations";
  }

  function reopenGeneration(item: GenerationRecord) {
    setKind(item.kind);
    setPrompt(item.prompt);
    setSize(item.size);
    setQuality(item.quality);
    setOutputFormat(item.outputFormat);
    setBackground(item.background);
    setVariationCount(item.variationCount);
    setSource(null);
    setSourceAttachmentId(item.sourceAttachmentId);
    setLatest(null);
    setError(null);
    setTab("create");
  }

  const outputUrl = (generationId: string, outputId: string) =>
    `/api/images/generations/${encodeURIComponent(generationId)}/outputs/${encodeURIComponent(outputId)}`;

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6 lg:p-8">
      <WorkspacePageHeader title="Images" description="Generate, edit and revisit images with the existing attachment gallery preserved separately." />

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Image views">
        {([
          ["create", "Create"],
          ["history", "History"],
          ["attachments", "Attachments"],
        ] as const).map(([value, label]) => (
          <Button key={value} type="button" role="tab" aria-selected={tab === value} variant={tab === value ? "default" : "outline"} className="min-h-11" onClick={() => {
            setTab(value);
            if (value === "history" && !historyLoaded) void loadHistory();
          }}>
            {value === "history" ? <HistoryIcon /> : value === "attachments" ? <ImageIcon /> : <WandSparklesIcon />}
            {label}
          </Button>
        ))}
      </div>

      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          {error}
          {tab === "history" ? <Button variant="outline" size="sm" onClick={() => void loadHistory()}><RefreshCwIcon /> Retry</Button> : null}
        </div>
      ) : null}

      {tab === "attachments" ? (
        <AttachmentLibrary imagesOnly />
      ) : tab === "create" ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(18rem,0.75fr)_minmax(0,1.25fr)]">
          <form onSubmit={generate} className="space-y-4 rounded-2xl border border-border bg-card p-4">
            <label className="grid gap-1.5 text-sm font-medium">
              Operation
              <select value={kind} onChange={(event) => setKind(event.target.value as GenerationKind)} className="h-10 rounded-xl border border-border bg-background px-3 text-sm">
                <option value="TEXT_TO_IMAGE">Text to image</option>
                <option value="IMAGE_EDIT">Edit an image</option>
                <option value="BACKGROUND_EDIT">Prompt-based background edit</option>
                <option value="VARIATION">Create variations</option>
              </select>
            </label>
            <p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-muted-foreground">
              Paid image generation is paused until provider pricing and billing limits are verified. History and attachments remain available.
            </p>
            {kind !== "TEXT_TO_IMAGE" ? (
              <label className="grid gap-1.5 text-sm font-medium">
                Source image
                <Input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => {
                  setSource(event.target.files?.[0] ?? null);
                  setSourceAttachmentId(null);
                }} />
              </label>
            ) : null}
            {kind !== "TEXT_TO_IMAGE" && sourceAttachmentId ? (
              <p className="rounded-lg border border-border bg-muted/30 p-2 text-xs text-muted-foreground">
                Reopened source: using your previously selected owned attachment. Uploading a new source replaces it.
              </p>
            ) : null}
            <label className="grid gap-1.5 text-sm font-medium">
              Prompt
              <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} maxLength={2000} required rows={5} placeholder={kind === "TEXT_TO_IMAGE" ? "A cinematic watercolor city at blue hour..." : "Change the background to..."} className="resize-y rounded-xl border border-border bg-background px-3 py-2 text-sm" />
              <span className="text-xs font-normal text-muted-foreground">{prompt.length}/2000</span>
            </label>
            {kind === "BACKGROUND_EDIT" ? (
              <p className="text-xs text-muted-foreground">
                Describe a replacement or transparent background in the prompt. This is prompt-based editing, not deterministic background segmentation.
              </p>
            ) : null}
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1.5 text-sm font-medium">Size<select value={size} onChange={(event) => setSize(event.target.value)} className="h-10 rounded-xl border border-border bg-background px-3 text-sm"><option value="1024x1024">Square</option><option value="1024x1536">Portrait</option><option value="1536x1024">Landscape</option></select></label>
              <label className="grid gap-1.5 text-sm font-medium">Quality<select value={quality} onChange={(event) => setQuality(event.target.value)} className="h-10 rounded-xl border border-border bg-background px-3 text-sm"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
              <label className="grid gap-1.5 text-sm font-medium">Format<select value={outputFormat} onChange={(event) => setOutputFormat(event.target.value)} className="h-10 rounded-xl border border-border bg-background px-3 text-sm"><option value="png">PNG</option><option value="webp">WebP</option></select></label>
              <label className="grid gap-1.5 text-sm font-medium">Variations<select value={variationCount} onChange={(event) => setVariationCount(Number(event.target.value))} className="h-10 rounded-xl border border-border bg-background px-3 text-sm">{[1,2,3,4].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
            </div>
            {kind !== "TEXT_TO_IMAGE" ? <label className="grid gap-1.5 text-sm font-medium">Background<select value={background} onChange={(event) => setBackground(event.target.value)} className="h-10 rounded-xl border border-border bg-background px-3 text-sm"><option value="auto">Automatic</option><option value="opaque">Opaque</option><option value="transparent">Transparent</option></select></label> : null}
            <Button type="submit" disabled={generating || !prompt.trim() || (kind !== "TEXT_TO_IMAGE" && !source && !sourceAttachmentId)} className="w-full">
              {generating ? <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" /> : <WandSparklesIcon />}
              {generating ? "Generating..." : "Generate"}
            </Button>
          </form>

          <section className="min-h-80 rounded-2xl border border-border bg-card p-4" aria-label="Generated results">
            {!latest ? <div className="flex min-h-72 items-center justify-center text-center text-sm text-muted-foreground"><p>Your generated images will appear here.<br />Previously generated images are in History.</p></div> : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-medium">{formatKind(latest.kind)} generation</p><p className="text-xs text-muted-foreground">{latest.model} · {latest.size} · {latest.status}</p></div><Button variant="ghost" size="icon-sm" aria-label="Delete latest generation" onClick={() => setDeleteTarget(latest)}><Trash2Icon /></Button></div>
                <p className="text-sm text-muted-foreground">{latest.prompt}</p>
                <div className={`grid gap-3 ${latest.outputs.length > 1 ? "sm:grid-cols-2" : ""}`}>
                  {latest.outputs.map((output) => (
                    <div key={output.id} className="overflow-hidden rounded-xl border border-border bg-background">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={outputUrl(latest.id, output.id)} alt={`Generated result ${output.position + 1}`} className="max-h-96 w-full object-contain" />
                      <div className="flex justify-end border-t border-border p-2"><a href={outputUrl(latest.id, output.id)} download className="inline-flex h-7 items-center gap-1.5 rounded-2xl border border-border px-3 text-xs font-medium hover:bg-muted"><DownloadIcon /> Download</a></div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      ) : (
        <section className="space-y-4" aria-label="Image generation history">
          {historyLoading ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircleIcon className="size-4 animate-spin motion-reduce:animate-none" /> Loading image history...</p> : null}
          {!historyLoading && history.length === 0 ? <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No image generations yet.</p> : null}
          <div className="grid gap-4 md:grid-cols-2">
            {history.map((item) => (
              <article key={item.id} className="rounded-2xl border border-border bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0"><p className="text-xs text-muted-foreground">{formatKind(item.kind)} · {new Date(item.createdAt).toLocaleString()}</p><p className="mt-1 line-clamp-3 text-sm">{item.prompt}</p></div>
                  <div className="flex shrink-0 gap-1">
                    <Button variant="outline" size="sm" onClick={() => reopenGeneration(item)}>Reopen</Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Delete generation ${item.id}`} onClick={() => setDeleteTarget(item)}><Trash2Icon /></Button>
                  </div>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">{item.model} · {item.size} · {item.status}</p>
                {item.outputs.length > 0 ? <div className="mt-3 grid grid-cols-2 gap-2">{item.outputs.map((output) => (
                  <div key={output.id} className="overflow-hidden rounded-lg border border-border">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={outputUrl(item.id, output.id)} alt={`Previous generated result ${output.position + 1}`} className="h-36 w-full object-contain" />
                    <a href={outputUrl(item.id, output.id)} download className="flex h-8 items-center justify-center gap-1 border-t border-border text-xs hover:bg-muted"><DownloadIcon /> Download</a>
                  </div>
                ))}</div> : null}
                {item.status === "FAILED" ? <p className="mt-3 text-xs text-destructive">{item.errorCode || "Generation failed"}</p> : null}
              </article>
            ))}
          </div>
        </section>
      )}

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete generated images?</AlertDialogTitle><AlertDialogDescription>This removes the generation and all of its stored outputs.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction variant="destructive" onClick={(event) => { event.preventDefault(); void deleteGeneration(); }}>Delete</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
