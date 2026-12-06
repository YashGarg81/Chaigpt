import crypto from "node:crypto";
import { redis as defaultRedis } from "@/lib/redis";
import { RealtimeProviderError } from "./types";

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

interface InFlight<T> {
  controller: AbortController;
  work: Promise<T>;
  callers: number;
}

const inFlight = new Map<string, InFlight<unknown>>();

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
  fetcher: (signal?: AbortSignal) => Promise<T>,
  options: { forceRefresh?: boolean; signal?: AbortSignal; providerId?: string } = {}
): Promise<{ value: T; cacheHit: boolean; cachedAt?: string }> {
  const { signal } = options;
  const cancellationError = () => options.providerId
    ? new RealtimeProviderError("PROVIDER_UNAVAILABLE", options.providerId, "Provider request was aborted", { transient: false })
    : signal?.reason;
  if (signal?.aborted) throw cancellationError();
  if (options.forceRefresh) {
    return { value: await fetcher(signal), cacheHit: false };
  }

  const existing = await getCachedRealtimeValue<T>(key);
  if (signal?.aborted) throw cancellationError();
  if (existing) {
    return { value: existing.value, cacheHit: true, cachedAt: existing.cachedAt };
  }

  let entry = inFlight.get(key) as InFlight<T> | undefined;
  if (!entry) {
    const controller = new AbortController();
    const work = Promise.resolve().then(async () => {
      controller.signal.throwIfAborted();
      const value = await fetcher(controller.signal);
      controller.signal.throwIfAborted();
      await setCachedRealtimeValue(key, value, ttlSeconds);
      return value;
    });
    const created = { controller, work, callers: 0 };
    entry = created;
    inFlight.set(key, created);
    const cleanup = () => {
      if (inFlight.get(key) === created) inFlight.delete(key);
    };
    void work.then(cleanup, cleanup);
  }

  entry.callers++;
  let onAbort: (() => void) | undefined;
  try {
    const value = await (signal
      ? Promise.race([
          entry.work,
          new Promise<never>((_, reject) => {
            onAbort = () => reject(cancellationError());
            signal.addEventListener("abort", onAbort, { once: true });
          }),
        ])
      : entry.work);
    return { value, cacheHit: false };
  } finally {
    if (onAbort) signal?.removeEventListener("abort", onAbort);
    entry.callers--;
    if (entry.callers === 0 && inFlight.get(key) === entry) {
      inFlight.delete(key);
      entry.controller.abort();
    }
  }
}
