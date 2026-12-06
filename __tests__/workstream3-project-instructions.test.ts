import { describe, expect, it } from "bun:test";
import { resolveProjectGuidance } from "../features/context/utils/project-instructions";

describe("Workstream 3 — Production Project Instructions Helper", () => {
  it("returns empty string immediately for ungrouped conversations (null/undefined folderId)", async () => {
    expect(await resolveProjectGuidance("user-1", null)).toBe("");
    expect(await resolveProjectGuidance("user-1", undefined)).toBe("");
  });
});
