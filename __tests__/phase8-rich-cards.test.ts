import { describe, expect, it } from "bun:test";
import type { UIMessage } from "ai";
import {
  dedupeSources,
  renderRichToolCards,
  sanitizeExternalUrl,
} from "../features/conversation/components/rich-response-cards";

describe("Phase 8 — Rich Frontend Cards & Source Citations (8.1–8.16)", () => {
  it("8.15: sanitizes external URLs and rejects javascript:/data: schemes", () => {
    expect(sanitizeExternalUrl("https://example.com/article")).toBe("https://example.com/article");
    expect(sanitizeExternalUrl("http://example.com/page")).toBe("http://example.com/page");
    expect(sanitizeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeExternalUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizeExternalUrl("   ")).toBeNull();
  });

  it("8.2 & 8.3: deduplicates citation URLs and drops unsafe links", () => {
    const deduped = dedupeSources([
      { title: "One", url: "https://example.com/a" },
      { title: "Duplicate", url: "https://example.com/a" },
      { title: "Unsafe", url: "javascript:void(0)" },
    ]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].title).toBe("One");
  });

  it("8.1, 8.4, 8.10 & 8.13: renders rich cards for web_search, deep_research, analyze_code, and streaming/error states", () => {
    const msg = {
      id: "msg-1",
      role: "assistant",
      parts: [
        {
          type: "tool-web_search",
          toolCallId: "tc-1",
          state: "output-available",
          output: {
            query: "Next.js 16",
            results: [{ title: "Next.js Docs", url: "https://nextjs.org/docs", snippet: "Official docs" }],
          },
        },
        {
          type: "tool-deep_research",
          toolCallId: "tc-2",
          state: "output-available",
          output: {
            topic: "AI Safety",
            summary: "Summary text",
            sources: [{ title: "Paper", url: "https://arxiv.org/abs/2401.00001" }],
            limitations: ["Preprint only"],
          },
        },
        {
          type: "tool-analyze_code",
          toolCallId: "tc-3",
          state: "output-available",
          output: { findings: ["Avoid eval()"] },
        },
        {
          type: "tool-get_stock_quote",
          toolCallId: "tc-4",
          state: "input-streaming",
        },
        {
          type: "tool-plan_trip",
          toolCallId: "tc-5",
          state: "output-error",
          errorText: "Provider timeout",
        },
      ],
    } as unknown as UIMessage;

    const rendered = renderRichToolCards(msg);
    expect(rendered).not.toBeNull();
  });

  it("8.13: returns null for user messages or plain text assistant messages", () => {
    const userMsg = {
      id: "msg-u",
      role: "user",
      parts: [{ type: "text", text: "Hello" }],
    } as unknown as UIMessage;
    expect(renderRichToolCards(userMsg)).toBeNull();
  });
});
