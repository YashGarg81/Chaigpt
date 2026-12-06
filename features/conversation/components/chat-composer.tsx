"use client";

import * as React from "react";
import {
  ArrowUpIcon,
  BrainIcon,
  FileTextIcon,
  ImageIcon,
  MicIcon,
  PaperclipIcon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { VoiceConversationDialog } from "@/features/voice/components/voice-conversation-dialog";
import {
  getGeolocationErrorMessage,
  getGeolocationPermissionState,
  requestsCurrentLocation,
  type LocationPermissionState,
} from "@/features/maps/utils/user-location";

export type PendingAttachment = {
  localId: string;
  id?: string;
  name: string;
  sizeBytes: number;
  mimeType: string;
  status: "uploading" | "ready" | "error";
  error?: string;
  previewUrl?: string;
  /** W4: kept so a failed upload can be retried without re-picking the file. */
  file?: File;
};

export type SentAttachmentMeta = {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  fileExtension: string;
};

type PendingLocationSubmission = {
  content: string;
  attachmentIds: string[];
  attachmentsMeta: SentAttachmentMeta[];
  clearComposer: boolean;
};

type ChatComposerProps = {
  conversationId?: string;
  onSend: (
    content: string,
    attachmentIds: string[],
    attachmentsMeta: SentAttachmentMeta[]
  ) => Promise<void | false | string> | void | false | string;
  onStop?: () => void;
  onActivity?: () => void;
  allowPrivateInputs?: boolean;
  isSending?: boolean;
  lastAssistantText?: string;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
  deepResearchEnabled?: boolean;
  onDeepResearchToggle?: () => void;
  deepResearchDepth?: "quick" | "standard" | "deep";
  onDeepResearchDepthChange?: (depth: "quick" | "standard" | "deep") => void;
  activeModel?: string;
  onOpenModelControls?: () => void;
};

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Message input form with attachment upload, drag-and-drop, send & stop controls.
 * Enter sends; Shift+Enter inserts a newline.
 */
export function ChatComposer({
  conversationId,
  onSend,
  onStop,
  onActivity,
  allowPrivateInputs = true,
  isSending = false,
  lastAssistantText,
  placeholder = "Message ChaiGPT…",
  className,
  autoFocus = false,
  deepResearchEnabled = false,
  onDeepResearchToggle,
  deepResearchDepth = "standard",
  onDeepResearchDepthChange,
  activeModel,
  onOpenModelControls,
}: ChatComposerProps) {
  const [value, setValue] = React.useState("");
  const [attachments, setAttachments] = React.useState<PendingAttachment[]>([]);
  const [isDragging, setIsDragging] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [locationConsentOpen, setLocationConsentOpen] = React.useState(false);
  const [locationPermissionState, setLocationPermissionState] =
    React.useState<LocationPermissionState>("unknown");
  const [pendingLocationSubmission, setPendingLocationSubmission] =
    React.useState<PendingLocationSubmission | null>(null);
  const [isCheckingLocationPermission, setIsCheckingLocationPermission] =
    React.useState(false);
  const [locationPermissionCheckError, setLocationPermissionCheckError] =
    React.useState<string | null>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [voiceOpen, setVoiceOpen] = React.useState(false);

  React.useEffect(() => {
    if (autoFocus) {
      textareaRef.current?.focus();
    }
  }, [autoFocus]);

  async function uploadOne(file: File, localId: string) {
    if (!conversationId) return;

    setAttachments((prev) =>
      prev.map((a) =>
        a.localId === localId
          ? { ...a, status: "uploading", error: undefined }
          : a
      )
    );

    try {
      const form = new FormData();
      form.append("conversationId", conversationId);
      form.append("file", file);

      const res = await fetch("/api/attachments/upload", {
        method: "POST",
        body: form,
      });
      const data = (await res.json()) as {
        id?: string;
        mimeType?: string;
        error?: string;
      };

      if (!res.ok || !data.id) {
        throw new Error(data.error || "Upload failed");
      }

      setAttachments((prev) =>
        prev.map((a) =>
          a.localId === localId
            ? {
                ...a,
                id: data.id,
                mimeType: data.mimeType || a.mimeType,
                status: "ready",
                error: undefined,
              }
            : a
        )
      );
    } catch (err) {
      setAttachments((prev) =>
        prev.map((a) =>
          a.localId === localId
            ? {
                ...a,
                status: "error",
                error: err instanceof Error ? err.message : "Upload failed",
              }
            : a
        )
      );
    }
  }

  async function uploadFiles(files: FileList | File[]) {
    if (!allowPrivateInputs) return;
    if (!conversationId) return;
    const list = Array.from(files).slice(0, 5 - attachments.length);

    for (const file of list) {
      const localId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const isImg = file.type.startsWith("image/");
      const previewUrl = isImg ? URL.createObjectURL(file) : undefined;

      setAttachments((prev) => [
        ...prev,
        {
          localId,
          name: file.name,
          sizeBytes: file.size,
          mimeType: file.type,
          status: "uploading",
          previewUrl,
          file,
        },
      ]);

      await uploadOne(file, localId);
    }
  }

  /** W4: retries a failed upload in place. Server-side checksum dedupe keeps
   * retries from creating duplicate attachments. */
  function retryAttachment(item: PendingAttachment) {
    if (!item.file) return;
    void uploadOne(item.file, item.localId);
  }

  function removeAttachment(item: PendingAttachment) {
    if (item.previewUrl) {
      URL.revokeObjectURL(item.previewUrl);
    }
    setAttachments((prev) => prev.filter((a) => a.localId !== item.localId));
    if (item.id) {
      void fetch(`/api/attachments/${item.id}`, { method: "DELETE" });
    }
  }

  const isUploading = attachments.some((a) => a.status === "uploading");
  const readyAttachments = attachments.filter(
    (a) => a.status === "ready" && a.id
  );
  const readyIds = readyAttachments.map((a) => a.id as string);
  const readyMeta: SentAttachmentMeta[] = readyAttachments.map((a) => ({
    id: a.id as string,
    originalName: a.name,
    mimeType: a.mimeType,
    sizeBytes: a.sizeBytes,
    fileExtension: a.name.split(".").pop()?.toLowerCase() || "bin",
  }));

  async function submitMessage(
    content: string,
    attachmentIds: string[],
    attachmentsMeta: SentAttachmentMeta[],
    clearComposer: boolean
  ) {
    setIsSubmitting(true);
    try {
      const result = await onSend(content, attachmentIds, attachmentsMeta);
      if (result !== false && typeof result !== "string" && clearComposer) {
        setSubmitError(null);
        setValue("");
        setAttachments([]);
      }
      return result;
    } finally {
      setIsSubmitting(false);
      textareaRef.current?.focus();
    }
  }

  async function requestSend(
    content: string,
    attachmentIds: string[],
    attachmentsMeta: SentAttachmentMeta[],
    clearComposer: boolean
  ) {
    if (!allowPrivateInputs || !requestsCurrentLocation(content)) {
      return submitMessage(
        content,
        attachmentIds,
        attachmentsMeta,
        clearComposer
      );
    }

    setIsCheckingLocationPermission(true);
    setLocationPermissionCheckError(null);
    try {
      const permissionState = await getGeolocationPermissionState();
      setLocationPermissionState(permissionState);
      setPendingLocationSubmission({
        content,
        attachmentIds,
        attachmentsMeta,
        clearComposer,
      });
      setLocationConsentOpen(true);
      return false;
    } catch (error) {
      return error instanceof Error
        ? `Unable to check location permission: ${error.message}`
        : "Unable to check location permission. Try again or specify an area.";
    } finally {
      setIsCheckingLocationPermission(false);
    }
  }

  async function refreshLocationPermission() {
    setIsCheckingLocationPermission(true);
    setLocationPermissionCheckError(null);
    try {
      setLocationPermissionState(await getGeolocationPermissionState());
    } catch (error) {
      setLocationPermissionCheckError(
        error instanceof Error
          ? error.message
          : "Unable to check location permission."
      );
    } finally {
      setIsCheckingLocationPermission(false);
    }
  }

  async function confirmLocationSubmission() {
    const pending = pendingLocationSubmission;
    if (!pending || isSubmitting) return;

    setLocationConsentOpen(false);
    setPendingLocationSubmission(null);
    const result = await submitMessage(
      pending.content,
      pending.attachmentIds,
      pending.attachmentsMeta,
      pending.clearComposer
    );
    if (typeof result === "string") setSubmitError(result);
  }

  /** Submits the current message when the form is submitted or Enter is pressed. */
  async function handleSubmit(event?: React.FormEvent) {
    event?.preventDefault();
    const content = value.trim();
    if (
      !content ||
      isSending ||
      isUploading ||
      isSubmitting ||
      isCheckingLocationPermission ||
      locationConsentOpen
    ) {
      return;
    }

    const idsToSend = [...readyIds];
    const metaToSend = [...readyMeta];
    const result = await requestSend(content, idsToSend, metaToSend, true);
    if (typeof result === "string") setSubmitError(result);
  }

  /** Handles keyboard shortcuts — Enter to send, Shift+Enter for a new line. */
  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void handleSubmit();
    }
  }

  const canSend =
    value.trim().length > 0 &&
    !isSending &&
    !isUploading &&
    !isSubmitting &&
    !isCheckingLocationPermission &&
    !locationConsentOpen;

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer.files?.length) {
          void uploadFiles(e.dataTransfer.files);
        }
      }}
      className={cn(
        "mx-auto w-full max-w-[920px] px-4 pb-4 md:px-8",
        className
      )}
    >
      {submitError ? (
        <p
          role="alert"
          className="mb-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
        >
          {submitError}
        </p>
      ) : null}
      {attachments.length > 0 ? (
        <div className="mb-2 flex flex-wrap gap-2">
          {attachments.map((att) => (
            <div
              key={att.localId}
              className={cn(
                "flex max-w-60 items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs",
                att.status === "error"
                  ? "border-destructive/50 bg-destructive/10 text-destructive"
                  : "border-border/70 bg-card/80 text-foreground"
              )}
            >
              {att.previewUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={att.previewUrl}
                  alt={att.name}
                  className="size-7 rounded object-cover"
                />
              ) : att.mimeType.startsWith("image/") ? (
                <ImageIcon className="size-4 shrink-0" />
              ) : (
                <FileTextIcon className="size-4 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{att.name}</p>
                <p className="text-[11px] text-muted-foreground">
                  {att.status === "uploading"
                    ? "Uploading…"
                    : att.status === "error"
                      ? att.error
                      : formatBytes(att.sizeBytes)}
                </p>
              </div>
              {att.status === "uploading" ? (
                <Spinner className="size-3.5" />
              ) : (
                <>
                  {att.status === "error" && att.file ? (
                    <button
                      type="button"
                      onClick={() => retryAttachment(att)}
                      aria-label={`Retry ${att.name}`}
                      title="Retry upload"
                      className="rounded p-0.5 text-primary hover:text-primary/80"
                    >
                      <RefreshCwIcon className="size-3.5" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => removeAttachment(att)}
                    aria-label={`Remove ${att.name}`}
                    className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
      ) : null}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".pdf,.docx,.txt,.csv,.png,.jpg,.jpeg,.webp"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void uploadFiles(e.target.files);
            e.target.value = "";
          }
        }}
      />

      <InputGroup
        className={cn(
          "h-auto min-h-14 rounded-3xl border-border/80 bg-card shadow-[var(--shadow-soft)] transition-[box-shadow,border-color] focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-ring/30",
          isDragging && "ring-2 ring-primary"
        )}
      >
        {onDeepResearchToggle ? (
            <InputGroupAddon align="inline-start" className="absolute bottom-2 left-3 z-10 !m-0 p-0">
            <InputGroupButton
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={onDeepResearchToggle}
              className={cn("h-10 min-w-10 gap-2 rounded-full px-3.5 text-sm font-medium", deepResearchEnabled && "bg-primary/10 text-primary")}
              aria-pressed={deepResearchEnabled}
              aria-label={`Think${deepResearchEnabled ? " enabled" : " disabled"}`}
              title="Toggle Think mode"
            >
              <BrainIcon className="size-4" />
              <span className="hidden sm:inline">Think</span>
            </InputGroupButton>
          </InputGroupAddon>
        ) : null}

        <InputGroupTextarea
          id="chat-message-input"
          name="message"
          ref={textareaRef}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            onActivity?.();
            setSubmitError(null);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          aria-label="Message input"
          rows={1}
          className="min-w-0 max-h-48 min-h-12 py-3.5 pl-28 text-[15px] leading-relaxed"
        />
        <InputGroupAddon align="inline-end" className="self-end pr-2 pb-2">
          {conversationId && allowPrivateInputs ? (
            <InputGroupButton
              type="button"
              size="icon-sm"
              variant="ghost"
              disabled={isSending || attachments.length >= 5}
              onClick={() => fileInputRef.current?.click()}
              className="size-9 rounded-full"
              aria-label="Attach files"
              title="Attach files"
            >
              <PaperclipIcon className="size-4" />
            </InputGroupButton>
          ) : null}
          {onOpenModelControls ? (
            <InputGroupButton
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={onOpenModelControls}
              className="size-9 rounded-full"
              aria-label={`Change AI model${activeModel ? `, current model ${activeModel}` : ""}`}
              title={activeModel ? `Change AI model (${activeModel})` : "Change AI model"}
            >
              <SlidersHorizontalIcon className="size-4" />
              <span className="hidden max-w-28 truncate sm:inline">{activeModel ?? "Model"}</span>
            </InputGroupButton>
          ) : null}
          <InputGroupButton
            type="button"
            size="icon-sm"
            variant="ghost"
            onClick={() => setVoiceOpen(true)}
            className="size-9 rounded-full"
            aria-label="Voice conversation"
            title="Voice conversation"
          >
            <MicIcon className="size-4" />
          </InputGroupButton>
          {isSending && onStop ? (
            <InputGroupButton
              type="button"
              size="icon-sm"
              variant="secondary"
              onClick={onStop}
              className="size-9 rounded-full"
              aria-label="Stop generating"
              title="Stop generating"
            >
              <SquareIcon className="size-3.5 fill-current" />
            </InputGroupButton>
          ) : (
            <InputGroupButton
              type="submit"
              size="icon-sm"
              variant="default"
              disabled={!canSend}
              className="size-9 rounded-full"
              aria-label="Send message"
            >
              <ArrowUpIcon />
            </InputGroupButton>
          )}
        </InputGroupAddon>
      </InputGroup>
      {deepResearchEnabled ? (
        <div className="mt-2 flex items-center justify-center gap-2 text-xs">
          <span className="text-primary">Think enabled</span>
          <select value={deepResearchDepth} onChange={(e) => onDeepResearchDepthChange?.(e.target.value as "quick" | "standard" | "deep")} className="rounded border bg-background px-2 py-1" aria-label="Deep Search depth"><option value="quick">Quick</option><option value="standard">Standard</option><option value="deep">Deep</option></select>
        </div>
      ) : null}
      <p className="mt-2 text-center text-xs text-muted-foreground">
        ChaiGPT can make mistakes. Check important info.
      </p>
      <VoiceConversationDialog
        open={voiceOpen}
        onOpenChange={setVoiceOpen}
        onSendTranscript={async (text) => {
          const result = await requestSend(text, [], [], false);
          if (typeof result === "string") setSubmitError(result);
        }}
        isStreaming={Boolean(isSending)}
        lastAssistantText={lastAssistantText}
        onStopGeneration={() => onStop?.()}
      />
      <Dialog
        open={locationConsentOpen}
        onOpenChange={(open) => {
          setLocationConsentOpen(open);
          if (!open) {
            setPendingLocationSubmission(null);
            setLocationPermissionCheckError(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Allow location for this nearby search?</DialogTitle>
            <DialogDescription>
              ChaiGPT will request your current location to find the places in
              this message. It is used for this search and is not saved as a
              separate location.
            </DialogDescription>
          </DialogHeader>
          {locationPermissionState === "denied" ? (
            <p
              role="alert"
              className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            >
              {getGeolocationErrorMessage(1)} After changing the setting, choose
              Check again.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              Choose Allow location to continue. If your browser permission is
              set to Ask, it will show its own location prompt next.
            </p>
          )}
          {locationPermissionCheckError ? (
            <p role="alert" className="text-sm text-destructive">
              {locationPermissionCheckError}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setLocationConsentOpen(false)}
            >
              Cancel
            </Button>
            {locationPermissionState === "denied" ? (
              <Button
                type="button"
                onClick={() => void refreshLocationPermission()}
                disabled={isCheckingLocationPermission}
              >
                {isCheckingLocationPermission
                  ? "Checking..."
                  : "Check again"}
              </Button>
            ) : (
              <Button
                type="button"
                onClick={() => void confirmLocationSubmission()}
                disabled={isSubmitting}
              >
                Allow location
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  );
}
