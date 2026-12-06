import { describe, expect, it } from "bun:test";
import {
  deleteUserMemory,
  retrieveRelevantMemories,
  upsertUserMemory,
  type MemoryEntry,
} from "@/features/intelligence/memory/memory-manager";

describe("Phase 7.2 — Long-Term Memory Intelligence", () => {
  it("stores non-sensitive memories, rejects secrets, and enforces user isolation", () => {
    let store: MemoryEntry[] = [];
    const secret = upsertUserMemory(store, {
      userId: "u1",
      category: "technical_decisions",
      content: "My API key is sk-12345",
    });
    expect(secret.accepted).toBe(false);

    const added = upsertUserMemory(store, {
      userId: "u1",
      category: "projects",
      content: "ChaiGPT uses Ola Maps exclusively",
      sourceConversationId: "c1",
    });
    expect(added.accepted).toBe(true);
    store = added.store;

    const u1Results = retrieveRelevantMemories(store, "u1", "Ola Maps");
    expect(u1Results).toHaveLength(1);
    expect(retrieveRelevantMemories(store, "u2", "Ola Maps")).toHaveLength(0);

    expect(deleteUserMemory(store, "u2", u1Results[0].id).deleted).toBe(false);
    expect(deleteUserMemory(store, "u1", u1Results[0].id).deleted).toBe(true);
  });
});
