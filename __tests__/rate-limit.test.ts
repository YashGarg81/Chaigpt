import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { checkRateLimit } from "@/lib/rate-limit";

describe("Rate limiting with mocked Redis and environment modes", () => {
  const originalFetch = globalThis.fetch;
  let prevUrl: string | undefined;
  let prevToken: string | undefined;
  let prevNodeEnv: string | undefined;

  beforeEach(() => {
    prevUrl = process.env.UPSTASH_REDIS_REST_URL;
    prevToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    prevNodeEnv = process.env.NODE_ENV;
    process.env.UPSTASH_REDIS_REST_URL = "https://mock-redis.upstash.io";
    process.env.UPSTASH_REDIS_REST_TOKEN = "mock-token";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (prevUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevUrl;
    if (prevToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = prevToken;
    (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
  });

  it("1. allows requests when Redis is available and under limit", async () => {
    globalThis.fetch = Object.assign(
      async () =>
        Response.json([
          { result: 1 },
          { result: 1 },
          { result: 60000 },
        ]),
      { preconnect: originalFetch.preconnect }
    );

    const res = await checkRateLimit("rl-avail", 5, 60_000);
    expect(res.allowed).toBe(true);
    expect(res.remaining).toBe(4);
    expect(res.unavailable).toBeUndefined();
  });

  it("2. blocks requests when Redis returns count exceeding limit", async () => {
    globalThis.fetch = Object.assign(
      async () =>
        Response.json([
          { result: 6 },
          { result: 0 },
          { result: 45000 },
        ]),
      { preconnect: originalFetch.preconnect }
    );

    const res = await checkRateLimit("rl-exceeded", 5, 60_000);
    expect(res.allowed).toBe(false);
    expect(res.remaining).toBe(0);
    expect(res.retryAfterSeconds).toBe(45);
    expect(res.unavailable).toBeUndefined();
  });

  it("3. fails closed on Redis connection timeout", async () => {
    globalThis.fetch = Object.assign(
      async () => {
        throw new Error("The operation timed out");
      },
      { preconnect: originalFetch.preconnect }
    );

    const res = await checkRateLimit("rl-timeout", 5, 60_000);
    expect(res.allowed).toBe(false);
    expect(res.unavailable).toBe(true);
  });

  it("4. fails closed when Redis returns HTTP 503 unavailable", async () => {
    globalThis.fetch = Object.assign(
      async () => new Response("Service Unavailable", { status: 503 }),
      { preconnect: originalFetch.preconnect }
    );

    const res = await checkRateLimit("rl-503", 5, 60_000);
    expect(res.allowed).toBe(false);
    expect(res.unavailable).toBe(true);
  });

  it("5. fails closed on Redis pipeline errors", async () => {
    globalThis.fetch = Object.assign(
      async () =>
        Response.json([
          { error: "ERR WRONGTYPE Operation against a key" },
          { result: 1 },
          { result: 60000 },
        ]),
      { preconnect: originalFetch.preconnect }
    );

    const res = await checkRateLimit("rl-pipeline-err", 5, 60_000);
    expect(res.allowed).toBe(false);
    expect(res.unavailable).toBe(true);
  });

  it("6. fails closed on counter expiry (PEXPIRE) failure", async () => {
    globalThis.fetch = Object.assign(
      async () =>
        Response.json([
          { result: 1 },
          { error: "ERR PEXPIRE failed" },
          { result: -1 },
        ]),
      { preconnect: originalFetch.preconnect }
    );

    const res = await checkRateLimit("rl-expiry-err", 5, 60_000);
    expect(res.allowed).toBe(false);
    expect(res.unavailable).toBe(true);
  });

  it("7. handles concurrent requests deterministically", async () => {
    let counter = 0;
    globalThis.fetch = Object.assign(
      async () => {
        counter += 1;
        return Response.json([
          { result: counter },
          { result: 1 },
          { result: 60000 },
        ]);
      },
      { preconnect: originalFetch.preconnect }
    );

    const results = await Promise.all([
      checkRateLimit("rl-conc", 2, 60_000),
      checkRateLimit("rl-conc", 2, 60_000),
      checkRateLimit("rl-conc", 2, 60_000),
    ]);
    expect(results.filter((r) => r.allowed)).toHaveLength(2);
    expect(results.filter((r) => !r.allowed)).toHaveLength(1);
  });

  it("8. production fails closed and does NOT fall back to in-memory when Redis is unconfigured", async () => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";

    const res = await checkRateLimit("rl-prod-no-redis", 5, 60_000);
    expect(res.allowed).toBe(false);
    expect(res.unavailable).toBe(true);
  });

  it("9. development/test uses in-memory fallback when Redis is unconfigured, and fails closed when configured but unreachable", async () => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";

    const memRes = await checkRateLimit(`rl-dev-mem-${Date.now()}`, 5, 60_000);
    expect(memRes.allowed).toBe(true);

    process.env.UPSTASH_REDIS_REST_URL = "http://127.0.0.1:59999";
    process.env.UPSTASH_REDIS_REST_TOKEN = "token";
    globalThis.fetch = Object.assign(
      async () => {
        throw new Error("ECONNREFUSED");
      },
      { preconnect: originalFetch.preconnect }
    );
    const unavailRes = await checkRateLimit("rl-dev-unavail", 5, 60_000);
    expect(unavailRes.allowed).toBe(false);
    expect(unavailRes.unavailable).toBe(true);
  });
});
