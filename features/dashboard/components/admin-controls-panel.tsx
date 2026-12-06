"use client";

import { useEffect, useState } from "react";
import { ShieldAlert, RefreshCw, Wrench, Server } from "lucide-react";
import { toast } from "sonner";

interface ProviderRow {
  id: string;
  configured: boolean;
  enabled: boolean;
  status: "operational" | "disabled" | "unconfigured";
  commercialEntitlementVerified: boolean;
  timeoutMs: number;
  maxRetries: number;
}

interface ToolRow {
  name: string;
  enabled: boolean;
}

export function AdminControlsPanel() {
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [tools, setTools] = useState<ToolRow[]>([]);

  async function loadAdminData() {
    setLoading(true);
    setForbidden(false);
    try {
      const [provRes, toolRes] = await Promise.all([
        fetch("/api/admin/providers"),
        fetch("/api/admin/tools"),
      ]);
      if (provRes.status === 403 || toolRes.status === 403 || provRes.status === 401 || toolRes.status === 401) {
        setForbidden(true);
        return;
      }
      if (provRes.ok) {
        const provData = await provRes.json();
        setProviders(Array.isArray(provData.providers) ? provData.providers : []);
      }
      if (toolRes.ok) {
        const toolData = await toolRes.json();
        setTools(Array.isArray(toolData.tools) ? toolData.tools : []);
      }
    } catch {
      toast.error("Failed to load admin controls");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [provRes, toolRes] = await Promise.all([
          fetch("/api/admin/providers"),
          fetch("/api/admin/tools"),
        ]);
        if (!active) return;
        if (provRes.status === 403 || toolRes.status === 403 || provRes.status === 401 || toolRes.status === 401) {
          setForbidden(true);
          return;
        }
        if (provRes.ok) {
          const provData = await provRes.json();
          setProviders(Array.isArray(provData.providers) ? provData.providers : []);
        }
        if (toolRes.ok) {
          const toolData = await toolRes.json();
          setTools(Array.isArray(toolData.tools) ? toolData.tools : []);
        }
      } catch {
        if (active) toast.error("Failed to load admin controls");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  async function toggleProvider(id: string, enabled: boolean) {
    const res = await fetch("/api/admin/providers", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, enabled }),
    });
    if (!res.ok) {
      toast.error("Failed to update provider");
      return;
    }
    toast.success(`Provider ${id} ${enabled ? "enabled" : "disabled"}`);
    void loadAdminData();
  }

  async function toggleTool(name: string, enabled: boolean) {
    const res = await fetch("/api/admin/tools", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, enabled }),
    });
    if (!res.ok) {
      toast.error("Failed to update tool");
      return;
    }
    toast.success(`Tool ${name} ${enabled ? "enabled" : "disabled"}`);
    void loadAdminData();
  }

  if (loading) {
    return (
      <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        Loading administrator controls...
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-6 text-sm">
        <div className="flex items-center gap-2 font-medium text-amber-600 dark:text-amber-400">
          <ShieldAlert className="h-4 w-4" />
          <span>Administrator access required</span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Your account is not in the server-side ADMIN_USER_IDS allowlist. Provider and tool controls are disabled.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border bg-card p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold">Provider Configuration</h2>
          </div>
          <button
            type="button"
            onClick={() => void loadAdminData()}
            className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs hover:bg-muted"
          >
            <RefreshCw className="h-3 w-3" />
            Refresh
          </button>
        </div>

        <div className="divide-y">
          {providers.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
              <div>
                <div className="font-medium">{p.id}</div>
                <div className="text-muted-foreground">
                  Configured: {p.configured ? "Yes" : "No"} · Status: {p.status} · Timeout: {p.timeoutMs}ms · Retries: {p.maxRetries}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void toggleProvider(p.id, !p.enabled)}
                className={`rounded-md border px-3 py-1 font-medium ${
                  p.enabled
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : "border-border bg-muted text-muted-foreground"
                }`}
              >
                {p.enabled ? "Enabled" : "Disabled"}
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-xl border bg-card p-5">
        <div className="mb-4 flex items-center gap-2">
          <Wrench className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold">Registered Tool Controls ({tools.length})</h2>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {tools.map((t) => (
            <div key={t.name} className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs">
              <span className="truncate font-mono">{t.name}</span>
              <button
                type="button"
                onClick={() => void toggleTool(t.name, !t.enabled)}
                className={`ml-2 shrink-0 rounded border px-2 py-0.5 text-[11px] font-medium ${
                  t.enabled
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : "border-destructive/40 bg-destructive/10 text-destructive"
                }`}
              >
                {t.enabled ? "On" : "Off"}
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
