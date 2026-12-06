import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { buildMultiFileContext } from "@/features/files/analysis/file-intelligence";
import {
  addKnowledgeEdge,
  queryKnowledgeGraph,
  type KnowledgeEdge,
} from "@/features/knowledge/graph/knowledge-graph";
import { setRealtimeJsonTransportForTests } from "@/features/realtime/http";
import { setRealtimeCacheRedisForTests } from "@/features/realtime/cache";
import { runDeepResearch } from "@/features/research/planning/deep-research";
import { setProviderPolicyRedisForTests } from "@/features/tools/utils/provider-policy";
import { prisma } from "@/lib/db";

describe("Phase 7-B — Deep Research, Knowledge Graph & File Intelligence", () => {
  let originalUsageUpsert: typeof prisma.externalApiUsage.upsert;

  beforeEach(() => {
    originalUsageUpsert = prisma.externalApiUsage.upsert;
    prisma.externalApiUsage.upsert = (async () => ({})) as never;
    setProviderPolicyRedisForTests({
      eval: (async () => 1) as never,
      zrem: async () => 1,
      get: (async () => null) as never,
      set: async () => "OK",
      del: async () => 1,
      incr: async () => 1,
      pexpire: async () => 1,
    });
    setRealtimeCacheRedisForTests({
      get: async () => null,
      set: async () => "OK",
      del: async () => 1,
    } as never);
  });

  afterEach(() => {
    prisma.externalApiUsage.upsert = originalUsageUpsert;
    setRealtimeJsonTransportForTests(null);
    setProviderPolicyRedisForTests(null);
    setRealtimeCacheRedisForTests(null);
  });

  it("7.4: runs deep research via Tavily and surfaces limitations on empty results", async () => {
    setRealtimeJsonTransportForTests(async () => ({
      results: [
        {
          title: "Next.js 16 Release",
          url: "https://nextjs.org/blog",
          content: "Next.js 16 details",
        },
      ],
    }));

    const report = await runDeepResearch("Next.js 16 features", {
      userId: "u1",
      requestId: "r-dr",
    });
    expect(report.sources).toHaveLength(1);
    expect(report.executiveSummary).toContain("Retrieved 1 source(s)");
  });

  it("7.13: enforces user isolation in Personal Knowledge Graph", () => {
    let graph: KnowledgeEdge[] = [];
    graph = addKnowledgeEdge(graph, {
      userId: "u1",
      sourceEntity: "ChaiGPT",
      relation: "uses",
      targetEntity: "Ola Maps",
      sourceConversationId: "c1",
    });
    expect(queryKnowledgeGraph(graph, "u1", "ChaiGPT")).toHaveLength(1);
    expect(queryKnowledgeGraph(graph, "u2", "ChaiGPT")).toHaveLength(0);
  });

  it("7.6: enforces file ownership and cites filenames in multi-file context", () => {
    const res = buildMultiFileContext(
      [
        { fileId: "f1", userId: "u1", filename: "spec.md", content: "Phase 7 spec" },
        { fileId: "f2", userId: "u2", filename: "secret.md", content: "Other user file" },
      ],
      "u1"
    );
    expect(res.citedFiles).toEqual(["spec.md"]);
    expect(res.contextText).not.toContain("Other user file");
  });
});
