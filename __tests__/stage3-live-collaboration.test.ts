import { describe, expect, it } from "bun:test";
import { effectiveRole, hasActiveCollaborator } from "@/features/collaboration/roles";
import {
  abortActiveGeneration,
  registerActiveGenerationAbort,
} from "@/features/collaboration/generation";
import { checkRateLimit } from "@/lib/rate-limit";

describe("Stage 3 — Live Collaboration & Shared AI Generation (Unit / Mocked)", () => {
  it("does not classify the owner-only membership backfill as a collaboration", () => {
    expect(hasActiveCollaborator("owner_1", [
      { userId: "owner_1", removedAt: null },
    ])).toBe(false);
    expect(hasActiveCollaborator("owner_1", [
      { userId: "owner_1", removedAt: null },
      { userId: "editor_1", removedAt: null },
    ])).toBe(true);
    expect(hasActiveCollaborator("owner_1", [
      { userId: "owner_1", removedAt: null },
      { userId: "editor_1", removedAt: new Date() },
    ])).toBe(false);
  });

  it("enforces OWNER, EDITOR, VIEWER, and removed-member denial via effectiveRole", () => {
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
    expect(effectiveRole(conv, members, "stranger_1")).toBeNull();
    expect(effectiveRole(conv, members, "")).toBeNull();
  });

  it("propagates AbortController cancellation only for exact matching generationId", () => {
    const c1 = new AbortController();
    const c2 = new AbortController();
    const cleanup1 = registerActiveGenerationAbort("gen_1", c1);
    const cleanup2 = registerActiveGenerationAbort("gen_2", c2);

    expect(abortActiveGeneration("gen_wrong")).toBe(false);
    expect(c1.signal.aborted).toBe(false);
    expect(c2.signal.aborted).toBe(false);

    expect(abortActiveGeneration("gen_1")).toBe(true);
    expect(c1.signal.aborted).toBe(true);
    expect(c2.signal.aborted).toBe(false);

    cleanup1();
    cleanup2();
    expect(abortActiveGeneration("gen_2")).toBe(false);
  });

  it("handles concurrent presence rate-limit checks without throwing", async () => {
    const results = await Promise.all(
      Array.from({ length: 3 }, (_, i) =>
        checkRateLimit(`presence:conv_test:user_${i}`, 30, 60_000)
      )
    );
    expect(results).toHaveLength(3);
    for (const r of results) {
      expect(typeof r.allowed).toBe("boolean");
    }
  });
});
