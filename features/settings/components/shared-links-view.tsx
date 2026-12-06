"use client";

import { Copy, ExternalLink, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type Share = { id: string; title: string; conversationId: string; createdAt: string; expiresAt: string | null; revokedAt: string | null; shareUrl: string | null };

export function SharedLinksView() {
  const [shares, setShares] = useState<Share[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => { void fetch("/api/shares").then((res) => res.json()).then((data) => setShares(data.shares ?? [])).finally(() => setLoading(false)); }, []);
  async function revoke(id: string) {
    if (!window.confirm("Delete this public link? It will stop working immediately.")) return;
    const res = await fetch(`/api/shares/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok) { toast.error("Could not delete link"); return; }
    setShares((items) => items.map((item) => item.id === id ? { ...item, revokedAt: new Date().toISOString() } : item));
    toast.success("Public link deleted");
  }
  async function copy(url: string | null) {
    if (!url) { toast.error("This legacy link cannot be recovered; create a new link from the chat."); return; }
    try { await navigator.clipboard.writeText(`${window.location.origin}${url}`); toast.success("Link copied"); } catch { toast.error("Clipboard unavailable"); }
  }
  return <Card><CardHeader><CardTitle>Shared links</CardTitle></CardHeader><CardContent className="space-y-3">
    {loading ? <p className="text-sm text-muted-foreground">Loading shared links...</p> : shares.length === 0 ? <p className="text-sm text-muted-foreground">You have not created any public links.</p> : shares.map((share) => <div key={share.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3"><div className="min-w-0"><p className="truncate text-sm font-medium">{share.title}</p><p className="text-xs text-muted-foreground">Created {new Date(share.createdAt).toLocaleDateString()} {share.revokedAt ? "· Deleted" : share.expiresAt ? `· Expires ${new Date(share.expiresAt).toLocaleDateString()}` : "· Active"}</p></div><div className="flex items-center gap-1"><Button variant="ghost" size="icon-sm" disabled={Boolean(share.revokedAt)} onClick={() => void copy(share.shareUrl)} aria-label="Copy share link"><Copy /></Button><a className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" href={`/c/${share.conversationId}`} aria-label="Open source conversation"><ExternalLink className="size-4" /></a><Button variant="ghost" size="icon-sm" disabled={Boolean(share.revokedAt)} onClick={() => void revoke(share.id)} aria-label="Delete share link"><Trash2 /></Button></div></div>)}
  </CardContent></Card>;
}
