"use client";

import * as React from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { RefreshCwIcon } from "lucide-react";

export type PreviewRequest = {
  id: string;
  originalName: string;
  mimeType: string;
  fileExtension?: string;
};

interface PreviewPayload {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  fileExtension: string;
  processingStatus: string;
  isImage: boolean;
  text: string | null;
  textTruncated?: boolean;
  extractionError?: string | null;
  downloadUrl: string;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * W4: Owner-scoped attachment preview.
 *
 * Extracted text is rendered as inert text inside `<pre>` — never as HTML — so
 * document content cannot inject markup or scripts. Images are served through
 * the authenticated attachment endpoint.
 */
export function AttachmentPreviewDialog({
  request,
  onOpenChange,
}: {
  request: PreviewRequest | null;
  onOpenChange: (open: boolean) => void;
}) {
  // Results are keyed by attachment id so "loading" is derived during render
  // instead of being set synchronously inside the effect.
  const [result, setResult] = React.useState<
    | { key: string; value: { status: "ready"; data: PreviewPayload } }
    | { key: string; value: { status: "error"; error: string } }
    | null
  >(null);
  const [retryVersion, setRetryVersion] = React.useState(0);

  const requestId = request?.id ?? null;
  const current = requestId && result?.key === requestId ? result.value : null;

  React.useEffect(() => {
    if (!request) return;
    const key = request.id;
    let cancelled = false;

    void (async () => {
      try {
        const res = await fetch(`/api/attachments/${key}?preview=1`);
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(
            body.error ??
              (res.status === 404
                ? "Attachment not found"
                : "Could not load preview")
          );
        }
        const data = (await res.json()) as PreviewPayload;
        if (!cancelled) setResult({ key, value: { status: "ready", data } });
      } catch (error) {
        if (!cancelled) {
          setResult({
            key,
            value: {
              status: "error",
              error:
                error instanceof Error
                  ? error.message
                  : "Could not load preview",
            },
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [request, retryVersion]);

  return (
    <Dialog open={Boolean(request)} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="truncate">
            {request?.originalName ?? "Attachment"}
          </DialogTitle>
          <DialogDescription>
            {current?.status === "ready"
              ? `${formatBytes(current.data.sizeBytes)} · ${current.data.mimeType}`
              : request?.mimeType}
          </DialogDescription>
        </DialogHeader>

        {!current ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Spinner className="size-4" /> Loading preview…
          </div>
        ) : current.status === "error" ? (
          <div role="alert" className="space-y-3 py-4">
            <p className="text-sm text-destructive">{current.error}</p>
            <Button variant="outline" size="sm" onClick={() => { setResult(null); setRetryVersion((value) => value + 1); }}>
              <RefreshCwIcon /> Retry preview
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {current.data.isImage ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={current.data.downloadUrl}
                alt={current.data.originalName}
                className="max-h-80 w-auto rounded-lg border border-border/60 object-contain"
              />
            ) : current.data.text ? (
              <>
                {current.data.textTruncated ? (
                  <p className="text-xs text-muted-foreground">
                    Showing the first 20,000 characters.
                  </p>
                ) : null}
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border/60 bg-muted/30 p-3 text-xs">
                  {current.data.text}
                </pre>
              </>
            ) : (
              <p className="py-2 text-sm text-muted-foreground">
                {current.data.extractionError
                  ? `No text preview: ${current.data.extractionError}. Use Download to open the original file.`
                  : "No text preview is available for this file. Use Download to open the original file."}
              </p>
            )}

            <div className="flex justify-end">
              <a
                href={current.data.downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Download
              </a>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
