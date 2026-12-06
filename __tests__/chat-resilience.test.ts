import { describe, expect, it } from "bun:test";

import { parseClientChatMessage, prepareChatHistory, resolveRedisLockState } from "../features/ai/utils/chat-resilience";

describe("Chat resilience", () => {
  it("preserves completed history and only regenerates from a stored user turn", () => {
    const user = { id: "user-1", role: "user" };
    const assistant = { id: "assistant-1", role: "assistant" };
    const stored = [user, assistant];
    const next = { id: "user-2", role: "user" };
    expect(prepareChatHistory(stored, next)).toEqual({
      messages: [...stored, next], supersededIds: [], alreadySaved: false,
    });
    expect(prepareChatHistory(stored, user)).toEqual({
      messages: [user], supersededIds: [assistant.id], alreadySaved: true,
    });
    expect(prepareChatHistory(stored, { ...assistant, role: "user" })).toBeNull();
  });
  it("reconstructs client messages from user text and rejects server-owned parts", () => {
    const message = { id: "m1", role: "user" as const, parts: [{ type: "text" as const, text: "Hello" }] };
    expect(parseClientChatMessage({ ...message, metadata: { attachments: [] } }, 100)).toEqual(message);
    expect(parseClientChatMessage({ ...message, role: "assistant" }, 100)).toBeNull();
    for (const part of [null, { type: "text", text: 42 }, { type: "tool-get_weather" }, { type: "file" }]) {
      expect(parseClientChatMessage({ ...message, parts: [...message.parts, part] }, 100)).toBeNull();
    }
    expect(parseClientChatMessage({ ...message, parts: [...message.parts, ...message.parts] }, 1)).toBeNull();
  });

  it("distinguishes acquired, contended, and unavailable Redis locks", () => {
    expect(resolveRedisLockState("OK")).toBe("acquired");
    expect(resolveRedisLockState("existing")).toBe("contended");
    expect(resolveRedisLockState(null)).toBe("unavailable");
  });

  it("rejects malformed message shapes before any conversion or persistence", () => {
    const base = { id: "m1", role: "user" as const, parts: [{ type: "text" as const, text: "Hello" }] };

    // Missing id, missing role, non-object value
    expect(parseClientChatMessage(null, 100)).toBeNull();
    expect(parseClientChatMessage(undefined, 100)).toBeNull();
    expect(parseClientChatMessage("not an object", 100)).toBeNull();
    expect(parseClientChatMessage({ ...base, id: "" }, 100)).toBeNull();
    expect(parseClientChatMessage({ ...base, id: "x".repeat(101) }, 100)).toBeNull();
    expect(parseClientChatMessage({ ...base, role: "system" }, 100)).toBeNull();
    expect(parseClientChatMessage({ ...base, parts: [] }, 100)).toBeNull();

    // Non-text parts and malformed text parts are all rejected.
    for (const part of [
      { type: "file" },
      { type: "image" },
      { type: "tool-get_weather" },
      { type: "text", text: 42 },
      { type: "text", text: undefined },
      { type: "text" },
      { type: "tool-get_weather", toolCallId: "x" },
    ]) {
      expect(parseClientChatMessage({ ...base, parts: [...base.parts, part] }, 100)).toBeNull();
    }

    // Client metadata (attachments, etc.) is ignored; only text parts survive.
    const withMetadata = {
      ...base,
      metadata: { attachments: [{ id: "a1" }] },
      clientSupplied: "untrusted",
    };
    expect(parseClientChatMessage(withMetadata, 100)).toEqual(base);
  });

  it("enforces the maximum message part limit", () => {
    const base = { id: "m1", role: "user" as const, parts: [{ type: "text" as const, text: "Hello" }] };
    const tooMany = { ...base, parts: Array(101).fill({ type: "text" as const, text: "x" }) };
    expect(parseClientChatMessage(tooMany, 100)).toBeNull();
  });

  it("prepareChatHistory treats a stored assistant turn as not regeneratable", () => {
    const user = { id: "user-1", role: "user" };
    const assistant = { id: "assistant-1", role: "assistant" };
    const stored = [user, assistant];

    // Regenerating from an assistant id returns null (only user turns can be superseded).
    expect(prepareChatHistory(stored, assistant)).toBeNull();
    // An unknown id appends without superseding.
    expect(prepareChatHistory(stored, { id: "user-3", role: "user" })).toEqual({
      messages: [...stored, { id: "user-3", role: "user" }],
      supersededIds: [],
      alreadySaved: false,
    });
  });
});
