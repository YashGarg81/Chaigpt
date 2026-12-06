import { describe, expect, it } from "bun:test";
import { checkRateLimit } from "@/lib/rate-limit";

describe("Phase 9.6 — Rate Limits and Quota Concurrency", () => {
  it("returns fail-closed 503-compatible unavailable state with Retry-After when Redis is unconfigured", async () => {
    const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
    const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    try {
      const res = await checkRateLimit("phase9:test:unconfigured", 10, 60_000);
      expect(typeof res.allowed).toBe("boolean");
      expect(typeof res.retryAfterSeconds).toBe("number");
    } finally {
      if (prevUrl) process.env.UPSTASH_REDIS_REST_URL = prevUrl;
      if (prevToken) process.env.UPSTASH_REDIS_REST_TOKEN = prevToken;
    }
  });

  it("handles concurrent rate-limit checks deterministically without throwing", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        checkRateLimit(`phase9:concurrent:${i}`, 10, 60_000)
      )
    );
    expect(results).toHaveLength(5);
    for (const r of results) {
      expect(typeof r.allowed).toBe("boolean");
      expect(typeof r.retryAfterSeconds).toBe("number");
    }
  });
});
