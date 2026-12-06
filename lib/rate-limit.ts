type RateLimitEntry = {
  count: number;
  resetAt: number;
};

const memoryStore = new Map<string, RateLimitEntry>();

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  unavailable?: boolean;
};

/**
 * In-memory fixed-window rate limiter for single-instance local development.
 * Not shared across serverless/multi-instance deployments.
 */
function checkMemoryRateLimit(
  key: string,
  limit: number,
  windowMs: number
): RateLimitResult {
  const now = Date.now();
  const entry = memoryStore.get(key);

  // 2.7: prune expired entries so the in-memory map can't grow unbounded.
  if (memoryStore.size > 1000) {
    for (const [k, v] of memoryStore) {
      if (now >= v.resetAt) memoryStore.delete(k);
    }
  }

  if (!entry || now >= entry.resetAt) {
    memoryStore.set(key, { count: 1, resetAt: now + windowMs });
    return {
      allowed: true,
      remaining: limit - 1,
      retryAfterSeconds: Math.ceil(windowMs / 1000),
    };
  }

  if (entry.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }

  entry.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, limit - entry.count),
    retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
  };
}

/**
 * Distributed Redis REST rate limiter using atomic INCR + PEXPIRE pipeline.
 * Fails closed (`allowed: false, unavailable: true`) if Redis is unreachable.
 */
async function checkRedisRateLimit(
  url: string,
  token: string,
  key: string,
  limit: number,
  windowMs: number
): Promise<RateLimitResult> {
  const endpoint = `${url.replace(/\/$/, "")}/pipeline`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify([
      ["INCR", key],
      ["PEXPIRE", key, String(windowMs), "NX"],
      ["PTTL", key],
    ]),
  });

  if (!response.ok) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(windowMs / 1000),
      unavailable: true,
    };
  }

  const data = (await response.json()) as Array<{ result?: number; error?: string }>;
  // 2.6: a Redis pipeline returns per-command results; check every command's
  // error, not just the first/last, so a failed PEXPIRE can't go unnoticed.
  if (!Array.isArray(data) || data.length !== 3 ||
      data.some((entry) => !entry || entry.error || typeof entry.result !== "number") ||
      !Number.isSafeInteger(data[0].result) || data[0].result! < 1 ||
      !Number.isSafeInteger(data[2].result)) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(windowMs / 1000),
      unavailable: true,
    };
  }
  const count = Number(data[0]?.result ?? 0);
  const pttlRaw = Number(data[2]?.result ?? NaN);
  // pttl === -1 means no expiry set; pttl === -2 means key missing. Never
  // substitute the window when the key actually has no TTL.
  const pttl = Number.isFinite(pttlRaw) ? pttlRaw : -1;
  if (pttl < 0) {
    // Best-effort: ensure an expiry exists so the counter can reset.
    try {
      await fetch(`${url.replace(/\/$/, "")}/pexpire/${encodeURIComponent(key)}/${windowMs}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      // fall through; retry-after uses the configured window
    }
  }
  const retryAfterSeconds = Math.max(1, Math.ceil((pttl > 0 ? pttl : windowMs) / 1000));

  if (count > limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  return {
    allowed: true,
    remaining: Math.max(0, limit - count),
    retryAfterSeconds,
  };
}

/**
 * Enforces per-key rate limiting. Uses Upstash Redis REST when
 * `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are configured
 * (failing closed on storage errors), and falls back to in-memory storage
 * only when Redis is not configured.
 */
export async function checkRateLimit(
  key: string,
  limit = 20,
  windowMs = 60_000
): Promise<RateLimitResult> {
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

  if (redisUrl && redisToken) {
    try {
      return await checkRedisRateLimit(redisUrl, redisToken, key, limit, windowMs);
    } catch {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(windowMs / 1000),
        unavailable: true,
      };
    }
  }

  // 2.7: in-memory fallback is single-instance dev only; production must use
  // distributed Redis or fail closed for protected operations.
  if ((process.env.NODE_ENV as string | undefined) === "production") {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(windowMs / 1000),
      unavailable: true,
    };
  }

  if ((process.env.NODE_ENV as string | undefined) === "production") {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(windowMs / 1000),
      unavailable: true,
    };
  }

  return checkMemoryRateLimit(key, limit, windowMs);
}
