"use client";

import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/features/conversation/utils/query-keys";
import { useCallback, useEffect, useState } from "react";

type Role = "OWNER" | "EDITOR" | "VIEWER";
interface Member { userId: string; displayName?: string; role: Role; createdAt: string }
interface Invitation { id: string; role: "EDITOR" | "VIEWER"; expiresAt: string | null; revokedAt: string | null; acceptedAt: string | null; createdAt: string }

export function CollaborationPanel({ conversationId }: { conversationId: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [invitedEmail, setInvitedEmail] = useState("");
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [role, setRole] = useState<"EDITOR" | "VIEWER">("EDITOR");
  const [acceptToken, setAcceptToken] = useState("");
  const [inviteToken, setInviteToken] = useState<string | null>(null);
  const [myRole, setMyRole] = useState<Role | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const base = `/api/conversations/${encodeURIComponent(conversationId)}`;
  const isOwner = myRole === "OWNER";

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const mRes = await fetch(`${base}/members`); const m = await mRes.json().catch(() => ({}));
      if (!mRes.ok) throw new Error(m.error || "Unable to load collaborators");
      setMembers(m.members ?? []); setMyRole(m.role ?? null);
      if (m.role === "OWNER") {
        const iRes = await fetch(`${base}/invitations`); const inv = await iRes.json().catch(() => ({}));
        if (iRes.ok) setInvitations(inv.invitations ?? []);
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load collaborators"); }
    finally { setLoading(false); }
  }, [base]);

  useEffect(() => { // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(); }, [load]);

  async function api(path: string, init: RequestInit, okMsg?: string) {
    setBusy(true); setError(null); setNotice(null);
    try {
      const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...(init.headers || {}) } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Request failed");
      if (okMsg) setNotice(okMsg);
      await load(); return data;
    } catch (e) { setError(e instanceof Error ? e.message : "Request failed"); return null; }
    finally { setBusy(false); }
  }

  async function invite() {
    const data = await api(`${base}/invitations`, { method: "POST", body: JSON.stringify({ role, ...(invitedEmail.trim() ? { invitedEmail: invitedEmail.trim() } : {}) }) }, "Invitation created");
    if (data?.inviteUrl) {
      setInviteToken(new URL(data.inviteUrl, window.location.origin).href);
      setNotice("Invitation link created.");
    }
  }

  return (
    <section aria-label="Conversation collaboration" className="mt-4 rounded-md border p-3 text-sm">
      <h3 className="font-semibold">Collaboration</h3>
      {myRole ? <p className="text-xs text-muted-foreground">Your role: {myRole}</p> : null}
      {loading ? <p role="status">Loading collaboration details...</p> : null}
      {error ? <p role="alert" className="text-destructive">{error}</p> : null}
      {notice ? <p role="status" className="text-green-600">{notice}</p> : null}

      <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto">
        {members.map((m) => (
          <li key={m.userId} className="flex flex-wrap items-center justify-between gap-1 rounded border px-2 py-1">
            <span className="truncate"><span className="font-medium">{m.role}</span> {m.displayName || "Participant"}</span>
            {isOwner && m.role !== "OWNER" ? (
              <span className="flex gap-1">
                <label className="sr-only" htmlFor={`role-${m.userId}`}>Role for {m.userId}</label>
                <select id={`role-${m.userId}`} aria-label={`Role for ${m.userId}`} disabled={busy} value={m.role}
                  onChange={(e) => void api(`${base}/members/${encodeURIComponent(m.userId)}`, { method: "PATCH", body: JSON.stringify({ role: e.target.value }) }, "Role updated")}
                  className="rounded border bg-background px-1 py-0.5 text-xs">
                  <option value="EDITOR">Editor</option><option value="VIEWER">Viewer</option>
                </select>
                <button type="button" disabled={busy} onClick={() => void api(`${base}/members/${encodeURIComponent(m.userId)}`, { method: "DELETE" }, "Participant removed")} className="rounded border px-1 text-xs" aria-label={`Remove ${m.userId}`}>Remove</button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>

      {isOwner ? (
        <div className="mt-3 space-y-2 border-t pt-2">
          <label className="text-xs font-medium" htmlFor="invite-role">Invite role</label>
          <select id="invite-role" value={role} onChange={(e) => setRole(e.target.value as "EDITOR" | "VIEWER")} className="ml-2 rounded border bg-background px-1 py-1 text-xs">
            <option value="EDITOR">Editor</option><option value="VIEWER">Viewer</option>
          </select>
          <label className="block text-xs" htmlFor="invited-email">Recipient email (optional)</label>
          <input id="invited-email" type="email" value={invitedEmail} onChange={(event) => setInvitedEmail(event.target.value)} className="w-full rounded border bg-background px-2 py-1 text-xs" />
          <button type="button" disabled={busy} onClick={() => void invite()} className="ml-2 rounded border px-2 py-1 text-xs disabled:opacity-50">Create invitation</button>
          {inviteToken ? <div><label className="text-xs" htmlFor="invite-token">Invitation link (shown once)</label><input id="invite-token" readOnly value={inviteToken} className="mt-1 w-full rounded border bg-background px-2 py-1 text-xs" /></div> : null}

          <ul className="max-h-32 space-y-1 overflow-y-auto">
            {invitations.filter((i) => !i.revokedAt && !i.acceptedAt).map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-1 text-xs"><span>{i.role} pending</span><button type="button" disabled={busy} onClick={() => void api(`${base}/invitations/${encodeURIComponent(i.id)}`, { method: "DELETE" }, "Invitation revoked")} aria-label="Revoke invitation">Revoke</button></li>
            ))}
          </ul>
        </div>
      ) : (
        <button type="button" disabled={busy || !myRole} onClick={() => void api(base + "/leave", { method: "POST" }, "Left conversation").then((result) => {
          if (!result) return;
          void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.all });
          router.replace("/dashboard");
        })} className="mt-2 rounded border px-2 py-1 text-xs disabled:opacity-50">Leave conversation</button>
      )}

      <div className="mt-3 space-y-1 border-t pt-2">
        <label className="text-xs font-medium" htmlFor="accept-invitation">Accept invitation token</label>
        <input id="accept-invitation" value={acceptToken} onChange={(e) => setAcceptToken(e.target.value)} className="w-full rounded border bg-background px-2 py-1 text-xs" />
        <button type="button" disabled={busy || !acceptToken.trim()} onClick={() => void api(`/api/invitations/${encodeURIComponent(acceptToken.trim())}/accept`, { method: "POST" }, "Invitation accepted").then((d) => { if (d?.conversationId) {
          setAcceptToken("");
          void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.all });
          router.push("/c/" + encodeURIComponent(d.conversationId));
        } })} className="rounded border px-2 py-1 text-xs disabled:opacity-50">Accept invitation</button>
      </div>
    </section>
  );
}
