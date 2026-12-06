import crypto from "node:crypto";
import { redis as defaultRedis } from "@/lib/redis";
import { checkRateLimit } from "@/lib/rate-limit";

let redisClient: Pick<typeof defaultRedis, "eval" | "zrem" | "get" | "set" | "del" | "incr" | "pexpire"> = defaultRedis;
let testRateLimiter: typeof checkRateLimit | undefined;

export function setProviderPolicyRedisForTests(
  client: Pick<typeof defaultRedis, "eval" | "zrem" | "get" | "set" | "del" | "incr" | "pexpire"> | null,
  rateLimiter?: typeof checkRateLimit
): void {
  redisClient = client ?? defaultRedis;
  testRateLimiter = rateLimiter;
}
import {
  recordExternalApiUsage,
  type ExternalCostStatus,
} from "@/features/usage/services/external-provider-usage";

export type PricingVerificationStatus = "VERIFIED" | "PARTIAL" | "UNVERIFIED";
export type CommercialEligibility =
  | "PERMITTED"
  | "NON_COMMERCIAL_ONLY"
  | "REQUIRES_PAID_PLAN"
  | "UNVERIFIED";

export interface ProviderPolicy {
  providerId: string;
  service: string;
  requiresAuth: boolean;
  requiredEnvVars: string[];
  rateLimitPerMinute: number | null;
  maxConcurrency: number;
  leaseTtlMs?: number;
  timeoutMs: number;
  maxRetries: number;
  baseBackoffMs: number;
  pricingStatus: PricingVerificationStatus;
  commercialEligibility: CommercialEligibility;
  attributionRequired: boolean;
  devActivationPermitted?: boolean;
  productionActivationPermitted: boolean;
  entitlementVerified?: boolean;
}

/**
 * Centralized provider policy registry. Production activation is enabled only
 * where pricing and commercial eligibility have been verified.
 */
export const PROVIDER_POLICIES: Record<string, ProviderPolicy> = {
  "pollinations-images": {
    providerId: "pollinations-images",
    service: "image-generation",
    requiresAuth: true,
    requiredEnvVars: ["POLLINATIONS_API_KEY"],
    rateLimitPerMinute: 6,
    maxConcurrency: 2,
    timeoutMs: 90_000,
    maxRetries: 1,
    baseBackoffMs: 750,
    pricingStatus: "UNVERIFIED",
    commercialEligibility: "UNVERIFIED",
    attributionRequired: false,
    devActivationPermitted: true,
    productionActivationPermitted: false,
    entitlementVerified: false,
  },
  "open-meteo": {
    providerId: "open-meteo",
    service: "weather",
    requiresAuth: false,
    requiredEnvVars: [],
    rateLimitPerMinute: 600,
    maxConcurrency: 4,
    timeoutMs: 6_000,
    maxRetries: 2,
    baseBackoffMs: 250,
    pricingStatus: "PARTIAL",
    commercialEligibility: "NON_COMMERCIAL_ONLY",
    attributionRequired: true,
    devActivationPermitted: true,
    productionActivationPermitted: false,
  },
  frankfurter: {
    providerId: "frankfurter",
    service: "fx-reference",
    requiresAuth: false,
    requiredEnvVars: [],
    rateLimitPerMinute: null,
    maxConcurrency: 2,
    timeoutMs: 6_000,
    maxRetries: 2,
    baseBackoffMs: 250,
    pricingStatus: "VERIFIED",
    commercialEligibility: "PERMITTED",
    attributionRequired: false,
    devActivationPermitted: true,
    productionActivationPermitted: true,
  },
  tavily: {
    providerId: "tavily",
    service: "web-search",
    requiresAuth: false,
    requiredEnvVars: [],
    rateLimitPerMinute: null,
    maxConcurrency: 4,
    timeoutMs: 8_000,
    maxRetries: 2,
    baseBackoffMs: 300,
    pricingStatus: "PARTIAL",
    commercialEligibility: "REQUIRES_PAID_PLAN",
    attributionRequired: false,
    devActivationPermitted: true,
    productionActivationPermitted: false,
  },
  "alpha-vantage": {
    providerId: "alpha-vantage",
    service: "financial-markets",
    requiresAuth: true,
    requiredEnvVars: ["ALPHAVANTAGE_API_KEY"],
    rateLimitPerMinute: 5,
    maxConcurrency: 2,
    timeoutMs: 8_000,
    maxRetries: 1,
    baseBackoffMs: 500,
    pricingStatus: "PARTIAL",
    commercialEligibility: "REQUIRES_PAID_PLAN",
    attributionRequired: false,
    devActivationPermitted: true,
    productionActivationPermitted: false,
  },
  "ola-maps": {
    providerId: "ola-maps",
    service: "location-routing",
    requiresAuth: true,
    requiredEnvVars: ["OLA_MAPS_API_KEY"],
    rateLimitPerMinute: 60,
    maxConcurrency: 4,
    timeoutMs: 8_000,
    maxRetries: 1,
    baseBackoffMs: 300,
    pricingStatus: "PARTIAL",
    commercialEligibility: "REQUIRES_PAID_PLAN",
    attributionRequired: true,
    devActivationPermitted: true,
    productionActivationPermitted: false,
    entitlementVerified: false,
  },
  cricapi: {
    providerId: "cricapi",
    service: "sports-cricket",
    requiresAuth: true,
    requiredEnvVars: ["CRICAPI_API_KEY"],
    rateLimitPerMinute: 30,
    maxConcurrency: 3,
    timeoutMs: 8_000,
    maxRetries: 1,
    baseBackoffMs: 300,
    pricingStatus: "PARTIAL",
    commercialEligibility: "REQUIRES_PAID_PLAN",
    attributionRequired: true,
    devActivationPermitted: true,
    productionActivationPermitted: false,
    entitlementVerified: false,
  },
};

