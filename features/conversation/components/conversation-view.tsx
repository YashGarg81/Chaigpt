"use client";
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { CollaborationPanel } from '@/features/collaboration/components/collaboration-panel';
import { useSharedConversation } from '../hooks/use-shared-conversation';
import { DefaultChatTransport, type UIMessage } from 'ai';
import { useChat } from "@ai-sdk/react"
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Download, Share2, EyeOff } from 'lucide-react';
import { ExportDialog } from '@/features/export/components/export-dialog';
import { ShareDialog } from '@/features/share/components/share-dialog';
import { ChatControlsDialog } from './chat-controls-dialog';
import { SUPPORTED_CHAT_MODELS } from '../utils/chat-controls';
import {
    editMessageAndBranch,
    listConversationBranches,
    listMessageVersions,
    restoreMessageVersion,
    switchConversationBranch,
} from '../actions/branch-actions';
import { useConversations } from '../hooks/use-conversation';
import { queryKeys } from '../utils/query-keys';
import { toast } from 'sonner';
import { ChatEmpty } from './chat-empty';
import { ChatMessages } from './chat-messages';
import { ChatComposer } from './chat-composer';
import { ContextStatusBanner } from '@/features/context/components/context-status-banner';
import { AgentPlanReview } from '@/features/agents/components/agent-plan-review';
import { AgentProgressCard } from '@/features/agents/components/agent-progress-card';
import {
    requestCurrentBrowserLocation,
    requestsCurrentLocation,
} from '@/features/maps/utils/user-location';
import type { UserLocation } from '@/features/maps/utils/user-location';

type ConversationViewProps = {
    conversationId: string;
    initialMessages: UIMessage[];
    role?: "OWNER" | "EDITOR" | "VIEWER";
    viewerId?: string;
    initialTitle?: string;
    initialModel?: string | null;
    initialTemporary?: boolean;
    sourceId?: string;
    initiallyShared?: boolean;
};

/**
 * Main chat view — header, message list (or empty state), and composer with streaming.
 */
