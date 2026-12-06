"use client";

import { useEffect, useRef, useState } from "react";
import type { UIMessage } from "ai";

type Role = "OWNER" | "EDITOR" | "VIEWER";

interface Snapshot {
  role: Role;
  messages: UIMessage[];
  generation: { id: string } | null;
  participants: Array<{ id: string; firstName: string | null; lastName: string | null }>;
}

interface Options {
  conversationId: string;
  activeBranchId: string | null;
  role: Role;
  setMessages: (messages: UIMessage[]) => void;
  generating: boolean;
  initiallyShared: boolean;
  enabled: boolean;
}

export function useSharedConversation({ conversationId, activeBranchId, role, setMessages, generating, initiallyShared, enabled }: Options) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [revoked, setRevoked] = useState(false);
  const [presence, setPresence] = useState<Array<{ userId: string; displayName: string; isTyping: boolean }>>([]);
  const typingTime = useRef(0);
  const [shared, setShared] = useState(initiallyShared || role !== "OWNER");
  const base = "/api/conversations/" + encodeURIComponent(conversationId);

  useEffect(() => {
    if (!enabled || revoked) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending = false;
    let connected = false;
    const stream = shared ? new EventSource(base + "/events") : null;

    async function refresh() {
      if (pending || controller.signal.aborted) return;
      pending = true;
      if (timer) clearTimeout(timer);
      try {
        const query = activeBranchId ? "?branchId=" + encodeURIComponent(activeBranchId) : "";
        const response = await fetch(base + "/messages" + query, { signal: controller.signal, cache: "no-store" });
        if (controller.signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) {
          setRevoked(true);
          setMessages([]);
          return;
        }
        if (response.ok) {
          const latest = await response.json() as Snapshot;
          if (controller.signal.aborted) return;
          setSnapshot(latest);
          const latestIsShared = latest.participants.length > 1 || latest.role !== "OWNER";
          setShared(latestIsShared);
          if (!generating && latestIsShared) setMessages(latest.messages);
        }
      } catch {
        // The next refresh reconciles the authoritative history.
      } finally {
        pending = false;
        if (!controller.signal.aborted) timer = setTimeout(refresh, shared && !connected ? 3500 : 10000);
      }
    }

    if (stream) {
      stream.onopen = () => { connected = true; void refresh(); };
      stream.onerror = () => { connected = false; void refresh(); };
      for (const event of ["MESSAGE_CREATED", "GENERATION_STARTED", "GENERATION_COMPLETED", "GENERATION_CANCELLED", "GENERATION_FAILED"]) {
        stream.addEventListener(event, () => void refresh());
      }
      stream.addEventListener("access_revoked", () => {
        setRevoked(true);
        setMessages([]);
        stream.close();
      });
    }
    void refresh();
    return () => {
      stream?.close();
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [activeBranchId, base, enabled, generating, revoked, setMessages, shared]);

  useEffect(() => {
    if (!enabled || !shared || revoked) return;
    const controller = new AbortController();
    async function heartbeat() {
      if (document.visibilityState !== "visible") return;
      try {
        const response = await fetch(base + "/presence", {
          method: "POST", signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isTyping: Date.now() - typingTime.current < 4000 }),
        });
        if (response.ok && !controller.signal.aborted) setPresence((await response.json()).participants);
      } catch { /* Presence is advisory. */ }
    }
    void heartbeat();
    const timer = setInterval(heartbeat, 3500);
    return () => { clearInterval(timer); controller.abort(); };
  }, [base, enabled, revoked, shared]);

  return {
    shared,
    presence,
    markTyping: () => { typingTime.current = Date.now(); },
    revoked,
    currentRole: snapshot?.role ?? role,
    generation: snapshot?.generation,
    participants: Object.fromEntries((snapshot?.participants ?? []).map(({ id, firstName, lastName }) =>
      [id, [firstName, lastName].filter(Boolean).join(" ") || "Participant"])),
  };
}
