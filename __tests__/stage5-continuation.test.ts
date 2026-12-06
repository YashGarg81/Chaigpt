import { describe, expect, it } from "bun:test";
import { buildExtractiveFallbackSummary } from "@/features/context/utils/summarization";
import { shouldPersistMemoryAndSummary } from "@/features/workstream10/temporary-chat";
import { effectiveRole } from "@/features/collaboration/roles";

describe("Stage 5 — Automatic Summarization & Conversation Continuation", () => {
  it("builds extractive fallback summary for continuation", () => {
    const summary = buildExtractiveFallbackSummary([
      { id: "m1", role: "user", text: "User asked about TypeScript generics." },
      { id: "m2", role: "assistant", text: "TypeScript generics allow reusable type-safe components." },
    ]);
    const formatted = JSON.stringify(summary);
    expect(formatted.length).toBeGreaterThan(0);
    expect(formatted).toContain("TypeScript generics");
  });

  it("blocks summary/continuation persistence for Temporary Chats", () => {
    expect(shouldPersistMemoryAndSummary(true)).toBe(false);
    expect(shouldPersistMemoryAndSummary(false)).toBe(true);
  });

  it("enforces OWNER/EDITOR permission for continuation and denies VIEWER/removed", () => {
    const conv = { userId: "owner_1" };
    const members = [
      { userId: "editor_1", role: "EDITOR" as const, removedAt: null },
      { userId: "viewer_1", role: "VIEWER" as const, removedAt: null },
      { userId: "removed_1", role: "EDITOR" as const, removedAt: new Date() },
    ];
    expect(effectiveRole(conv, members, "owner_1")).toBe("OWNER");
    expect(effectiveRole(conv, members, "editor_1")).toBe("EDITOR");
    expect(effectiveRole(conv, members, "viewer_1")).toBe("VIEWER");
    expect(effectiveRole(conv, members, "removed_1")).toBeNull();
  });
});
