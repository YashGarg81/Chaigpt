"use client";

import { useEffect, useState } from "react";
import { SparklesIcon } from "lucide-react";
import { useUser } from "@clerk/nextjs";

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

/** Empty-state placeholder shown before the first message is sent. */
export function ChatEmpty() {
  const { user } = useUser();
  const [greeting, setGreeting] = useState("How can I help you today?");

  useEffect(() => {
    const firstName = user?.firstName?.trim() || user?.username?.trim() || "there";
    const greetings = [
      `Hi ${firstName}, what can we make progress on today?`,
      `Welcome back, ${firstName}. What would you like to explore?`,
      `Hi ${firstName}. What is on your mind?`,
      `Good to see you, ${firstName}. How can I help?`,
      `Hello ${firstName}. What should we work through together?`,
    ];
    const key = "chaigpt-greeting-history";
    let used: number[] = [];
    try {
      used = JSON.parse(sessionStorage.getItem(key) || "[]") as number[];
    } catch {
      used = [];
    }
    const available = greetings.map((_, index) => index).filter((index) => !used.includes(index));
    const pool = available.length > 0 ? available : greetings.map((_, index) => index);
    const selected = pool[Math.floor(Math.random() * pool.length)];
    try { sessionStorage.setItem(key, JSON.stringify([...used, selected].slice(-greetings.length))); } catch { /* private mode */ }
    const timer = window.setTimeout(() => setGreeting(greetings[selected]), 0);
    return () => window.clearTimeout(timer);
  }, [user?.firstName, user?.username]);

  return (
    <div className="relative min-h-0 flex-1 overflow-y-auto bg-[radial-gradient(circle_at_50%_20%,color-mix(in_oklch,var(--primary)_12%,transparent),transparent_42%)] px-4 py-10 md:py-12">
      <div className="flex min-h-full flex-col items-center justify-start">
      <Empty className="max-w-2xl border-0">
        <EmptyHeader>
          <EmptyMedia variant="icon" className="size-14 rounded-2xl bg-primary text-primary-foreground shadow-[var(--shadow-soft)]">
            <SparklesIcon className="size-5" />
          </EmptyMedia>
          <EmptyTitle className="max-w-xl text-3xl font-semibold tracking-[-0.03em] sm:text-5xl">
            {greeting}
          </EmptyTitle>
          <EmptyDescription className="max-w-lg text-sm leading-6 sm:text-base">
            Ask anything — powered by OpenRouter with real-time streaming.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>

      </div>
    </div>
  );
}
