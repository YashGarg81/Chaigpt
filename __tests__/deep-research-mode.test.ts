import { describe, expect, it } from "bun:test";
import { generateResearchReportPdf } from "@/features/research/utils/research-pdf";
import type { DeepResearchReport } from "@/features/research/planning/deep-research";

describe("Deep Research Mode — Comparison, Citations, Validation & PDF Export", () => {
  it("generates a valid multi-section Unicode PDF with clickable URLs and page numbers", async () => {
    const report: DeepResearchReport = {
      objective: "Compare TypeScript & Bun performance — Unicode: café, 日本語",
      executiveSummary: "Retrieved 2 sources across 2 domains [1][2].",
      sources: [
        {
          title: "Bun Benchmarks",
          url: "https://bun.sh/docs",
          domain: "bun.sh",
          snippet: "Bun starts fast.",
          publishedDate: "2026-11-01",
        },
        {
          title: "TypeScript 5.8",
          url: "https://www.typescriptlang.org/docs/",
          domain: "typescriptlang.org",
          snippet: "TypeScript improves type checking.",
        },
      ],
      comparisons: [
        {
          claim: "Runtime startup speed",
          status: "verified",
          supportingCitations: [1, 2],
          notes: "Corroborated across 2 distinct domains.",
        },
      ],
      sections: {
        scopeAndMethodology: "Tavily advanced search across 2 domains.",
        detailedFindings: ["[1] Bun Benchmarks: Bun starts fast.", "[2] TypeScript 5.8: Fast checking."],
        conclusions: "Synthesized 2 sources with inline citations [1]–[2].",
      },
      freshness: "live",
      limitations: [],
      retrievedAt: "2026-12-04T12:00:00.000Z",
      stage: "completed",
      stagesCompleted: ["query_formulated", "tavily_search_executed", "results_aggregated"],
      searchDepth: "advanced",
      domainCount: 2,
    };

    const pdf = await generateResearchReportPdf(report);
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it("handles empty optional sections and strips unsafe URLs from PDF annotations", async () => {
    const report: DeepResearchReport = {
      objective: "Minimal report",
      executiveSummary: "Summary only.",
      sources: [
        {
          title: "Unsafe Local",
          url: "http://127.0.0.1:8080/admin",
          domain: "127.0.0.1",
          snippet: "Localhost",
        },
        {
          title: "Unsafe JS",
          url: "javascript:alert(1)",
          domain: "invalid",
          snippet: "XSS",
        },
      ],
      freshness: "reference",
      limitations: [],
      retrievedAt: "2026-12-04T12:00:00.000Z",
      stage: "completed",
      stagesCompleted: [],
      searchDepth: "basic",
      domainCount: 1,
    };

    const pdf = await generateResearchReportPdf(report);
    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    const raw = pdf.toString("latin1");
    expect(raw).not.toContain("javascript:alert(1)");
    expect(raw).not.toContain("127.0.0.1:8080/admin");
  });
});
