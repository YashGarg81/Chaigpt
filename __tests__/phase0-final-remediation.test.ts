import { describe, expect, it } from "bun:test";
import { prisma } from "@/lib/db";
import { recordExternalApiUsage } from "@/features/usage/services/external-provider-usage";
import {
  PROVIDER_POLICIES,
  acquireProviderConcurrencySlot,
  canActivateProviderInProduction,
  checkDistributedCircuitBreaker,
  computeRetryDelayMs,
  executeWithProviderGuard,
  setProviderPolicyRedisForTests,
} from "@/features/tools/utils/provider-policy";
import {
  DEFAULT_STREAMING_LIMITS,
  validateStreamingTransportPolicy,
} from "@/features/tools/utils/streaming-security";
import { getRegisteredChatTools } from "@/features/tools/utils/tool-registry";

describe("Phase 0 Final Remediation: Distributed Controls, Guard, Usage & Tool Registry", () => {
  it("records external API usage idempotently and distinguishes cost statuses without touching UserQuota", async () => {
    const origUpsert = prisma.externalApiUsage.upsert;
    let calls = 0;
    prisma.externalApiUsage.upsert = (async () => {
      calls += 1;
      return { id: "ext_1" };
    }) as never;
    try {
      const res = await recordExternalApiUsage({
        userId: "user_1",
        conversationId: "conv_1",
        requestId: "req_1",
        provider: "tavily",
        service: "web-search",
        operation: "search",
        status: "SUCCESS",
        httpStatus: 200,
        latencyMs: 120,
        usageUnits: 1,
        retryCount: 0,
        costUsd: 0.008,
        costStatus: "ESTIMATED",
      });
      expect(res).toEqual({ recorded: true, duplicate: false });
      expect(calls).toBe(1);
    } finally {
      prisma.externalApiUsage.upsert = origUpsert;
    }

    prisma.externalApiUsage.upsert = (async () => {
      throw new Error("Unique constraint failed");
    }) as never;
    try {
      const dup = await recordExternalApiUsage({
        userId: "user_1",
        requestId: "req_1",
        provider: "tavily",
        service: "web-search",
        operation: "search",
        status: "RATE_LIMITED",
        httpStatus: 429,
        retryCount: 2,
        costStatus: "UNAVAILABLE",
      });
      expect(dup).toEqual({ recorded: false, duplicate: true });
    } finally {
      prisma.externalApiUsage.upsert = origUpsert;
    }
  });

  it("blocks production activation for Phase 0 / non-commercial / unverified providers", () => {
    expect(canActivateProviderInProduction(PROVIDER_POLICIES["open-meteo"]).allowed).toBe(false);
    expect(canActivateProviderInProduction(PROVIDER_POLICIES.tavily).allowed).toBe(false);
    expect(canActivateProviderInProduction(PROVIDER_POLICIES.frankfurter).allowed).toBe(true);
    expect(
      canActivateProviderInProduction({
        ...PROVIDER_POLICIES.frankfurter,
        productionActivationPermitted: true,
      }).allowed
    ).toBe(true);
    expect(
      canActivateProviderInProduction({
        ...PROVIDER_POLICIES["open-meteo"],
        productionActivationPermitted: true,
      }).allowed
    ).toBe(false);
  });

  it("enforces distributed Redis concurrency, idempotent release, and fail-closed on Redis outage", async () => {
    let zremCalls = 0;
    let evalResult: number | Error = 1;
    setProviderPolicyRedisForTests({
      eval: async () => {
        if (evalResult instanceof Error) throw evalResult;
        return evalResult;
      },
      zrem: async () => {
        zremCalls += 1;
        return 1;
      },
      get: async () => null,
      set: async () => "OK",
      del: async () => 1,
      incr: async () => 1,
      pexpire: async () => 1,
    } as never);

    try {
      const slot = await acquireProviderConcurrencySlot(PROVIDER_POLICIES.frankfurter, "u_dist");
      expect(slot.allowed).toBe(true);
      await slot.release();
      await slot.release(); // duplicate release is idempotent
      expect(zremCalls).toBe(1);

      evalResult = 0;
      const blocked = await acquireProviderConcurrencySlot(PROVIDER_POLICIES.frankfurter, "u_dist");
      expect(blocked.allowed).toBe(false);
      expect(blocked.reason).toBe("Provider concurrency limit reached");

      evalResult = new Error("ECONNREFUSED");
      const outage = await acquireProviderConcurrencySlot(PROVIDER_POLICIES.frankfurter, "u_dist");
      expect(outage.allowed).toBe(false);
      expect(outage.reason).toBe("Distributed concurrency control unavailable");
    } finally {
      setProviderPolicyRedisForTests(null);
    }
  });

  it("enforces distributed Redis circuit breaker states (CLOSED, OPEN, HALF_OPEN) and fail-closed", async () => {
    let openVal: number | null | Error = null;
    let setVal: string | null = "OK";
    setProviderPolicyRedisForTests({
      eval: async () => 1,
      zrem: async () => 1,
      get: async () => {
        if (openVal instanceof Error) throw openVal;
        return openVal;
      },
      set: async () => setVal,
      del: async () => 1,
      incr: async () => 1,
      pexpire: async () => 1,
    } as never);

    try {
      openVal = null;
      expect((await checkDistributedCircuitBreaker("frankfurter")).state).toBe("CLOSED");

      openVal = Date.now() + 20_000;
      const openRes = await checkDistributedCircuitBreaker("frankfurter");
      expect(openRes.allowed).toBe(false);
      expect(openRes.state).toBe("OPEN");

      openVal = Date.now() - 1_000;
      setVal = "OK";
      const probe1 = await checkDistributedCircuitBreaker("frankfurter");
      expect(probe1.allowed).toBe(true);
      expect(probe1.state).toBe("HALF_OPEN");

      setVal = null;
      const probe2 = await checkDistributedCircuitBreaker("frankfurter");
      expect(probe2.allowed).toBe(false);
      expect(probe2.state).toBe("HALF_OPEN");

      openVal = new Error("Redis down");
      const errRes = await checkDistributedCircuitBreaker("frankfurter");
      expect(errRes.allowed).toBe(false);
      expect(errRes.reason).toBe("Distributed circuit breaker unavailable");
    } finally {
      setProviderPolicyRedisForTests(null);
    }

    expect(computeRetryDelayMs(0, 250, "2")).toBe(2000);
    expect(computeRetryDelayMs(1, 250)).toBeGreaterThanOrEqual(500);
  });

  it("executes central provider guard with usage recording and guaranteed lease release", async () => {
    const origUpsert = prisma.externalApiUsage.upsert;
    let released = false;
    let usageRecorded = false;
    setProviderPolicyRedisForTests({
      eval: async () => 1,
      zrem: async () => {
        released = true;
        return 1;
      },
      get: async () => null,
      set: async () => "OK",
      del: async () => 1,
      incr: async () => 1,
      pexpire: async () => 1,
    } as never);
    prisma.externalApiUsage.upsert = (async () => {
      usageRecorded = true;
      return { id: "ext_guard" };
    }) as never;

    try {
      const activePolicy = { ...PROVIDER_POLICIES.frankfurter, productionActivationPermitted: true };
      const out = await executeWithProviderGuard(
        {
          policy: activePolicy,
          userId: "u_guard",
          requestId: "req_guard_1",
          operation: "latest",
        },
        async () => ({ ok: true })
      );
      expect(out).toEqual({ ok: true });
      expect(released).toBe(true);
      expect(usageRecorded).toBe(true);
    } finally {
      setProviderPolicyRedisForTests(null);
      prisma.externalApiUsage.upsert = origUpsert;
    }
  });

  it("enforces timeout, bounded retries, permanent-error non-retry, and cancellation in executeWithProviderGuard", async () => {
    const origUpsert = prisma.externalApiUsage.upsert;
    let zremCount = 0;
    let recordedStatus = "";
    let recordedRetries = -1;
    const admissions: string[] = [];
    let accountBudget = 2;

    setProviderPolicyRedisForTests({
      eval: async () => 1,
      zrem: async () => {
        zremCount += 1;
        return 1;
      },
      get: async () => null,
      set: async () => "OK",
      del: async () => 1,
      incr: async () => 1,
      pexpire: async () => 1,
    } as never, async (key) => {
      admissions.push(key);
      const allowed = !key.endsWith(":global") || accountBudget-- > 0;
      return { allowed, remaining: 0, retryAfterSeconds: 60 };
    });
    prisma.externalApiUsage.upsert = (async (args: { create: { status: string; retryCount: number } }) => {
      recordedStatus = args.create.status;
      recordedRetries = args.create.retryCount;
      return { id: "ext_retry" };
    }) as never;

    try {
      const activePolicy = {
        ...PROVIDER_POLICIES.frankfurter,
        productionActivationPermitted: true,
        maxRetries: 2,
        baseBackoffMs: 10,
        timeoutMs: 100,
      };

      // 1. Transient 503 then success
      let attempts = 0;
      const ok = await executeWithProviderGuard(
        { policy: activePolicy, userId: "u_r", requestId: "req_r1", operation: "latest" },
        async () => {
          attempts += 1;
          if (attempts === 1) throw { httpStatus: 503, message: "Service Unavailable" };
          return { recovered: true };
        }
      );
      expect(ok).toEqual({ recovered: true });
      expect(attempts).toBe(2);
      expect(recordedStatus).toBe("SUCCESS");
      expect(recordedRetries).toBe(1);
      expect(zremCount).toBe(2);
      expect(admissions).toEqual([
        "provider:frankfurter:user:u_r", "provider:frankfurter:global",
        "provider:frankfurter:user:u_r", "provider:frankfurter:global",
      ]);

      accountBudget = 1;
      let limitedAttempts = 0;
      await expect(executeWithProviderGuard(
        { policy: activePolicy, userId: "u_r", requestId: "req_limited", operation: "latest" },
        async () => {
          limitedAttempts++;
          throw { httpStatus: 503, message: "Service Unavailable" };
        }
      )).rejects.toMatchObject({ httpStatus: 429 });
      expect(limitedAttempts).toBe(1);
      expect(recordedStatus).toBe("FAILED");
      expect(recordedRetries).toBe(0);
      accountBudget = 10;

      // 2. Permanent 401 is not retried
      let permAttempts = 0;
      await expect(
        executeWithProviderGuard(
          { policy: activePolicy, userId: "u_r", requestId: "req_r2", operation: "latest" },
          async () => {
            permAttempts += 1;
            throw { httpStatus: 401, message: "Unauthorized" };
          }
        )
      ).rejects.toMatchObject({ httpStatus: 401 });
      expect(permAttempts).toBe(1);

      // 3. Timeout aborts slow operation & releases lease
      const beforeZrem = zremCount;
      await expect(
        executeWithProviderGuard(
          {
            policy: { ...activePolicy, maxRetries: 0, timeoutMs: 15 },
            userId: "u_r",
            requestId: "req_r3",
            operation: "latest",
          },
          async (signal) =>
            new Promise((_resolve, reject) => {
              signal.addEventListener("abort", () => reject(new Error("aborted")));
            })
        )
      ).rejects.toThrow("Provider execution timeout");
      expect(zremCount).toBe(beforeZrem + 1);

      // 4. Pre-aborted signal rejects immediately
      const ac = new AbortController();
      ac.abort();
      await expect(
        executeWithProviderGuard(
          { policy: activePolicy, userId: "u_r", requestId: "req_r4", operation: "latest", signal: ac.signal },
          async () => ({ ok: true })
        )
      ).rejects.toThrow("Request aborted");
    } finally {
      setProviderPolicyRedisForTests(null);
      prisma.externalApiUsage.upsert = origUpsert;
    }
  });

  it("enforces streaming transport security policy contract", () => {
    expect(
      validateStreamingTransportPolicy({
        url: "https://mcp.example.com/sse",
        allowedHostnames: ["mcp.example.com"],
        ...DEFAULT_STREAMING_LIMITS,
      }).valid
    ).toBe(true);

    expect(
      validateStreamingTransportPolicy({
        url: "http://mcp.example.com/sse",
        allowedHostnames: ["mcp.example.com"],
        ...DEFAULT_STREAMING_LIMITS,
      }).valid
    ).toBe(false);
  });

  it("preserves existing web_search and analyze_csv tool registry contracts", async () => {
    const tools = getRegisteredChatTools({ userId: "u1", conversationId: "c1" });
    expect(Object.keys(tools)).toContain("web_search");
    expect(Object.keys(tools)).toContain("analyze_csv");
    const badSearch = await tools.web_search.execute!(
      { query: "   " },
      { toolCallId: "t1", messages: [], context: {} as never }
    );
    expect(badSearch).toEqual({ error: "Invalid search query", results: [] });
    const badCsv = await tools.analyze_csv.execute!(
      { csvText: "   " },
      { toolCallId: "t2", messages: [], context: {} as never }
    );
    expect(badCsv).toEqual({ error: "Empty CSV input" });
  });
});
