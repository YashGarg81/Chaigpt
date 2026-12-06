"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { useTheme } from "@/components/providers/theme-provider";
import { SUPPORTED_CHAT_MODELS } from "@/features/conversation/utils/chat-controls";
import type { DashboardSummary } from "@/features/dashboard/actions/dashboard-actions";

type Profile = DashboardSummary["profile"];

export function ProfileView({ profile }: { profile: Profile }) {
  const { setTheme } = useTheme();
  const [firstName, setFirstName] = useState(profile.firstName ?? "");
  const [lastName, setLastName] = useState(profile.lastName ?? "");
  const [bio, setBio] = useState(profile.bio ?? "");
  const [defaultModel, setDefaultModel] = useState(profile.defaultModel ?? "openrouter/free");
  const [themePreference, setThemePreference] = useState(profile.themePreference || "system");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true); setError(null); setSaved(false);
    try {
      const response = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ firstName, lastName, bio, defaultModel, themePreference }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { setError(result.error || "Profile could not be saved. Your edits are still here."); return; }
      setTheme(themePreference as "system" | "light" | "dark");
      setSaved(true);
    } catch {
      setError("Connection failed. Your edits are still here; try again.");
    } finally { setSaving(false); }
  }

  return <div className="space-y-6">
    <div><p className="text-sm text-muted-foreground">Account</p><h1 className="text-2xl font-semibold tracking-tight">Profile</h1><p className="mt-1 text-sm text-muted-foreground">Edit the profile and preferences ChaiGPT already stores for your account.</p></div>
    <section aria-label="Account identity" className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-5">
      {profile.imageUrl ? <Image src={profile.imageUrl} alt="Account avatar" width={56} height={56} unoptimized className="size-14 rounded-full object-cover" /> : <div aria-hidden="true" className="size-14 rounded-full bg-muted" />}
      <div className="min-w-0"><h2 className="font-medium">{[profile.firstName, profile.lastName].filter(Boolean).join(" ") || "Your profile"}</h2><p className="break-all text-sm text-muted-foreground">{profile.email || "No email available"}</p><p className="mt-1 text-xs text-muted-foreground">Account created {new Date(profile.createdAt).toLocaleDateString()}</p></div>
      <p className="w-full text-xs text-muted-foreground">Email and avatar are managed by Clerk.</p>
    </section>
    <form onSubmit={(event) => void save(event)} className="max-w-2xl space-y-5 rounded-xl border bg-card p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1 text-sm font-medium">First name<input autoComplete="given-name" maxLength={60} value={firstName} onChange={(e) => setFirstName(e.target.value)} className="min-h-10 w-full rounded-md border bg-background px-3 font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" /></label>
        <label className="space-y-1 text-sm font-medium">Last name<input autoComplete="family-name" maxLength={60} value={lastName} onChange={(e) => setLastName(e.target.value)} className="min-h-10 w-full rounded-md border bg-background px-3 font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" /></label>
      </div>
      <label className="block space-y-1 text-sm font-medium">Bio<textarea rows={4} maxLength={500} value={bio} onChange={(e) => setBio(e.target.value)} className="w-full rounded-md border bg-background px-3 py-2 font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" /><span className="block text-right text-xs font-normal text-muted-foreground">{bio.length}/500</span></label>
      <label className="block space-y-1 text-sm font-medium">Default model<select value={defaultModel} onChange={(e) => setDefaultModel(e.target.value)} className="min-h-10 w-full rounded-md border bg-background px-3 font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{SUPPORTED_CHAT_MODELS.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}</select></label>
      <fieldset><legend className="text-sm font-medium">Appearance</legend><p className="mb-2 text-xs text-muted-foreground">Saved with your profile and applied by ChaiGPT&apos;s theme provider.</p><div className="flex flex-wrap gap-2">{(["system", "light", "dark"] as const).map((theme) => <label key={theme} className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm capitalize focus-within:ring-2 focus-within:ring-ring"><input type="radio" name="profile-theme" value={theme} checked={themePreference === theme} onChange={() => setThemePreference(theme)} />{theme}</label>)}</div></fieldset>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}{saved && <p role="status" className="text-sm text-emerald-600">Profile saved.</p>}
      <div className="flex flex-wrap items-center gap-3"><button type="submit" disabled={saving} className="min-h-10 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">{saving ? "Saving…" : "Save profile"}</button><Link href="/settings" className="min-h-10 rounded-md border px-4 py-2 text-sm hover:bg-muted">More settings</Link></div>
    </form>
  </div>;
}
