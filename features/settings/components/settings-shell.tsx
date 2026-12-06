"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, Menu, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SETTINGS_SECTIONS } from "@/features/settings/sections";

export function SettingsShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
        menuButton.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  return (
    <div className="min-h-full bg-background text-foreground">
      <header className="sticky top-0 z-20 flex min-h-14 items-center justify-between border-b bg-background/95 px-4 backdrop-blur sm:px-6">
        <Link href="/" className="font-semibold tracking-tight">ChaiGPT <span className="font-normal text-muted-foreground">Settings</span></Link>
        <Link href="/" className="inline-flex min-h-10 items-center gap-2 rounded-md px-3 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ArrowLeft className="size-4" /> Back to Chat
        </Link>
      </header>
      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-10">
        <div className="lg:hidden">
          <button ref={menuButton} type="button" aria-expanded={menuOpen} aria-controls="settings-navigation" onClick={() => setMenuOpen((open) => !open)} className="inline-flex min-h-10 items-center gap-2 rounded-md border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {menuOpen ? <X className="size-4" /> : <Menu className="size-4" />}
            Settings sections
          </button>
        </div>
        <nav id="settings-navigation" aria-label="Settings" className={`${menuOpen ? "block" : "hidden"} lg:block`}>
          <div className="space-y-1 rounded-xl border bg-card p-2">
            {SETTINGS_SECTIONS.map(({ slug, label, icon: Icon }) => {
              const href = slug === "general" ? "/settings" : `/settings/${slug}`;
              const active = pathname === href || (slug === "general" && pathname === "/settings/general");
              return <Link key={slug} href={href} aria-current={active ? "page" : undefined} onClick={() => setMenuOpen(false)} className={`flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
                <Icon className="size-4 shrink-0" />{label}
              </Link>;
            })}
            <Link href="/settings/profile" aria-current={pathname === "/settings/profile" ? "page" : undefined} onClick={() => setMenuOpen(false)} className="flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Profile
            </Link>
          </div>
          <Link href="/dashboard" className="mt-4 inline-flex min-h-10 items-center px-3 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">Dashboard and workspace</Link>
        </nav>
        <main id="settings-content" tabIndex={-1} className="min-w-0 focus:outline-none">{children}</main>
      </div>
    </div>
  );
}
