"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, Info } from "lucide-react";
import { toast } from "sonner";
import type { ContextStatusSummary } from "../utils/context-monitoring";

interface ContextStatusBannerProps {
  conversationId: string;
  activeModel: string;
  messageCount: number;
  shared?: boolean;
  full?: boolean;
  nearLimit?: boolean;
}

export function ContextStatusBanner({
  conversationId,
  activeModel,
  messageCount,
  shared = false,
  full = false,
  nearLimit = false,
}: ContextStatusBannerProps) {
  const router = useRouter();
  const [status, setStatus] = useState<ContextStatusSummary | null>(null);
  const [isContinuing, setIsContinuing] = useState(false);

  useEffect(() => {
    if (!conversationId) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch(
          `/api/conversations/${encodeURIComponent(conversationId)}/context?model=${encodeURIComponent(activeModel)}`
        );
        if (!res.ok || !active) return;
        const data = (await res.json()) as ContextStatusSummary;
        if (active) setStatus(data);
      } catch {
        // non-blocking
      }
    })();
    return () => {
      active = false;
    };
  }, [conversationId, activeModel, messageCount]);

  async function handleContinue() {
    if (isContinuing) return;
    setIsContinuing(true);
    try {
      const res = await fetch(
        `/api/conversations/${encodeURIComponent(conversationId)}/continue`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            clientRequestId: `continue_${conversationId}_${messageCount}`,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok || !data.conversationId) {
        toast.error(data.error || "Failed to continue conversation");
        return;
      }
      toast.success("Continued conversation with trusted summary");
      router.push(`/c/${data.conversationId}`);
    } catch {
      toast.error("Network error while continuing conversation");
    } finally {
      setIsContinuing(false);
    }
  }

  if (!status && !full) return null;
  const level = full ? "exhausted" : status?.level;

  const isWarning = level !== "normal";
  const canContinue = Boolean(status?.canFitNextRequest) && isWarning;
  const toneClass =
    level === "exhausted"
      ? "border-destructive/40 bg-destructive/10 text-destructive"
      : level === "high"
        ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400"
        : level === "approaching"
          ? "border-amber-500/30 bg-amber-500/5 text-amber-600 dark:text-amber-400"
          : "border-border/60 bg-muted/30 text-muted-foreground";

  return (
    <div
      role="status"
      aria-live="polite"
      className={`mx-auto mb-2 flex w-full max-w-3xl flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs ${toneClass}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        {isWarning ? (
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        )}
        <span>
          {isWarning && <strong>{level === "exhausted" ? "Context window full. " : "Context window nearly full. "}</strong>}
          {full ? "Start a summarized conversation or choose a model with more context." : status?.warningMessage ?? (nearLimit ? "The selected model context is approaching capacity." : null) ??
            (status && `Context: ${status.utilizationPercent}% (${status.usedInputTokens.toLocaleString()} / ${status.maxInputTokens.toLocaleString()} tokens${status.isEstimated ? ", est." : ""})`)}
        </span>
      </div>
      {status?.canFitNextRequest && isWarning && <p className="w-full">You can continue here while the next prompt fits.</p>}
      {canContinue && shared && <p className="w-full">The new conversation keeps the same owner and current participant roles.</p>}
      <div className="flex shrink-0 items-center gap-2">
        {canContinue && (
          <button
            type="button"
            disabled={isContinuing}
            onClick={() => void handleContinue()}
            className="inline-flex items-center gap-1 rounded border border-current/30 px-2 py-0.5 text-[11px] font-medium hover:bg-background/40 disabled:opacity-50"
          >
            <span>{isContinuing ? "Continuing..." : "Start a new chat with an automatic summary"}</span>
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </button>
        )}
        {status && <span className="font-mono text-[11px]">{status.utilizationPercent}%</span>}
      </div>
    </div>
  );
}
