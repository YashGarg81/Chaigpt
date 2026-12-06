"use client";

import { useState } from "react";
import { ArrowUp, Check, ChevronDown, Search, Settings2, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

type Direction = "citrus" | "monsoon";
type Screen = "landing" | "chat" | "settings";

const directions = {
  citrus: {
    name: "Citrus Ledger",
    mood: "Bright, operational, and warm",
    palette: "Mineral paper · turmeric · graphite · tea-leaf green",
    primary: "#c88716",
    surface: "bg-[#fbfaf6] text-[#24231f]",
    panel: "bg-[#fffefa] border-[#ded8ca]",
    accent: "bg-[#e9f0e4] text-[#23432c]",
  },
  monsoon: {
    name: "Monsoon Workshop",
    mood: "Focused, technical, and atmospheric",
    palette: "Ink navy · rain blue · oxidized copper · cloud",
    primary: "#b8784d",
    surface: "bg-[#eef3f4] text-[#18252d]",
    panel: "bg-[#f8fbfb] border-[#cbd8dc]",
    accent: "bg-[#dbeaf0] text-[#234858]",
  },
} as const;

function Preview({ direction, screen }: { direction: Direction; screen: Screen }) {
  const theme = directions[direction];
  return (
    <div className={cn("min-h-[540px] overflow-hidden rounded-3xl border p-4 shadow-sm", theme.surface)}>
      <div className="mb-5 flex items-center justify-between border-b border-black/10 pb-3">
        <div className="flex items-center gap-2 font-semibold"><span className="grid size-8 place-items-center rounded-xl text-white" style={{ backgroundColor: theme.primary }}><Sparkles className="size-4" /></span>ChaiGPT</div>
        <div className="flex items-center gap-2 text-xs opacity-70"><Search className="size-4" /><span>⌘ K</span><Button size="sm" variant="outline" className="rounded-full">Sign in</Button></div>
      </div>
      {screen === "landing" ? <div className="grid gap-10 py-12 md:grid-cols-[1.15fr_.85fr] md:items-center">
        <div className="space-y-5"><Badge variant="outline" className="rounded-full">Your thinking, in one place</Badge><h3 className="text-4xl font-semibold leading-[1.02] tracking-tight">Turn scattered thoughts into useful momentum.</h3><p className="max-w-md text-sm leading-6 opacity-70">Chat, research, build, and organize work without losing the thread.</p><div className="flex gap-2"><Button style={{ backgroundColor: theme.primary }} className="text-white">Start a chat</Button><Button variant="outline">Explore workspace</Button></div></div>
        <div className={cn("rounded-3xl border p-4", theme.panel)}><div className="mb-8 flex items-center justify-between text-xs opacity-60"><span>Today / Focus</span><span>09:42</span></div><div className="space-y-3"><div className="ml-auto max-w-[80%] rounded-2xl rounded-br-md p-3 text-sm text-white" style={{ backgroundColor: theme.primary }}>Plan my research sprint for this week.</div><div className={cn("max-w-[88%] rounded-2xl rounded-bl-md p-3 text-sm", theme.accent)}>Here is a clear starting point, with the first three actions ready.</div></div></div>
      </div> : screen === "chat" ? <div className="grid min-h-[430px] grid-cols-[150px_1fr] gap-4"><aside className={cn("hidden rounded-2xl border p-3 text-xs md:block", theme.panel)}><Button className="mb-4 w-full text-xs" style={{ backgroundColor: theme.primary }}>+ New chat</Button><p className="mb-2 opacity-50">TODAY</p><p className="rounded-lg p-2 font-medium" style={{ backgroundColor: `${theme.primary}22` }}>Research plan</p><p className="p-2 opacity-60">Product notes</p></aside><section className="flex min-w-0 flex-col"><div className="mb-4 flex items-center justify-between"><div><p className="text-[10px] font-semibold uppercase tracking-[.2em]" style={{ color: theme.primary }}>Chat</p><h3 className="font-semibold">Research plan</h3></div><Button variant="outline" size="sm"><Settings2 className="mr-1 size-3" />Model</Button></div><div className="flex-1 space-y-4 text-sm"><div className="ml-auto max-w-[78%] rounded-2xl p-3 text-white" style={{ backgroundColor: theme.primary }}>Help me turn this into a practical week.</div><div className={cn("max-w-[86%] rounded-2xl border p-3 leading-6", theme.panel)}>Start with one outcome, then map the smallest repeatable actions that support it.</div></div><div className={cn("mt-5 flex items-center gap-2 rounded-2xl border p-2", theme.panel)}><span className="flex-1 px-2 text-sm opacity-50">Message ChaiGPT...</span><Button size="icon" style={{ backgroundColor: theme.primary }} className="text-white"><ArrowUp className="size-4" /></Button></div></section></div> : <div className="grid gap-5 py-5 md:grid-cols-[180px_1fr]"><nav className="space-y-1 text-sm"><p className="mb-3 text-xs font-semibold uppercase tracking-widest opacity-50">Settings</p>{["General", "Appearance", "Models", "Memory", "Data controls"].map((item, index) => <p key={item} className={cn("rounded-lg px-3 py-2", index === 1 && theme.accent)}>{item}</p>)}</nav><section className={cn("rounded-2xl border p-5", theme.panel)}><div className="mb-6 flex items-center justify-between"><div><h3 className="font-semibold">Appearance</h3><p className="text-xs opacity-60">Make ChaiGPT feel like yours.</p></div><Check className="size-4" style={{ color: theme.primary }} /></div><div className="space-y-3"><div className="flex items-center justify-between rounded-xl border border-black/10 p-3 text-sm"><span>Theme</span><span className="flex items-center gap-1 opacity-60">System <ChevronDown className="size-3" /></span></div><div className="flex items-center justify-between rounded-xl border border-black/10 p-3 text-sm"><span>Compact density</span><span className="size-5 rounded-full" style={{ backgroundColor: theme.primary }} /></div></div></section></div>}
    </div>
  );
}

export default function DesignDirectionsPage() {
  const [direction, setDirection] = useState<Direction>("monsoon");
  const [screen, setScreen] = useState<Screen>("landing");
  const theme = directions[direction];
  return (
    <main className="min-h-screen bg-background px-5 py-10 text-foreground md:px-10">
      <div className="mx-auto max-w-7xl space-y-8">
        <header className="max-w-3xl space-y-3"><Badge variant="outline">Phase 1 / Direction lab</Badge><h1 className="text-4xl font-semibold tracking-tight md:text-6xl">Choose the atmosphere for ChaiGPT.</h1><p className="text-muted-foreground">Two static directions, three core screens, one shared interaction language. This prototype is development-only and contains no production behavior.</p></header>
        <div className="grid gap-4 md:grid-cols-2">
          {(Object.keys(directions) as Direction[]).map((key) => <button type="button" key={key} onClick={() => setDirection(key)} className={cn("rounded-2xl border p-5 text-left transition-colors", direction === key ? "border-primary ring-2 ring-primary/20" : "border-border hover:bg-muted")}><div className="mb-4 flex items-center justify-between"><div><p className="font-semibold">{directions[key].name}</p><p className="text-sm text-muted-foreground">{directions[key].mood}</p></div>{direction === key && <Check className="size-5 text-primary" />}</div><p className="text-xs text-muted-foreground">{directions[key].palette}</p></button>)}
        </div>
        <Card><CardHeader className="gap-4 md:flex-row md:items-center md:justify-between"><CardTitle>{theme.name} previews</CardTitle><div className="flex flex-wrap gap-2">{(["landing", "chat", "settings"] as Screen[]).map((key) => <Button key={key} size="sm" variant={screen === key ? "default" : "outline"} onClick={() => setScreen(key)}>{key[0].toUpperCase() + key.slice(1)}</Button>)}</div></CardHeader><CardContent><Preview direction={direction} screen={screen} /></CardContent></Card>
        <p className="text-sm text-muted-foreground">Selected direction: Monsoon Workshop. It gives research, tasks, and agent actions a technical visual hierarchy while keeping chat calm and readable.</p>
      </div>
    </main>
  );
}
