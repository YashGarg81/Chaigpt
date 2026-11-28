import { describe, expect, it } from "bun:test";

process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";

function makeMessages(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `msg_${i + 1}`,
    role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
    text: `Message ${i + 1}`,
  }));
}

describe("Conversation Memory, Progressive Summarization & Token Usage", () => {
  it("uses 20-message threshold and retains latest 4 messages", async () => {
    const { DEFAULT_LATEST_FULL_MESSAGES, DEFAULT_SUMMARY_THRESHOLD } = await import(
      "../features/context/services/context-assembler"
    );
    const { DEFAULT_MONTHLY_TOKEN_LIMIT } = await import(
      "../features/usage/services/usage-service"
    );
    expect(DEFAULT_SUMMARY_THRESHOLD).toBe(20);
    expect(DEFAULT_LATEST_FULL_MESSAGES).toBe(4);
    expect(DEFAULT_MONTHLY_TOKEN_LIMIT).toBe(500_000);
  });

  it("slices only newly uncovered messages at 20, 40, and 60 messages", async () => {
    const { DEFAULT_LATEST_FULL_MESSAGES, selectUncoveredMessages } = await import(
      "../features/context/services/context-assembler"
    );
    const msgs20 = makeMessages(20);
    const eligible20 = msgs20.slice(0, -DEFAULT_LATEST_FULL_MESSAGES);
    expect(eligible20).toHaveLength(16);
    expect(selectUncoveredMessages(eligible20, null)).toHaveLength(16);

    const msgs40 = makeMessages(40);
    const eligible40 = msgs40.slice(0, -DEFAULT_LATEST_FULL_MESSAGES);
    const uncovered40 = selectUncoveredMessages(eligible40, "msg_16");
    expect(uncovered40).toHaveLength(20);
    expect(uncovered40[0]?.id).toBe("msg_17");
    expect(uncovered40[uncovered40.length - 1]?.id).toBe("msg_36");

    const msgs60 = makeMessages(60);
    const eligible60 = msgs60.slice(0, -DEFAULT_LATEST_FULL_MESSAGES);
    const uncovered60 = selectUncoveredMessages(eligible60, "msg_36");
    expect(uncovered60).toHaveLength(20);
    expect(uncovered60[0]?.id).toBe("msg_37");
    expect(uncovered60[uncovered60.length - 1]?.id).toBe("msg_56");
  });

  it("handles Unicode/Hindi, code-heavy, and empty messages in extractive fallback", async () => {
    const { buildExtractiveFallbackSummary } = await import(
      "../features/context/utils/summarization"
    );
    const summary = buildExtractiveFallbackSummary([
      { id: "1", role: "user", text: "नमस्ते ChaiGPT, कृपया TypeScript कोड लिखें" },
      { id: "2", role: "assistant", text: "```ts\nexport const x = 1;\n```" },
      { id: "3", role: "user", text: "   " },
    ]);
    expect(summary.conversationGoal).toContain("नमस्ते");
    expect(summary.importantFacts.some((f) => f.includes("export const x = 1"))).toBe(true);
  });

  it("skips recording zero-token usage in recordTokenUsage", async () => {
    const { recordTokenUsage } = await import("../features/usage/services/usage-service");
    const res = await recordTokenUsage({
      userId: "u1",
      conversationId: "c1",
      requestId: "req_zero",
      modelId: "openrouter/free",
      inputTokens: 0,
      outputTokens: 0,
      isEstimated: false,
    });
    expect(res).toEqual({ recorded: false });
  });
});
