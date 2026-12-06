import { describe, expect, it } from "bun:test";
import {
  executeOrchestrationPlan,
  mergeAndDedupeResults,
} from "../features/intelligence/orchestration/orchestration-engine";

describe("Phase 8 — Orchestration Engine (8.1–8.9)", () => {
  it("8.1–8.4: executes sequential, parallel, and conditional steps", async () => {
    const report = await executeOrchestrationPlan([
      {
        id: "s1",
        toolName: "web_search",
        mode: "sequential",
        run: async () => ({ ok: true }),
      },
      {
        id: "p1",
        toolName: "get_weather",
        mode: "parallel",
        run: async () => ({ temp: 25 }),
      },
      {
        id: "p2",
        toolName: "convert_currency",
        mode: "parallel",
        run: async () => ({ rate: 83 }),
      },
      {
        id: "c1",
        toolName: "deep_research",
        condition: () => false,
        run: async () => ({ skipped: true }),
      },
    ]);

    expect(report.results.s1.status).toBe("success");
    expect(report.results.p1.status).toBe("success");
    expect(report.results.p2.status).toBe("success");
    expect(report.results.c1.status).toBe("skipped");
    expect(report.toolCallsUsed).toBe(3);
  });

  it("8.5–8.8: enforces budgets, retries, deduplication, and conflict detection", async () => {
    let attempts = 0;
    const report = await executeOrchestrationPlan(
      [
        {
          id: "r1",
          toolName: "web_search",
          retries: 1,
          run: async () => {
            attempts += 1;
            if (attempts === 1) throw new Error("Transient");
            return { val: 1 };
          },
        },
        {
          id: "r2",
          toolName: "web_search",
          run: async () => ({ val: 2 }),
        },
        {
          id: "over",
          toolName: "web_search",
          costUnits: 10,
          run: async () => ({ val: 3 }),
        },
      ],
      { maxToolCalls: 5, maxCostUnits: 5 }
    );

    expect(report.results.r1.status).toBe("success");
    expect(report.results.r2.status).toBe("success");
    expect(report.results.over.status).toBe("budget_exceeded");
    expect(report.conflicts).toHaveLength(1);
    expect(mergeAndDedupeResults(["https://a.com", "https://A.com", "https://b.com"])).toHaveLength(2);
  });
});
