import { describe, expect, it } from "bun:test";

import { resolveRedisLockState } from "../features/ai/utils/chat-resilience";

describe("Chat resilience", () => {
  it("distinguishes acquired, contended, and unavailable Redis locks", () => {
    expect(resolveRedisLockState("OK")).toBe("acquired");
    expect(resolveRedisLockState("existing")).toBe("contended");
    expect(resolveRedisLockState(null)).toBe("unavailable");
  });
});
