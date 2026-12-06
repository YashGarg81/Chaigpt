"use client";

import * as React from "react";
import { CheckCircle2Icon, CircleAlertIcon, LoaderCircleIcon, PlugIcon, RefreshCwIcon, XCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WorkspacePageHeader } from "@/components/ui/workspace-page-header";

type ConnectionRecord = { id: string; provider: string; scopes: string[]; revokedAt?: string | null };
type SupportedIntegration = { provider: string; label: string; defaultScopes: string[] };
type IntegrationsData = {
  connections: ConnectionRecord[];
  supported: SupportedIntegration[];
  githubOAuth: { connected: boolean; expired: boolean; scopes: string[] };
  githubOAuthAvailable: boolean;
};

export function getGitHubAuthorizationLabel(status: IntegrationsData["githubOAuth"]): string {
  if (!status.connected) return "No active OAuth credential";
  if (status.expired) return "Stored OAuth credential expired";
  return "Stored OAuth credential (not expired)";
}

export function IntegrationsView({ embedded = false }: { embedded?: boolean }) {
  const [data, setData] = React.useState<IntegrationsData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [savingProvider, setSavingProvider] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/integrations", { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Could not load integrations.");
      setData({
        connections: Array.isArray(body.connections) ? body.connections : [],
        supported: Array.isArray(body.supported) ? body.supported : [],
        githubOAuth: body.githubOAuth ?? { connected: false, expired: false, scopes: [] },
        githubOAuthAvailable: body.githubOAuthAvailable === true,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load integrations.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    const timer = setTimeout(() => { void load(); }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function disconnectGitHub() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/integrations/github/disconnect", { method: "POST" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Could not disconnect GitHub.");
      setMessage("GitHub OAuth credential disconnected.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not disconnect GitHub.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeRecord(connectionId: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/integrations", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: connectionId }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Could not revoke this permission record.");
      setMessage("Permission record revoked.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not revoke this permission record.");
    } finally {
      setBusy(false);
    }
  }

  async function savePermissionRecord(integration: SupportedIntegration) {
    setBusy(true);
    setSavingProvider(integration.provider);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: integration.provider, scopes: integration.defaultScopes }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Could not save this scope record.");
      setMessage(`${integration.label} scope record saved. This does not authorize the provider account.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this scope record.");
    } finally {
      setBusy(false);
      setSavingProvider(null);
    }
  }

  const content = (
    <div className="space-y-6">
      {error ? <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"><CircleAlertIcon className="size-4" /> {error}<Button variant="outline" size="sm" onClick={() => void load()}><RefreshCwIcon /> Retry</Button></div> : null}
      {message ? <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{message}</p> : null}
      {loading ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircleIcon className="size-4 animate-spin motion-reduce:animate-none" /> Loading integration status...</p> : null}
      {!loading && !error && data ? (
        <>
          <section className="rounded-2xl border border-border bg-card p-4 sm:p-5" aria-labelledby="github-oauth-heading">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2"><PlugIcon className="size-4 text-primary" /><h2 id="github-oauth-heading" className="font-semibold">GitHub</h2></div>
                <p className="mt-2 text-sm">{getGitHubAuthorizationLabel(data.githubOAuth)}</p>
                {data.githubOAuth.connected && data.githubOAuth.scopes.length > 0 ? <p className="mt-1 wrap-break-word text-xs text-muted-foreground">Granted OAuth scopes: {data.githubOAuth.scopes.join(", ")}</p> : null}
                {data.githubOAuth.connected && !data.githubOAuth.expired ? <p className="mt-1 text-xs text-muted-foreground">GitHub can revoke credentials outside ChaiGPT; a stored credential does not guarantee that each API request will still be accepted. No credential values are exposed here.</p> : null}
                {!data.githubOAuthAvailable ? <p className="mt-1 text-xs text-muted-foreground">GitHub OAuth is not configured on this server. No credentials are exposed to this page.</p> : null}
              </div>
              <div className="flex shrink-0 gap-2">
                {data.githubOAuthAvailable ? <a href="/api/integrations/github/connect" aria-disabled={busy} className={`inline-flex h-8 items-center justify-center rounded-2xl bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/80 ${busy ? "pointer-events-none opacity-50" : ""}`}>{data.githubOAuth.connected ? "Reconnect" : "Connect GitHub"}</a> : <Button disabled>Connect GitHub</Button>}
                {data.githubOAuth.connected ? <Button type="button" variant="outline" disabled={busy} onClick={() => void disconnectGitHub()}>Disconnect</Button> : null}
              </div>
            </div>
          </section>

          <section className="space-y-3" aria-labelledby="supported-integrations-heading">
            <div><h2 id="supported-integrations-heading" className="font-semibold">Supported integration catalog</h2><p className="mt-1 text-sm text-muted-foreground">Catalog support and saved scope records do not mean an external account is authorized.</p></div>
            <label className="block max-w-md text-sm font-medium">Search integrations<Input className="mt-1.5" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Provider or scope" /></label>
            {data.supported.length === 0 ? <p className="rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">No integrations are available in the server catalog.</p> : (
              <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {data.supported.filter((integration) => {
                  const needle = search.trim().toLowerCase();
                  if (!needle) return true;
                  return integration.label.toLowerCase().includes(needle)
                    || integration.provider.includes(needle)
                    || integration.defaultScopes.some((scope) => scope.toLowerCase().includes(needle));
                }).map((integration) => {
                  const records = data.connections.filter((connection) => connection.provider === integration.provider);
                  const oauthAvailable = integration.provider === "github";
                  return (
                    <li key={integration.provider} className="rounded-2xl border border-border bg-card p-4">
                      <h3 className="font-medium">{integration.label}</h3>
                      <p className="mt-1 text-xs text-muted-foreground">Catalog scopes: {integration.defaultScopes.length ? integration.defaultScopes.join(", ") : "None listed"}</p>
                      <p className="mt-2 text-sm">{oauthAvailable ? getGitHubAuthorizationLabel(data.githubOAuth) : "Provider OAuth is not implemented"}</p>
                      {records.length ? <ul className="mt-3 space-y-2 border-t border-border pt-3">{records.map((record) => (
                        <li key={record.id} className="flex items-start justify-between gap-2 text-xs">
                          <span className="min-w-0"><span className="flex items-center gap-1 font-medium">{record.revokedAt ? <XCircleIcon className="size-3" /> : <CheckCircle2Icon className="size-3" />}{record.revokedAt ? "Revoked permission record" : "Saved permission record (not OAuth)"}</span><span className="mt-1 block wrap-break-word text-muted-foreground">Scopes: {record.scopes.join(", ") || "None"}</span></span>
                          {!record.revokedAt ? <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void revokeRecord(record.id)}>Revoke record</Button> : null}
                        </li>
                      ))}</ul> : <p className="mt-3 text-xs text-muted-foreground">No saved permission record.</p>}
                      {!oauthAvailable ? <Button type="button" size="sm" variant="outline" className="mt-3" disabled={busy || records.some((record) => !record.revokedAt)} onClick={() => void savePermissionRecord(integration)}>{savingProvider === integration.provider ? "Saving..." : "Save scope record"}</Button> : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <p className="rounded-xl border border-border bg-muted/20 p-3 text-xs text-muted-foreground">Saved scope records describe requested permissions only. They do not prove provider authorization or provide a live connector. Notion and Linear OAuth are unavailable. Live external MCP transport remains disabled. Chat tools continue to use the existing registered tool registry.</p>
        </>
      ) : null}
    </div>
  );

  return embedded ? content : (
    <main className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6 lg:p-8">
      <WorkspacePageHeader title="Plugins" description="Review supported integrations and the authorization state verified by ChaiGPT." />
      {content}
    </main>
  );
}
