"use client";

import * as React from "react";
import Link from "next/link";

export function PrivacyControlsPanel() {
  const [confirmText, setConfirmText] = React.useState("");
  const [status, setStatus] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<"export" | "delete" | null>(null);
  const [accountDeleted, setAccountDeleted] = React.useState(false);

  async function handleExport() {
    setBusy("export");
    setError(null);
    setStatus("Preparing account export...");
    try {
      const res = await fetch("/api/account/export");
      if (!res.ok) throw new Error("Export request failed.");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "chaigpt-account-export.json";
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus("Account export downloaded.");
    } catch {
      setError("Failed to export account data. Try again.");
      setStatus(null);
    } finally {
      setBusy(null);
    }
  }

  async function handleDeleteAccount() {
    setError(null);
    setStatus(null);
    if (confirmText !== "DELETE_MY_ACCOUNT") {
      setError('Type "DELETE_MY_ACCOUNT" to confirm.');
      return;
    }
    setBusy("delete");
    try {
      const res = await fetch("/api/account", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "DELETE_MY_ACCOUNT" }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || result.deleted !== true) throw new Error("Account deletion was not confirmed.");
      setAccountDeleted(true);
      setStatus(result.storageCleanupIncomplete
        ? "Account deleted. Some stored files could not be cleaned up automatically."
        : "Account deletion confirmed.");
    } catch {
      setError("Account deletion was not confirmed. Your account may still be active; try again or contact support.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-label="Privacy and Data Controls" className="mt-6 rounded-xl border border-border bg-card p-4 space-y-3">
      <h2 className="text-base font-semibold text-foreground">Privacy &amp; Data Controls</h2>
      <p className="text-xs text-muted-foreground">
        Export all your ChaiGPT data (secrets and hashes are excluded) or permanently delete your account.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void handleExport()}
          disabled={busy !== null}
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50"
        >
          {busy === "export" ? "Preparing export…" : "Export Account Data"}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <input
          type="text"
          value={confirmText}
          onChange={(e) => setConfirmText(e.target.value)}
          placeholder='Type "DELETE_MY_ACCOUNT" to confirm'
          aria-label="Delete account confirmation"
          className="w-64 rounded-md border border-border bg-background px-2.5 py-1 text-xs"
        />
        <button
          type="button"
          onClick={() => void handleDeleteAccount()}
          disabled={busy !== null}
          className="rounded-md border border-destructive/40 px-3 py-1.5 text-xs font-medium text-destructive disabled:opacity-50"
        >
          {busy === "delete" ? "Deleting…" : "Delete Account"}
        </button>
      </div>
      {status && <p role="status" className="text-xs text-emerald-600">{status}</p>}
      {accountDeleted && <Link href="/sign-in" className="inline-flex min-h-10 items-center rounded-md border px-3 text-sm underline underline-offset-4">Continue to sign in</Link>}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </section>
  );
}
