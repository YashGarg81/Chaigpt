import { describe, expect, test } from "bun:test";
import { chunkDocumentText, rankKeywordMatches } from "@/features/documents/chunking";
import { assertMemorySafe, containsSensitiveSecret } from "@/features/memory/service";

describe("Personal AI OS foundation", () => {
  test("chunks documents with bounded overlap and stable offsets", () => {
    const chunks = chunkDocumentText("alpha ".repeat(500), 100, 20);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]?.sequence).toBe(0);
    expect(chunks[1]?.startOffset).toBeLessThan(chunks[0]?.endOffset ?? 0);
  });
  test("ranks keyword matches without exposing other records", () => {
    const result = rankKeywordMatches([{ id: "a", text: "Project alpha decision", sequence: 0, page: null }, { id: "b", text: "Unrelated note", sequence: 1, page: null }], "alpha decision");
    expect(result.map((item) => item.id)).toEqual(["a"]);
  });
  test("rejects credential-shaped memory", () => {
    expect(containsSensitiveSecret("api_key=secret-value")).toBe(true);
    expect(() => assertMemorySafe("password: hunter2")).toThrow();
  });
});
