import { safePinnedHttpsJson } from "@/features/search/utils/web-search";
import {
  executeWithProviderGuard,
  type ProviderPolicy,
} from "@/features/tools/utils/provider-policy";
import { RealtimeProviderError, type RealtimeProviderRequest } from "./types";

export interface SecureProviderGetOptions {
  policy: ProviderPolicy;
  operation: string;
  url: string;
  allowedHostnames: string[];
  headers?: Record<string, string>;
  ctx: RealtimeProviderRequest;
}

/**
 * Executes a guarded, SSRF-pinned HTTPS GET JSON request through `executeWithProviderGuard()`
 * and `safePinnedHttpsJson()`.
 */
export async function executeGuardedProviderGetJson<T>(
  options: SecureProviderGetOptions
): Promise<T> {
  const { policy, operation, url, allowedHostnames, headers, ctx } = options;

  try {
    return await executeWithProviderGuard(
      {
        policy,
        userId: ctx.userId,
        conversationId: ctx.conversationId,
        requestId: ctx.requestId,
        operation,
        signal: ctx.signal,
      },
      async (signal) =>
        (await safePinnedHttpsJson({
          url,
          method: "GET",
          headers,
          allowedHostnames,
          timeoutMs: policy.timeoutMs,
          signal,
        })) as T
    );
  } catch (err) {
    if (err instanceof RealtimeProviderError) throw err;
    const msg = err instanceof Error ? err.message : "Provider request failed";
    if (msg.includes("timeout")) {
      throw new RealtimeProviderError("TIMEOUT", policy.providerId, msg, { transient: true });
    }
    if (msg.includes("rate limit")) {
      throw new RealtimeProviderError("RATE_LIMITED", policy.providerId, msg, { httpStatus: 429, transient: true });
    }
    if (msg.includes("Commercial eligibility") || msg.includes("disabled")) {
      throw new RealtimeProviderError("LICENSING_BLOCKED", policy.providerId, msg, { transient: false });
    }
    throw new RealtimeProviderError("PROVIDER_UNAVAILABLE", policy.providerId, msg, { transient: true });
  }
}

export interface SecureProviderPostOptions {
  policy: ProviderPolicy;
  operation: string;
  url: string;
  body: unknown;
  headers?: Record<string, string>;
  allowedHostnames: string[];
  costStatus?: "ACTUAL" | "ESTIMATED" | "UNAVAILABLE" | "UNVERIFIED";
  costUsd?: number | null;
  ctx: RealtimeProviderRequest;
}

/**
 * Executes a guarded, SSRF-pinned HTTPS POST JSON request through `executeWithProviderGuard()`
 * and `safePinnedHttpsJson()`.
 */
export async function executeGuardedProviderPostJson<T>(
  options: SecureProviderPostOptions
): Promise<T> {
  const { policy, operation, url, body, headers, allowedHostnames, costStatus, costUsd, ctx } = options;

  try {
    return await executeWithProviderGuard(
      {
        policy,
        userId: ctx.userId,
        conversationId: ctx.conversationId,
        requestId: ctx.requestId,
        operation,
        costStatus,
        costUsd,
        signal: ctx.signal,
      },
      async (signal) =>
        (await safePinnedHttpsJson({
          url,
          method: "POST",
          body,
          headers,
          allowedHostnames,
          timeoutMs: policy.timeoutMs,
          signal,
        })) as T
    );
  } catch (err) {
    if (err instanceof RealtimeProviderError) throw err;
    const msg = err instanceof Error ? err.message : "Provider request failed";
    if (msg.includes("timeout")) {
      throw new RealtimeProviderError("TIMEOUT", policy.providerId, msg, { transient: true });
    }
    if (msg.includes("rate limit")) {
      throw new RealtimeProviderError("RATE_LIMITED", policy.providerId, msg, { httpStatus: 429, transient: true });
    }
    if (msg.includes("Commercial eligibility") || msg.includes("disabled")) {
      throw new RealtimeProviderError("LICENSING_BLOCKED", policy.providerId, msg, { transient: false });
    }
    throw new RealtimeProviderError("PROVIDER_UNAVAILABLE", policy.providerId, msg, { transient: true });
  }
}
