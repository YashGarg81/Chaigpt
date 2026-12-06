import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import { runDeepResearch } from "@/features/research/planning/deep-research";
import {
  deduplicateAndFilterSearchResults,
  normalizeUrlForDedupe,
} from "@/features/realtime/providers/tavily";
import {
  dedupeSources,
  renderRichToolCards,
  sanitizeExternalUrl,
} from "@/features/conversation/components/rich-response-cards";
import { getRegisteredChatTools } from "@/features/tools/utils/tool-registry";

describe("Workstream 5 — Search & Deep Research", () => {
  it("normalizes and deduplicates URLs while rejecting unsafe/private URLs", () => {
    expect(normalizeUrlForDedupe("https://EXAMPLE.com:443/path?a=1#frag")).toBe(
      "https://example.com/path?a=1"
    );
    expect(sanitizeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeExternalUrl("https://example.com/article")).toBe(
      "https://example.com/article"
    );

    const deduped = dedupeSources([
      { title: "A", url: "https://example.com/1" },
      { title: "A dup", url: "https://example.com/1" },
      { title: "Bad", url: "javascript:alert(1)" },
    ]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0]?.title).toBe("A");

    const filtered = deduplicateAndFilterSearchResults(
      [
        { title: "Public", url: "https://example.com/a", content: "hello" },
        { title: "Dup", url: "https://EXAMPLE.com:443/a#top", content: "dup" },
        { title: "Local", url: "http://127.0.0.1:8080/secret", content: "ssrf" },
      ],
      5
    );
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.domain).toBe("example.com");
  });

  it("propagates AbortSignal cancellation in runDeepResearch and deep_research tool", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      runDeepResearch("test objective", {
        userId: "user_1",
        conversationId: "conv_1",
        requestId: "req_1",
        signal: controller.signal,
      })
    ).rejects.toThrow("Research cancelled by user");

    const tools = getRegisteredChatTools({
      userId: "user_1",
      conversationId: "conv_1",
      signal: controller.signal,
    });
    const res = await tools.deep_research.execute!(
      { objective: "test objective" },
      { toolCallId: "tc-1", messages: [], abortSignal: controller.signal, context: {} }
    );
    expect(res).toMatchObject({
      cancelled: true,
      doNotFabricate: true,
    });
  });

  it("renders deep_research card with objective, executiveSummary, freshness, limitations, and citations", () => {
    const msg: UIMessage = {
      id: "m1",
      role: "assistant",
      parts: [
        {
          type: "tool-deep_research",
          toolCallId: "tc1",
          state: "output-available",
          input: { objective: "Quantum error correction" },
          output: {
            objective: "Quantum error correction",
            executiveSummary: "Retrieved 2 verified source(s) across 2 domain(s).",
            freshness: "live",
            retrievedAt: "2026-12-03T12:00:00.000Z",
            limitations: ["Evidence is preliminary."],
            sources: [
              { title: "Nature Paper", url: "https://nature.com/qec", domain: "nature.com" },
              { title: "ArXiv Preprint", url: "https://arxiv.org/abs/1234", domain: "arxiv.org" },
            ],
          },
        } as unknown as UIMessage["parts"][number],
      ],
    };

    const html = renderToStaticMarkup(renderRichToolCards(msg) as React.ReactElement);
    expect(html).toContain("Quantum error correction");
    expect(html).toContain("Retrieved 2 verified source(s) across 2 domain(s).");
    expect(html).toContain("Tavily Deep Research (live)");
    expect(html).toContain("Evidence is preliminary.");
    expect(html).toContain("[1] Nature Paper");
    expect(html).toContain("[2] ArXiv Preprint");
  });

  it("preserves legacy topic/summary compatibility and renders cancelled, error, and progress states", () => {
    const legacyMsg: UIMessage = {
      id: "m2",
      role: "assistant",
      parts: [
        {
          type: "tool-deep_research",
          toolCallId: "tc2",
          state: "output-available",
          input: {},
          output: {
            topic: "Legacy Topic",
            summary: "Legacy summary text.",
            sources: [],
          },
        } as unknown as UIMessage["parts"][number],
      ],
    };
    const legacyHtml = renderToStaticMarkup(renderRichToolCards(legacyMsg) as React.ReactElement);
    expect(legacyHtml).toContain("Legacy Topic");
    expect(legacyHtml).toContain("Legacy summary text.");

    const cancelledMsg: UIMessage = {
      id: "m3",
      role: "assistant",
      parts: [
        {
          type: "tool-deep_research",
          toolCallId: "tc3",
          state: "output-available",
          input: {},
          output: {
            objective: "Cancelled Topic",
            cancelled: true,
            error: "Research cancelled by user",
          },
        } as unknown as UIMessage["parts"][number],
      ],
    };
    const cancelledHtml = renderToStaticMarkup(renderRichToolCards(cancelledMsg) as React.ReactElement);
    expect(cancelledHtml).toContain("Cancelled");
    expect(cancelledHtml).toContain("Research cancelled by user");

    const progressMsg: UIMessage = {
      id: "m4",
      role: "assistant",
      parts: [
        {
          type: "tool-deep_research",
          toolCallId: "tc4",
          state: "input-available",
          input: { objective: "In progress" },
        } as unknown as UIMessage["parts"][number],
      ],
    };
    const progressHtml = renderToStaticMarkup(renderRichToolCards(progressMsg) as React.ReactElement);
    expect(progressHtml).toContain("Running Tavily research &amp; aggregating sources...");
  });
});
