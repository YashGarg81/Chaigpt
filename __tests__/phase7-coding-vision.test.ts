import { describe, expect, it } from "bun:test";
import { analyzeCodeSnippet } from "@/features/agents/coding/coding-intelligence";
import { validateImageInput } from "@/features/vision/analysis/visual-intelligence";

describe("Phase 7-D — Coding & Visual Intelligence", () => {
  it("7.5: detects unsafe eval, HTML sinks, and hardcoded secrets without executing code", () => {
    const res = analyzeCodeSnippet(
      `const apiKey = "sk-1234567890";\neval("1+1");\nel.innerHTML = userInput;`
    );
    expect(res.findings.map((f) => f.rule)).toEqual([
      "no-dynamic-eval",
      "no-unsafe-html",
      "no-hardcoded-secrets",
    ]);
  });

  it("7.7: validates supported image MIME types and 10 MB size bounds", () => {
    expect(validateImageInput("image/png", 1024).valid).toBe(true);
    expect(validateImageInput("image/svg+xml", 1024).valid).toBe(false);
    expect(validateImageInput("image/jpeg", 11 * 1024 * 1024).valid).toBe(false);
  });
});
