"use client";

import * as React from "react";
import type { UIMessage } from "ai";

/** 8.15: Validates external URLs, rejecting javascript:, data:, and unsafe schemes. */
export function sanitizeExternalUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export interface CitationSource {
  title: string;
  url: string;
  domain?: string;
  publishedAt?: string;
  snippet?: string;
}

/** 8.2 & 8.3: Deduplicates source citations by normalized URL. */
export function dedupeSources(items: CitationSource[]): CitationSource[] {
  const seen = new Set<string>();
  const out: CitationSource[] = [];
  for (const item of items) {
    const safeUrl = sanitizeExternalUrl(item.url);
    if (!safeUrl || seen.has(safeUrl)) continue;
    seen.add(safeUrl);
    out.push({ ...item, url: safeUrl });
  }
  return out;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** 8.16 & 8.12: Reusable card shell with expand/collapse, copy, and source attribution. */
function RichCardShell({
  title,
  badge,
  attribution,
  timestamp,
  copyText,
  children,
}: {
  title: string;
  badge: string;
  attribution?: string | null;
  timestamp?: string | null;
  copyText?: string;
  children: React.ReactNode;
}) {
  const [expanded, setExpanded] = React.useState(true);
  const [copied, setCopied] = React.useState(false);

  async function handleCopy() {
    if (!copyText || typeof navigator === "undefined" || !navigator.clipboard) return;
    await navigator.clipboard.writeText(copyText).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="my-2 rounded-xl border border-border bg-card/80 p-3.5 text-xs shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="rounded bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">
            {badge}
          </span>
          <h4 className="font-semibold text-foreground">{title}</h4>
        </div>
        <div className="flex items-center gap-1.5">
          {copyText && (
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="rounded border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
            >
              {copied ? "Copied" : "Copy"}
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            aria-expanded={expanded}
            className="rounded border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
          >
            {expanded ? "Collapse" : "Expand"}
          </button>
        </div>
      </div>

      {expanded && <div className="mt-2.5 space-y-2 text-foreground/90">{children}</div>}

      {(attribution || timestamp) && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
          <span>{attribution ?? "Verified tool output"}</span>
          {timestamp && <span>{timestamp}</span>}
        </div>
      )}
    </div>
  );
}

/** 8.1–8.16: Renders rich structured cards for Phase 8 tool outputs in a UIMessage. */
export function renderRichToolCards(message: UIMessage): React.ReactNode {
  if (message.role !== "assistant" || !Array.isArray(message.parts)) return null;

  const cards: React.ReactNode[] = [];

  message.parts.forEach((rawPart, index) => {
    const part = rawPart as Record<string, unknown>;
    const type = typeof part.type === "string" ? part.type : "";
    const toolName =
      type === "dynamic-tool" && typeof part.toolName === "string"
        ? part.toolName
        : type.startsWith("tool-")
          ? type.slice(5)
          : null;

    if (!toolName) return;
    if (
      toolName === "geocode_weather_location" ||
      toolName === "get_weather" ||
      toolName === "convert_currency"
    ) {
      return; // Handled by weather-currency-cards.tsx
    }

    const state = typeof part.state === "string" ? part.state : "";
    const key = `${message.id}-rich-${toolName}-${index}`;

    if (state === "input-streaming" || state === "input-available") {
      const progressLabel =
        toolName === "deep_research"
          ? "Running Tavily research & aggregating sources..."
          : toolName === "web_search"
            ? "Searching Tavily web index..."
            : `Executing ${toolName.replaceAll("_", " ")}...`;
      cards.push(
        <div
          key={key}
          role="status"
          aria-live="polite"
          className="my-2 flex items-center gap-2 rounded-xl border border-border/60 bg-muted/30 p-3 text-xs text-muted-foreground"
        >
          <span className="inline-block size-2 animate-pulse rounded-full bg-primary" aria-hidden="true" />
          <span>{progressLabel}</span>
        </div>
      );
      return;
    }

    if (state === "output-error") {
      cards.push(
        <RichCardShell key={key} title={toolName.replaceAll("_", " ")} badge="Error">
          <p className="text-destructive">{str(part.errorText) ?? "Tool execution failed."}</p>
        </RichCardShell>
      );
      return;
    }

    if (state !== "output-available" || !isRecord(part.output)) return;
    const output = part.output;

    // 8.2 & 8.3: Search Result Cards + Citations
    if (toolName === "web_search" && Array.isArray(output.results)) {
      const sources = dedupeSources(
        output.results
          .filter(isRecord)
          .map((r) => ({
            title: str(r.title) ?? "Untitled source",
            url: str(r.url) ?? "",
            domain: str(r.domain) ?? undefined,
            publishedAt: str(r.publishedDate) ?? undefined,
            snippet: str(r.snippet) ?? str(r.content) ?? undefined,
          }))
      );
      cards.push(
        <RichCardShell
          key={key}
          title={str(output.query) ?? "Web Search Results"}
          badge="Search"
          attribution="Tavily Web Search"
          copyText={sources.map((s, i) => `[${i + 1}] ${s.title} - ${s.url}`).join("\n")}
        >
          {sources.length === 0 ? (
            <p className="text-muted-foreground">No verified sources returned.</p>
          ) : (
            <ul className="space-y-2">
              {sources.map((s, i) => (
                <li key={s.url} className="rounded-md border border-border/60 bg-background/60 p-2">
                  <div className="flex items-start justify-between gap-2">
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-primary hover:underline"
                    >
                      [{i + 1}] {s.title}
                    </a>
                    {s.publishedAt && (
                      <span className="shrink-0 text-[10px] text-muted-foreground">{s.publishedAt}</span>
                    )}
                  </div>
                  {s.snippet && <p className="mt-1 text-muted-foreground">{s.snippet}</p>}
                </li>
              ))}
            </ul>
          )}
        </RichCardShell>
      );
      return;
    }

    // 8.4: Deep Research Cards
    if (toolName === "deep_research") {
      const title = str(output.objective) ?? str(output.topic) ?? "Deep Research";
      if (output.cancelled === true) {
        cards.push(
          <RichCardShell key={key} title={title} badge="Cancelled" attribution="Tavily Deep Research">
            <p className="text-muted-foreground">
              {str(output.error) ?? "Research was cancelled before completion."}
            </p>
          </RichCardShell>
        );
        return;
      }
      if (str(output.error)) {
        cards.push(
          <RichCardShell key={key} title={title} badge="Error" attribution="Tavily Deep Research">
            <p className="text-destructive">{str(output.error)}</p>
          </RichCardShell>
        );
        return;
      }
      const summaryText = str(output.executiveSummary) ?? str(output.summary);
      const sources = Array.isArray(output.sources)
        ? dedupeSources(
            output.sources.filter(isRecord).map((s) => ({
              title: str(s.title) ?? "Source",
              url: str(s.url) ?? "",
              domain: str(s.domain) ?? undefined,
              publishedAt: str(s.publishedDate) ?? str(s.publishedAt) ?? undefined,
              snippet: str(s.snippet) ?? undefined,
            }))
          )
        : [];
      const freshness = str(output.freshness);
      const attribution = freshness ? `Tavily Deep Research (${freshness})` : "Tavily Deep Research";
      cards.push(
        <RichCardShell
          key={key}
          title={title}
          badge="Research"
          attribution={attribution}
          timestamp={str(output.retrievedAt)}
          copyText={summaryText ?? undefined}
        >
          {summaryText && <p>{summaryText}</p>}
          {Array.isArray(output.limitations) && output.limitations.length > 0 && (
            <p className="text-amber-600">
              Limitations: {output.limitations.map(String).join("; ")}
            </p>
          )}
          {sources.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {sources.map((s, i) => (
                <a
                  key={s.url}
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={s.snippet ?? s.domain ?? s.url}
                  className="rounded border border-border px-2 py-0.5 text-[11px] text-primary hover:underline"
                >
                  [{i + 1}] {s.title}
                </a>
              ))}
            </div>
          )}
        </RichCardShell>
      );
      return;
    }

    // 8.7: Finance & Market Cards
    if (toolName === "get_stock_quote" || toolName === "search_stock_symbols") {
      const data = isRecord(output.data) ? output.data : output;
      cards.push(
        <RichCardShell
          key={key}
          title={str(data.symbol) ?? "Market Quote"}
          badge="Finance"
          attribution="Alpha Vantage (Delayed/Reference)"
          timestamp={str(output.retrievedAt)}
        >
          <p>
            Price: <strong>{str(data.price) ?? String(data.price ?? "Unavailable")}</strong>{" "}
            {str(data.currency) ?? ""}
          </p>
        </RichCardShell>
      );
      return;
    }

    // 8.10: Coding Intelligence Cards
    if (toolName === "analyze_code") {
      const findings = Array.isArray(output.findings) ? output.findings : [];
      cards.push(
        <RichCardShell
          key={key}
          title="Code Security & Quality Analysis"
          badge="Coding"
          copyText={JSON.stringify(findings, null, 2)}
        >
          {findings.length === 0 ? (
            <p className="text-emerald-600">No static security issues detected.</p>
          ) : (
            <ul className="list-disc pl-4 space-y-1">
              {findings.map((f, i) => (
                <li key={i}>{typeof f === "string" ? f : JSON.stringify(f)}</li>
              ))}
            </ul>
          )}
        </RichCardShell>
      );
      return;
    }

    // 8.8: Maps & Places Cards
    if (
      toolName === "search_places" ||
      toolName === "nearby_places" ||
      toolName === "get_directions" ||
      toolName === "plan_trip" ||
      toolName === "compare_places"
    ) {
      cards.push(
        <RichCardShell
          key={key}
          title={toolName.replaceAll("_", " ")}
          badge="Ola Maps"
          attribution="Ola Maps"
          timestamp={str(output.retrievedAt)}
        >
          <p className="text-muted-foreground">
            {str(output.summary) ?? "Structured Ola Maps result available."}
          </p>
        </RichCardShell>
      );
    }
  });

  if (cards.length === 0) return null;
  return <div className="space-y-1">{cards}</div>;
}