const CIRCUIT_FAILURE_THRESHOLD = 5;
const CIRCUIT_RESET_MS = 30_000;
const DEFAULT_LEASE_TTL_MS = 30_000;

export function canActivateProviderInProduction(policy: ProviderPolicy): {
  allowed: boolean;
  reason?: string;
} {
  if (!policy.productionActivationPermitted) {
    return { allowed: false, reason: "Provider activation is disabled in Phase 0" };
  }
  if (
    policy.commercialEligibility === "NON_COMMERCIAL_ONLY" ||
    policy.commercialEligibility === "UNVERIFIED"
  ) {
    return {
      allowed: false,
      reason: `Commercial eligibility unresolved: ${policy.commercialEligibility}`,
    };
  }
  if (policy.commercialEligibility === "REQUIRES_PAID_PLAN" && !policy.entitlementVerified) {
    return {
      allowed: false,
      reason: "Paid plan entitlement has not been verified",
    };
  }
  if (policy.pricingStatus === "UNVERIFIED") {
    return { allowed: false, reason: "Pricing verification is UNVERIFIED" };
  }
  return { allowed: true };
}

export function canActivateProviderForExecution(policy: ProviderPolicy): {
  allowed: boolean;
  reason?: string;
} {
  if (policy.pricingStatus === "UNVERIFIED") {
    return { allowed: false, reason: "Provider pricing is unverified" };
  }
  if (process.env.NODE_ENV !== "production" && policy.devActivationPermitted) {
    return { allowed: true };
  }
  return canActivateProviderInProduction(policy);
}

export function computeRetryDelayMs(
  attempt: number,
  baseBackoffMs: number,
  retryAfterHeader?: string | null
): number {
  if (retryAfterHeader) {
    const seconds = Number(retryAfterHeader);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(30_000, Math.ceil(seconds * 1000));
    }
  }
  const exp = baseBackoffMs * Math.pow(2, Math.max(0, attempt));
  const jitter = Math.floor(Math.random() * 100);
  return Math.min(15_000, exp + jitter);
}

