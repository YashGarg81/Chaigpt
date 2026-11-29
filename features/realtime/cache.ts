import crypto from "node:crypto";
import { redis as defaultRedis } from "@/lib/redis";

let cacheRedis: Pick<typeof defaultRedis, "get" | "set" | "del"> = defaultRedis;
let cacheNow = () => Date.now();

export function setRealtimeCacheRedisForTests(
  client: Pick<typeof defaultRedis, "get" | "set" | "del"> | null
): void {
  cacheRedis = client ?? defaultRedis;
}

export function setRealtimeCacheClockForTests(clock: (() => number) | null): void {
  cacheNow = clock ?? (() => Date.now());
}

export interface CacheEnvelope<T> {
  value: T;
  cachedAt: string;
  ttlSeconds: number;
}

const inFlight = new Map<string, Promise<unknown>>();

/**
 * Builds a namespaced, collision-resistant cache key.
 * Personalized data must pass `scope = userId`; public non-PII data may pass `"public"`.
 */
export function buildRealtimeCacheKey(
  provider: string,
  operation: string,
  scope: string,
  params: unknown
): string {
  const hash = crypto
    .createHash("sha256")
    .update(JSON.stringify(params ?? {}))
    .digest("hex")
    .slice(0, 24);
  return `rt:cache:${provider}:${operation}:${scope}:${hash}`;
}

export async function getCachedRealtimeValue<T>(
  key: string
): Promise<CacheEnvelope<T> | null> {
  try {
    const raw = await cacheRedis.get<string | CacheEnvelope<T>>(key);
    if (!raw) return null;
    const parsed = typeof raw === "string" ? (JSON.parse(raw) as CacheEnvelope<T>) : raw;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !("value" in parsed) ||
      typeof parsed.cachedAt !== "string" ||
      !Number.isFinite(parsed.ttlSeconds) ||
      parsed.ttlSeconds <= 0
    ) {
      return null;
    }
    const cachedAt = Date.parse(parsed.cachedAt);
    const ageMs = cacheNow() - cachedAt;
    if (!Number.isFinite(cachedAt) || ageMs < 0 || ageMs >= parsed.ttlSeconds * 1000) {
      try {
        await cacheRedis.del(key);
      } catch {
        // Expired or malformed cache entries must not block a provider refresh.
      }
      return null;
    }
    return parsed;
  } catch {
    // Fail-open on Redis or malformed JSON errors
    return null;
  }
}

export async function setCachedRealtimeValue<T>(
  key: string,
  value: T,
  ttlSeconds: number
): Promise<void> {
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) return;
  try {
    const envelope: CacheEnvelope<T> = {
      value,
      cachedAt: new Date(cacheNow()).toISOString(),
      ttlSeconds,
    };
    await cacheRedis.set(key, JSON.stringify(envelope), { ex: ttlSeconds });
  } catch {
    // Fail-open on Redis write errors
  }
}

export async function invalidateRealtimeCacheKey(key: string): Promise<void> {
  try {
    await cacheRedis.del(key);
  } catch {
    // Best-effort invalidation
  }
}

/**
 * Coalesces concurrent cache misses for the same key within a single instance
 * to reduce cache stampedes, while storing results in distributed Redis.
 */
export async function withRealtimeCache<T>(
  key: string,
  ttlSeconds: number,
  fetcher: () => Promise<T>,
  options: { forceRefresh?: boolean } = {}
): Promise<{ value: T; cacheHit: boolean; cachedAt?: string }> {
  if (options.forceRefresh) {
    return { value: await fetcher(), cacheHit: false };
  }

  const existing = await getCachedRealtimeValue<T>(key);
  if (existing) {
    return { value: existing.value, cacheHit: true, cachedAt: existing.cachedAt };
  }

  const pending = inFlight.get(key) as Promise<T> | undefined;
  if (pending) {
    const value = await pending;
    return { value, cacheHit: false };
  }

  const work = (async () => {
    const value = await fetcher();
    await setCachedRealtimeValue(key, value, ttlSeconds);
    return value;
  })();

  inFlight.set(key, work);
  try {
    const value = await work;
    return { value, cacheHit: false };
  } finally {
    inFlight.delete(key);
  }
}
