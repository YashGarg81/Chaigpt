import { describe, expect, test } from "bun:test";
import { sanitizeSharedMessage, sanitizeSharedSnapshot, SHAREABLE_MESSAGE_ROLES } from "../features/share/utils/share-snapshot";
import { COMPLETE_LUA, RECORD_CREATED_LUA, RELEASE_PENDING_LUA, completedConversationId, createdConversationId, createdValue, doneValue, isCreated, isPending, newPendingToken } from "../lib/share-idempotency";

describe("share role allowlist", () => {
  test("only user/assistant are shareable", () => {
    expect([...SHAREABLE_MESSAGE_ROLES].sort()).toEqual(["assistant", "user"]);
  });
  test("system/tool/unknown are omitted, never converted to user", () => {
    expect(sanitizeSharedMessage({ role: "system", content: "x" })).toBeNull();
    expect(sanitizeSharedMessage({ role: "tool", content: "x" })).toBeNull();
    expect(sanitizeSharedMessage({ role: "developer", content: "x" })).toBeNull();
    expect(sanitizeSharedMessage({ role: "weird", content: "x" })).toBeNull();
    expect(sanitizeSharedMessage({ content: "x" })).toBeNull();
  });
  test("internal fields and parts are stripped; visible content kept", () => {
    const m = sanitizeSharedMessage({
      id: "1", role: "user", content: "hi", createdAt: "2024-01-01T00:00:00.000Z",
      metadata: { secret: 1 }, systemPrompt: "hidden", parts: [{ type: "tool", ...{ toolCallId: "x" } }], credentials: "k",
    });
    expect(m).toEqual({ id: "1", role: "user", content: "hi", createdAt: "2024-01-01T00:00:00.000Z" });
    expect((m as unknown as { metadata?: unknown }).metadata).toBeUndefined();
    expect((m as unknown as { parts?: unknown }).parts).toBeUndefined();
  });
  test("existing snapshot sanitized", () => {
    const s = sanitizeSharedSnapshot({
      title: "t", branchId: "main",
      messages: [
        { id: "a", role: "user", content: "ok" },
        { id: "b", role: "system", content: "hidden" },
        { id: "c", role: "assistant", content: "reply" },
        { id: "d", role: "tool", content: "t" },
      ],
    });
    expect(s.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(s.messages.map((m) => m.content)).toEqual(["ok", "reply"]);
  });
});

describe("redis idempotency state", () => {
  test("pending vs done parsing", () => {
    const p = newPendingToken();
    expect(isPending(p)).toBe(true);
    expect(completedConversationId(p)).toBeNull();
    const d = doneValue("conv123");
    expect(isPending(d)).toBe(false);
    expect(completedConversationId(d)).toBe("conv123");
    expect(completedConversationId("random")).toBeNull();
  });
  test("created recoverable state parses + safe atomic scripts", () => {
    const owner = newPendingToken();
    const created = createdValue(owner, "conv9");
    expect(isCreated(created)).toBe(true);
    expect(createdConversationId(created)).toBe("conv9");
    expect(RECORD_CREATED_LUA).toContain("ARGV[1]");
  });
  test("safe atomic compare-and-delete / complete scripts", () => {
    expect(RELEASE_PENDING_LUA).toContain("ARGV[1]");
    expect(RELEASE_PENDING_LUA).not.toContain("redis.call('del',KEYS[1]) and");
    expect(COMPLETE_LUA).toContain("redis.call('get', KEYS[1]) == ARGV[1]");
    expect(COMPLETE_LUA).toContain("'EX'");
  });
});