export const ConversationView = ({ conversationId, initialMessages, role = "OWNER", viewerId, initialTitle, initialModel, initialTemporary = false, sourceId, initiallyShared = false }: ConversationViewProps) => {

    const queryClient = useQueryClient();
    const router = useRouter();
    const { data: conversations } = useConversations();
    const { data: branchData } = useQuery({
        queryKey: ["branches", conversationId],
        queryFn: () => listConversationBranches(conversationId),
        enabled: role === "OWNER" && !initiallyShared,
    });

    const submitErrorRef = useRef<string | null>(null);
    const retryRef = useRef<{ id: string; text: string } | null>(null);
    const [contextFull, setContextFull] = useState(false);
    const [isTemporary, setIsTemporary] = useState(initialTemporary);
    const transport = useMemo(() => new DefaultChatTransport({
        api: "/api/chat",
        fetch: Object.assign(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
            const response = await globalThis.fetch(input, init);
            if (response.status === 422) {
                const body = await response.clone().json().catch(() => null) as { code?: unknown } | null;
                if (body?.code === "CONTEXT_FULL") setContextFull(true);
            }
            return response;
        }, { preconnect: globalThis.fetch.preconnect }),
        prepareSendMessagesRequest: ({ messages, body }) => ({
            body: {
                ...(body ?? {}),
                // Always send the real conversation id; `id` may be a
                // branch-scoped chat-store key.
                id: conversationId,
                isTemporary,
                message: messages.at(-1),
            },
        }),
    }), [conversationId, isTemporary, setContextFull]);

    const activeBranchId = branchData?.activeBranchId ?? null;
    // Branch-scoped chat-store key: switching branches creates a fresh
    // message store seeded with that branch's `initialMessages`, so stale
    // messages from another branch are never displayed.
    const chatStoreKey = `${conversationId}::${activeBranchId ?? "main"}`;

    const { messages, setMessages, sendMessage, status, stop, regenerate, error } = useChat({
        id: chatStoreKey,
        messages: initialMessages,
        transport,
        onFinish: () => {
            void fetch(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, { cache: "no-store" })
                .then((response) => response.ok ? response.json() : null)
                .then((snapshot) => { if (snapshot?.messages) setMessages(snapshot.messages as UIMessage[]); })
                .catch(() => {});
            void queryClient.invalidateQueries({
                queryKey: queryKeys.conversations.all,
            });
        },
        onError: (err) => {
            submitErrorRef.current = err.message;
            if (err.message.includes("CONTEXT_FULL") || err.message.includes("Context window full")) setContextFull(true);
            void fetch(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, { cache: "no-store" })
                .then((response) => response.ok ? response.json() : null)
                .then((snapshot) => { if (snapshot?.messages) setMessages(snapshot.messages as UIMessage[]); })
                .catch(() => {});
            toast.error(err.message);
        },
    })
    const title =
        conversations?.find((item) => item.id === conversationId)?.title ?? initialTitle ?? "Chat";
    const [exportOpen, setExportOpen] = useState(false);
    const [shareOpen, setShareOpen] = useState(false);
    const [controlsOpen, setControlsOpen] = useState(false);
    const [activeModel, setActiveModel] = useState<string>(initialModel ?? SUPPORTED_CHAT_MODELS[0].id);
    const [deepResearchEnabled, setDeepResearchEnabled] = useState(false);
    const [deepResearchDepth, setDeepResearchDepth] = useState<"quick" | "standard" | "deep">("standard");
    const generating = status !== "ready" && status !== "error";
    const { shared, generation, participants, revoked, currentRole, presence, markTyping } = useSharedConversation({
        conversationId, activeBranchId, role, setMessages, generating, initiallyShared, enabled: Boolean(viewerId),
    });
    const canSend = currentRole !== "VIEWER";
    async function stopResponse() {
        if (!shared) { await stop(); return; }
        if (!generation) return;
        const response = await fetch("/api/conversations/" + encodeURIComponent(conversationId) + "/generations/" + encodeURIComponent(generation.id) + "/cancel", { method: "POST" });
        if (!response.ok) toast.error("Could not stop the shared response.");
    }
    // Cancel an in-flight geolocation request when the view unmounts so a late
    // browser fix cannot be attached to a message after navigation.
    const locationAbortRef = useRef<AbortController | null>(null);
    useEffect(() => {
        return () => locationAbortRef.current?.abort();
    }, []);

    /**
     * Resolve the device location for a near-me message.
     *
     * Returns the coordinates when available, or a human-readable reason when
     * they are not. The reason is forwarded to the server so the model can
     * explain the actual cause (blocked, timed out, no signal) instead of
     * claiming it has no location support. Always resolves — never throws.
     */
    async function resolveRequestLocation(text: string): Promise<{
        currentLocation?: UserLocation;
        locationError?: string;
        cancelled?: boolean;
    }> {
        if (!requestsCurrentLocation(text)) return {};

        toast.info("Your device location will be used only for this nearby search.");
        const controller = new AbortController();
        locationAbortRef.current?.abort();
        locationAbortRef.current = controller;
        try {
            return {
                currentLocation: await requestCurrentBrowserLocation(false, controller.signal),
            };
        } catch (err) {
            if (controller.signal.aborted) {
                return { cancelled: true };
            }
            return {
                locationError:
                    err instanceof Error
                        ? err.message
                        : "Unable to get your current location. Allow location access or specify an area.",
            };
        } finally {
            if (locationAbortRef.current === controller) {
                locationAbortRef.current = null;
            }
        }
    }

    async function submitUserMessage(
        text: string,
        attachmentIds: string[],
        attachmentsMeta: Array<{
            id: string;
            originalName: string;
            mimeType: string;
            sizeBytes: number;
            fileExtension: string;
        }>
    ): Promise<string | void> {
        if (!canSend || revoked) return "You do not have permission to send messages.";
        if (shared && attachmentIds.length) return "Attachments are unavailable in shared conversations.";
        if (generation || (status !== "ready" && status !== "error")) {
            toast.info("Please wait for the current response to finish or stop it first.");
            return "A response is already in progress.";
        }

        const { currentLocation, locationError, cancelled } = shared ? { currentLocation: undefined, locationError: undefined, cancelled: false } : await resolveRequestLocation(text);
        if (cancelled) {
            return "Location request was cancelled.";
        }
        if (locationError) {
            // Surface the reason but still send the message: the model is told
            // why the location is missing, so it explains the real cause
            // instead of pretending it never had access.
            toast.error(locationError);
        }

        const body = {
            ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
            ...(currentLocation ? { currentLocation } : {}),
            ...(!currentLocation && locationError
                ? { locationError }
                : {}),
            ...(deepResearchEnabled ? { deepResearch: true, researchDepth: deepResearchDepth } : {}),
        };
        if (shared) {
            submitErrorRef.current = null;
            const retry = retryRef.current?.text === text ? retryRef.current : { id: crypto.randomUUID(), text };
            retryRef.current = retry;
            try {
                await sendMessage({
                    id: retry.id,
                    role: "user",
                    parts: [{ type: "text", text }],
                    metadata: { senderUserId: viewerId },
                });
            } catch (error) {
                return error instanceof Error ? error.message : "Could not send the message.";
            }
            const failure = submitErrorRef.current as string | null;
            if (failure && !failure.includes("already submitted")) return failure;
            retryRef.current = null;
            return;
        }

        void sendMessage(
            {
                text,
                ...(attachmentsMeta.length > 0
                    ? { metadata: { attachments: attachmentsMeta } }
                    : {}),
            },
            Object.keys(body).length > 0 ? { body } : undefined
        ).catch((err) => {
            const message =
                err instanceof Error ? err.message : "Failed to send message.";
            toast.error(message);
        });
    }

    async function regenerateWithLocation(overrideText?: string): Promise<void> {
        if (shared || !canSend) return;
        const targetText =
            overrideText ??
            messages
                .filter((m) => m.role === "user")
                .at(-1)
                ?.parts.filter((p): p is { type: "text"; text: string } => p.type === "text")
                .map((p) => p.text)
                .join("") ??
            "";

        const { currentLocation, locationError } = targetText
            ? await resolveRequestLocation(targetText)
            : {};
        if (locationError) toast.error(locationError);

        const body = {
            ...(currentLocation ? { currentLocation } : {}),
            ...(!currentLocation && locationError ? { locationError } : {}),
        };
        await regenerate(Object.keys(body).length > 0 ? { body } : undefined);
    }

    return (
        <div className="flex h-full min-h-0 flex-1 flex-col bg-background">
            <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-background/95 pr-3 pl-14 backdrop-blur md:pl-5">
                <div className="flex min-w-0 items-center gap-2">
                    <h1 className="truncate text-sm font-semibold tracking-tight">{title}</h1>
                </div>
                <div className="flex items-center gap-2">
                    {!shared && branchData && branchData.branches.length > 0 ? (
                        <select
                            aria-label="Select conversation branch"
                            value={branchData.activeBranchId ?? ""}
                            disabled={generating}
                            title={generating ? "Wait for the current response to finish before switching branches" : undefined}
                            onChange={(e) => {
                                if (generating) return;
                                const nextBranch = e.target.value || null;
                                void switchConversationBranch(conversationId, nextBranch).then(() => {
                                    void queryClient.invalidateQueries({ queryKey: ["branches", conversationId] });
                                    router.refresh();
                                });
                            }}
                            className="h-7 max-w-24 rounded-md border border-border/70 bg-background px-2 text-xs text-foreground sm:max-w-40"
                        >
                            <option value="">Original</option>
                            {branchData.branches.map((b) => (
                                <option key={b.id} value={b.id}>
                                    {b.name}
                                </option>
                            ))}
                        </select>
                    ) : null}
                    <button
                        type="button"
                        onClick={() => setExportOpen(true)}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-border/70 px-2 text-xs hover:bg-muted"
                        aria-label="Export conversation"
                    >
                        <Download className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">Export</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setShareOpen(true)}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-border/70 px-2 text-xs hover:bg-muted"
                        aria-label="Share conversation"
                    >
                        <Share2 className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">Share</span>
                    </button>
                </div>
            </header>
            <ExportDialog conversationId={conversationId} open={exportOpen} onClose={() => setExportOpen(false)} />
            {currentRole === "OWNER"
                ? <ShareDialog conversationId={conversationId} open={shareOpen} onClose={() => setShareOpen(false)} />
                : shareOpen && !revoked && <CollaborationPanel conversationId={conversationId} />}
            {sourceId && <Link className="px-3 text-xs underline" href={"/c/" + sourceId}>Open source conversation</Link>}
            {generation && <p role="status" className="px-3 text-xs">Generating a shared response?</p>}
            {shared && !revoked && presence.some((member) => member.userId !== viewerId) && (
                <p role="status" className="px-3 text-xs">
                    {presence.filter((member) => member.userId !== viewerId).map((member) =>
                        member.displayName + (member.isTyping ? " is typing" : " is online")).join(", ")}
                </p>
            )}
            <ChatControlsDialog
                conversationId={conversationId}
                open={controlsOpen}
                onClose={() => setControlsOpen(false)}
                onSaved={(m) => { setActiveModel(m); setContextFull(false); }}
            />

            {contextFull && !revoked && (
                <ContextStatusBanner
                    conversationId={conversationId}
                    activeModel={activeModel}
                    messageCount={messages.length}
                    full
                />
            )}

            {revoked ? <p role="alert" className="p-4">You no longer have access to this conversation.</p> : messages.length === 0 && canSend ? (
                <ChatEmpty />
            ) : (
                <ChatMessages
                    messages={messages}
                    senderNames={shared ? participants : undefined}
                    viewerId={viewerId}
                    status={status}
                    error={error}
                    onRegenerate={shared ? undefined : () => { void regenerateWithLocation(); }}
                    onEditMessage={shared ? undefined : async (messageId, newContent) => {
                        try {
                            await editMessageAndBranch(conversationId, messageId, newContent);
                            await queryClient.invalidateQueries({ queryKey: ["branches", conversationId] });
                            router.refresh();
                            await regenerateWithLocation(newContent);
                        } catch (err) {
                            toast.error(err instanceof Error ? err.message : "Failed to edit message");
                        }
                    }}
                    onLoadVersions={shared ? undefined : (messageId) => listMessageVersions(conversationId, messageId)}
                    onRestoreVersion={shared ? undefined : async (versionMessageId) => {
                        try {
                            await restoreMessageVersion(conversationId, versionMessageId);
                            await queryClient.invalidateQueries({ queryKey: ["branches", conversationId] });
                            router.refresh();
                            toast.success("Version restored");
                        } catch (err) {
                            toast.error(err instanceof Error ? err.message : "Failed to restore version");
                        }
                    }}
                />
            )}

            {!revoked && canSend && <div className="mx-auto flex w-full max-w-[920px] flex-col gap-2 px-4 md:px-8">
                {!shared && <div className="flex items-center justify-between gap-3 px-1">
                    <button
                        type="button"
                        aria-pressed={isTemporary}
                        onClick={() => setIsTemporary((t) => !t)}
                        className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                            isTemporary
                                ? "border-amber-500/60 bg-amber-500/10 text-amber-600"
                                : "border-border/80 bg-card/70 text-muted-foreground hover:border-primary/40 hover:text-foreground"
                        }`}
                    >
                        <EyeOff className="size-3.5" aria-hidden="true" />
                        {isTemporary ? "Temporary · memory off" : "Temporary chat"}
                    </button>
                    <AgentPlanReview conversationId={conversationId} />
                </div>}
                {!shared && <>
                    <AgentProgressCard conversationId={conversationId} />
                </>}
                <ChatComposer
                conversationId={conversationId}
                allowPrivateInputs={!shared}
                onActivity={shared ? markTyping : undefined}
                deepResearchEnabled={deepResearchEnabled}
                onDeepResearchToggle={() => setDeepResearchEnabled((value) => !value)}
                deepResearchDepth={deepResearchDepth}
                onDeepResearchDepthChange={setDeepResearchDepth}
                activeModel={SUPPORTED_CHAT_MODELS.find((m) => m.id === activeModel)?.label ?? activeModel}
                onOpenModelControls={() => setControlsOpen(true)}
                lastAssistantText={
                    messages
                        .filter((m) => m.role === "assistant")
                        .at(-1)
                        ?.parts.filter((p): p is { type: "text"; text: string } => p.type === "text")
                        .map((p) => p.text)
                        .join("") ?? ""
                }
                onSend={(text, attachmentIds, attachmentsMeta) =>
                    submitUserMessage(text, attachmentIds, attachmentsMeta)
                }
                onStop={() => void stopResponse().catch(() => toast.error("Could not stop the shared response."))}
                isSending={generating || Boolean(generation)}
                autoFocus
                />
            </div>}
        </div>
    )
}