const ACQUIRE_CONCURRENCY_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local expiresAt = tonumber(ARGV[2])
local maxConc = tonumber(ARGV[3])
local leaseId = ARGV[4]
local ttlMs = tonumber(ARGV[5])
redis.call('ZREMRANGEBYSCORE', key, '-inf', now)
local count = redis.call('ZCARD', key)
if count >= maxConc then
  return 0
end
redis.call('ZADD', key, expiresAt, leaseId)
redis.call('PEXPIRE', key, ttlMs)
return 1
`;

/**
 * Acquires a distributed Redis-backed concurrency lease with TTL expiration.
 * Fails closed if Redis is unavailable.
 */
export async function acquireProviderConcurrencySlot(
  policy: ProviderPolicy,
  userId: string
): Promise<{ allowed: boolean; reason?: string; release: () => Promise<void> }> {
  const key = `rt:conc:${policy.providerId}:${userId}`;
  const leaseId = crypto.randomUUID();
  const now = Date.now();
  const ttlMs = policy.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS;
  const expiresAt = now + ttlMs;

  try {
    const acquired = await redisClient.eval(
      ACQUIRE_CONCURRENCY_LUA,
      [key],
      [String(now), String(expiresAt), String(policy.maxConcurrency), leaseId, String(ttlMs)]
    );
    if (Number(acquired) !== 1) {
      return {
        allowed: false,
        reason: "Provider concurrency limit reached",
        release: async () => {},
      };
    }

    let released = false;
    return {
      allowed: true,
      release: async () => {
        if (released) return;
        released = true;
        try {
          await redisClient.zrem(key, leaseId);
        } catch {
          // Lease will also expire automatically via TTL
        }
      },
    };
  } catch {
    return {
      allowed: false,
      reason: "Distributed concurrency control unavailable",
      release: async () => {},
    };
  }
}

export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

/**
 * Checks distributed Redis circuit-breaker state and atomically claims
 * a single HALF_OPEN probe when the reset window has elapsed.
 * Fails closed if Redis is unavailable.
 */
export async function checkDistributedCircuitBreaker(
  providerId: string
): Promise<{ allowed: boolean; state: CircuitState; reason?: string }> {
  const openKey = `rt:cb:${providerId}:open`;
  const probeKey = `rt:cb:${providerId}:probe`;
  try {
    const openUntil = await redisClient.get<number>(openKey);
    if (!openUntil) {
      return { allowed: true, state: "CLOSED" };
    }
    if (Date.now() < Number(openUntil)) {
      return { allowed: false, state: "OPEN", reason: "Provider circuit breaker is open" };
    }
    const probeToken = crypto.randomUUID();
    const claimed = await redisClient.set(probeKey, probeToken, { nx: true, px: 15_000 });
    if (claimed !== "OK") {
      return {
        allowed: false,
        state: "HALF_OPEN",
        reason: "Half-open probe already in progress",
      };
    }
    return { allowed: true, state: "HALF_OPEN" };
  } catch {
    return {
      allowed: false,
      state: "OPEN",
      reason: "Distributed circuit breaker unavailable",
    };
  }
}

export async function recordDistributedProviderSuccess(providerId: string): Promise<void> {
  try {
    await redisClient.del(
      `rt:cb:${providerId}:open`,
      `rt:cb:${providerId}:failures`,
      `rt:cb:${providerId}:probe`
    );
  } catch {
    // Best-effort cleanup
  }
}

export async function recordDistributedProviderFailure(providerId: string): Promise<void> {
  const failKey = `rt:cb:${providerId}:failures`;
  const openKey = `rt:cb:${providerId}:open`;
  try {
    const failures = await redisClient.incr(failKey);
    await redisClient.pexpire(failKey, CIRCUIT_RESET_MS * 2);
    if (Number(failures) >= CIRCUIT_FAILURE_THRESHOLD) {
      await redisClient.set(openKey, Date.now() + CIRCUIT_RESET_MS, { px: CIRCUIT_RESET_MS * 2 });
    }
  } catch {
    // Best-effort failure tracking
  }
}

export interface ProviderGuardContext {
  policy: ProviderPolicy;
  userId: string;
  conversationId?: string | null;
  requestId: string;
  operation: string;
  costStatus?: ExternalCostStatus;
  costUsd?: number | null;
  signal?: AbortSignal;
  overallDeadlineMs?: number;
  checkBudget?: () => Promise<boolean>;
}

export interface ProviderErrorLike {
  status?: number;
  httpStatus?: number;
  retryAfter?: string | null;
  transient?: boolean;
  permanent?: boolean;
  message?: string;
}

function isTransientProviderError(err: unknown): {
  transient: boolean;
  httpStatus?: number;
  retryAfter?: string | null;
  isTimeout: boolean;
} {
  if (!err || typeof err !== "object") {
    return { transient: false, isTimeout: false };
  }
  const e = err as ProviderErrorLike;
  const httpStatus = e.httpStatus ?? e.status;
  const msg = String(e.message ?? "").toLowerCase();
  const isTimeout = msg.includes("timeout") || msg.includes("timed out");

  if (e.permanent === true) {
    return { transient: false, httpStatus, retryAfter: e.retryAfter, isTimeout };
  }
  if (httpStatus !== undefined) {
    if (httpStatus === 429 || (httpStatus >= 500 && httpStatus <= 599)) {
      return { transient: true, httpStatus, retryAfter: e.retryAfter, isTimeout };
    }
    if (httpStatus >= 400 && httpStatus < 500) {
      return { transient: false, httpStatus, retryAfter: e.retryAfter, isTimeout };
    }
  }
  if (e.transient === true || isTimeout || msg.includes("econnreset") || msg.includes("etimedout")) {
    return { transient: true, httpStatus, retryAfter: e.retryAfter, isTimeout };
  }
  return { transient: false, httpStatus, retryAfter: e.retryAfter, isTimeout };
}

async function runWithTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<T> {
  if (parentSignal?.aborted) {
    throw new Error("Request aborted");
  }
  const controller = new AbortController();
  const onParentAbort = () => controller.abort(parentSignal?.reason);
  if (parentSignal) {
    parentSignal.addEventListener("abort", onParentAbort, { once: true });
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort(new Error("Provider execution timeout"));
          reject(new Error("Provider execution timeout"));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (parentSignal) parentSignal.removeEventListener("abort", onParentAbort);
  }
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) throw new Error("Request aborted");
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Request aborted"));
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Central provider execution guard enforcing activation, rate limits,
 * distributed concurrency, distributed circuit breaker, budget, timeout,
 * bounded retries with Retry-After + jitter, external usage accounting,
 * and guaranteed lease release.
 */
export async function executeWithProviderGuard<T>(
  ctx: ProviderGuardContext,
  fn: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  if (ctx.signal?.aborted) {
    throw new Error("Request aborted");
  }

  const activation = canActivateProviderForExecution(ctx.policy);
  if (!activation.allowed) {
    throw new Error(activation.reason ?? "Provider activation blocked");
  }

  const limit = ctx.policy.rateLimitPerMinute ?? 30;
  const rateLimiter = testRateLimiter ?? (redisClient === defaultRedis ? checkRateLimit : undefined);

  if (ctx.checkBudget) {
    const budgetOk = await ctx.checkBudget();
    if (!budgetOk) {
      throw new Error("Provider usage budget exhausted");
    }
  }

  const start = Date.now();
  const maxAttempts = Math.max(1, ctx.policy.maxRetries + 1);
  const overallDeadline =
    start + (ctx.overallDeadlineMs ?? ctx.policy.timeoutMs * maxAttempts);

  let lastErr: unknown;
  let attemptsUsed = 0;
  const recordFailure = async (err: unknown) => {
    if (!attemptsUsed) return;
    const info = isTransientProviderError(err);
    await recordExternalApiUsage({
      userId: ctx.userId,
      conversationId: ctx.conversationId,
      requestId: ctx.requestId,
      provider: ctx.policy.providerId,
      service: ctx.policy.service,
      operation: ctx.operation,
      status: info.isTimeout ? "TIMEOUT" : info.httpStatus === 429 ? "RATE_LIMITED" : "FAILED",
      httpStatus: info.httpStatus ?? null,
      latencyMs: Date.now() - start,
      retryCount: attemptsUsed - 1,
      costStatus: ctx.costStatus ?? "UNAVAILABLE",
    }).catch(() => {});
  };

  try {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      ctx.signal?.throwIfAborted();
      const remainingMs = overallDeadline - Date.now();
      if (remainingMs <= 0) {
        lastErr = new Error("Provider overall deadline exceeded");
        break;
      }

      if (rateLimiter) {
        for (const scope of [`user:${ctx.userId}`, "global"]) {
          const admission = await rateLimiter(`provider:${ctx.policy.providerId}:${scope}`, limit, 60_000);
          if (!admission.allowed) {
            throw Object.assign(
              new Error(admission.unavailable ? "Distributed rate limiter unavailable" : "Provider rate limit exceeded"),
              admission.unavailable ? {} : { httpStatus: 429, retryAfter: String(admission.retryAfterSeconds) }
            );
          }
        }
      }

      const cb = await checkDistributedCircuitBreaker(ctx.policy.providerId);
      if (!cb.allowed) {
        throw new Error(cb.reason ?? "Provider circuit breaker is open");
      }

      const slot = await acquireProviderConcurrencySlot(ctx.policy, ctx.userId);
      if (!slot.allowed) {
        throw new Error(slot.reason ?? "Provider concurrency limit reached");
      }

      const attemptTimeoutMs = Math.min(ctx.policy.timeoutMs, overallDeadline - Date.now());
      try {
        if (attemptTimeoutMs <= 0) {
          lastErr = new Error("Provider overall deadline exceeded");
          break;
        }
        ctx.signal?.throwIfAborted();
        attemptsUsed++;
        const result = await runWithTimeout(fn, attemptTimeoutMs, ctx.signal);
        // 2.3: provider execution succeeded. Circuit-breaker + ledger bookkeeping
        // is best-effort and must NOT convert success into failure or trigger a
        // retry (which would duplicate external paid calls).
        await recordDistributedProviderSuccess(ctx.policy.providerId).catch(() => {});
        try {
          await recordExternalApiUsage({
            userId: ctx.userId,
            conversationId: ctx.conversationId,
            requestId: ctx.requestId,
            provider: ctx.policy.providerId,
            service: ctx.policy.service,
            operation: ctx.operation,
            status: "SUCCESS",
            latencyMs: Date.now() - start,
            retryCount: attempt,
            costStatus: ctx.costStatus ?? "UNAVAILABLE",
            costUsd: ctx.costUsd ?? null,
          });
        } catch {
          // usage ledger unavailable must not fail the provider result
        }
        return result;
      } catch (err) {
        lastErr = err;
        const info = isTransientProviderError(err);
        const aborted = ctx.signal?.aborted === true;
        // 2.4: user cancellation / abort is not a provider outage and must not
        // trip the circuit breaker.
        if (!aborted) {
          await recordDistributedProviderFailure(ctx.policy.providerId).catch(() => {});
        }

        if (!info.transient || attempt + 1 >= maxAttempts || aborted) {
          throw err;
        }

        const delayMs = computeRetryDelayMs(attempt, ctx.policy.baseBackoffMs, info.retryAfter);
        const timeLeft = overallDeadline - Date.now();
        if (timeLeft <= 0 || delayMs >= timeLeft) {
          // Preserve the real provider error (e.g. HTTP 429 with Retry-After)
          // instead of replacing it with a generic deadline error.
          break;
        }
        await sleepWithAbort(delayMs, ctx.signal);
      } finally {
        await slot.release();
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error("Provider execution failed");
  } catch (error) {
    await recordFailure(lastErr ?? error);
    throw error;
  }
}
