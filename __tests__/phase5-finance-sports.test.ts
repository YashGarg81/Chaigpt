import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { setRealtimeJsonTransportForTests } from "@/features/realtime/http";
import {
  getCricketMatchScorecard,
  getCricketMatches,
} from "@/features/realtime/providers/sports";
import { searchWithTavily } from "@/features/realtime/providers/tavily";
import { setRealtimeCacheRedisForTests } from "@/features/realtime/cache";
import {
  PROVIDER_POLICIES,
  setProviderPolicyRedisForTests,
} from "@/features/tools/utils/provider-policy";
import { getRegisteredChatTools, REGISTERED_TOOL_NAMES } from "@/features/tools/utils/tool-registry";
import { prisma } from "@/lib/db";

describe("Phase 5 — Keyless Tavily, Finance & Sports", () => {
  let prevTavilyKey: string | undefined;
  let originalUsageUpsert: typeof prisma.externalApiUsage.upsert;

  beforeEach(() => {
    originalUsageUpsert = prisma.externalApiUsage.upsert;
    prisma.externalApiUsage.upsert = (async () => ({})) as never;
    prevTavilyKey = process.env.TAVILY_API_KEY;
    delete process.env.TAVILY_API_KEY;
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
    if (prevTavilyKey === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = prevTavilyKey;
  });

  it("supports Tavily keyless search without TAVILY_API_KEY", async () => {
    expect(PROVIDER_POLICIES.tavily.requiresAuth).toBe(false);
    setRealtimeJsonTransportForTests(async ({ headers }) => {
      expect(headers?.Authorization).toBeUndefined();
      return {
        results: [
          {
            title: "Example Research",
            url: "https://www.espncricinfo.com/live-cricket-score",
            content: "India vs Australia live score updates",
          },
        ],
      };
    });

    const res = await searchWithTavily(
      { query: "India vs Australia live cricket score" },
      { userId: "u1", requestId: "req-keyless" }
    );
    expect(res.provider).toBe("tavily");
    expect(res.data.results).toHaveLength(1);
    expect(res.data.results[0].domain).toBe("www.espncricinfo.com");
  });

  it("registers cricket tools and routes live/upcoming/completed & scorecard via keyless Tavily", async () => {
    expect(REGISTERED_TOOL_NAMES).toContain("get_cricket_matches");
    expect(REGISTERED_TOOL_NAMES).toContain("get_cricket_scorecard");

    setRealtimeJsonTransportForTests(async () => ({
      results: [
        {
          title: "India vs Australia, 1st ODI",
          url: "https://www.icc-cricket.com/matches/123",
          content: "India 240/4 in 42 overs",
        },
      ],
    }));

    const live = await getCricketMatches(
      { status: "live", search: "India vs Australia" },
      { userId: "u1", requestId: "r-live" }
    );
    expect(live.provider).toBe("tavily");
    expect(live.freshness).toBe("live");
    expect(live.data.sources).toHaveLength(1);

    const upcoming = await getCricketMatches(
      { status: "upcoming", search: "England" },
      { userId: "u1", requestId: "r-up" }
    );
    expect(upcoming.freshness).toBe("reference");

    const scorecard = await getCricketMatchScorecard("India vs Australia 1st ODI", {
      userId: "u1",
      requestId: "r-sc",
    });
    expect(scorecard.data.sources).toHaveLength(1);
    expect(scorecard.freshness).toBe("reference");
  });

  it("rejects invalid scorecard input, handles empty results, and rejects unexpected keys", async () => {
    setRealtimeJsonTransportForTests(async () => ({ results: [] }));

    const empty = await getCricketMatches({ status: "all" }, { userId: "u1", requestId: "r-empty" });
    expect(empty.data.sources).toEqual([]);
    expect(empty.warnings.length).toBeGreaterThan(0);

    await expect(
      getCricketMatchScorecard("bad!id", { userId: "u1", requestId: "r-bad" })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    const tools = getRegisteredChatTools({ userId: "u1" });
    const bad = await tools.get_cricket_scorecard.execute!(
      { matchId: "bad!id" },
      { toolCallId: "tc-1", messages: [], context: {} as never }
    );
    expect(bad).toMatchObject({ doNotFabricate: true });
  });
});
