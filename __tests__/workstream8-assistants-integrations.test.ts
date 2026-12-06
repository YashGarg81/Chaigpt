import { describe, expect, it } from "bun:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CreateAssistantSchema,
  filterAllowedTools,
} from "@/features/workstream8/assistant-validation";
import { Workstream8Studio } from "@/features/workstream8/components/workstream8-studio";

describe("Workstream 8 — Custom Assistants & Integrations", () => {
  it("validates assistant configuration and rejects unknown tool names", () => {
    const valid = CreateAssistantSchema.safeParse({
      name: "Research Helper",
      instructions: "Summarize concisely.",
      allowedTools: ["web_search", "deep_research"],
    });
    expect(valid.success).toBe(true);

    const invalid = CreateAssistantSchema.safeParse({
      name: "Malicious Helper",
      allowedTools: ["arbitrary_shell_exec"],
    });
    expect(invalid.success).toBe(false);
  });

  it("enforces server-side tool allowlist via filterAllowedTools", () => {
    const mockTools = {
      web_search: { execute: () => {} },
      deep_research: { execute: () => {} },
      analyze_code: { execute: () => {} },
    };
    const filtered = filterAllowedTools(mockTools, ["web_search", "unknown_tool"]);
    expect(Object.keys(filtered)).toEqual(["web_search"]);
    expect(Object.keys(filterAllowedTools(mockTools, null))).toEqual([
      "web_search",
      "deep_research",
      "analyze_code",
    ]);
  });

  it("renders Workstream8Studio with Assistants and Integrations sections", () => {
    const html = renderToStaticMarkup(React.createElement(Workstream8Studio));
    expect(html).toContain("Custom Assistants &amp; Integrations");
    expect(html).toContain("Assistants");
    expect(html).toContain("Integrations");
    expect(html).toContain("Create Assistant");
  });
});
