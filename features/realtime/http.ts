import { safePinnedHttpsJson } from "@/features/search/utils/web-search";
import {
  executeWithProviderGuard,
  type ProviderPolicy,
} from "@/features/tools/utils/provider-policy";
import { RealtimeProviderError, type RealtimeProviderRequest } from "./types";

type ProviderJsonTransport = typeof safePinnedHttpsJson;
let providerJsonTransport: ProviderJsonTransport = safePinnedHttpsJson;

export function setRealtimeJsonTransportForTests(
  transport: ProviderJsonTransport | null
): void {
  providerJsonTransport = transport ?? safePinnedHttpsJson;
}

export function classifyRealtimeProviderTransportError(
  providerId: string,
  error: unknown
): RealtimeProviderError {
  if (error instanceof RealtimeProviderError) return error;

  const message = error instanceof Error ? error.message : "Provider request failed";
  if (/commercial eligibility|provider activation.*disabled/i.test(message)) {
    return new RealtimeProviderError(
      "LICENSING_BLOCKED",
      providerId,
      message,
      { transient: false }
    );
  }
  const details =
    error && typeof error === "object"
      ? (error as {
          httpStatus?: number;
          status?: number;
          retryAfter?: string | null;
          code?: string;
          providerMessage?: string | null;
        })
      : undefined;
  const providerMessage =
    typeof details?.providerMessage === "string" && details.providerMessage.trim()
      ? details.providerMessage.trim().slice(0, 320)
      : null;
  const statusFromMessage = /^HTTP (\d{3})$/.exec(message)?.[1];
  const httpStatus =
    details?.httpStatus ??
    details?.status ??
    (statusFromMessage ? Number(statusFromMessage) : undefined);
  if (providerMessage) {
    if (/(?:licen[cs]e|licensing|not subscribed|not entitled|entitlement|quota exceeded|commercial eligibility|project (?:is )?(?:disabled|inactive|not activated))/i.test(providerMessage)) {
      return new RealtimeProviderError(
        "LICENSING_BLOCKED",
        providerId,
        `Provider rejected the request: ${providerMessage}`,
        { httpStatus, retryAfter: details?.retryAfter, transient: false }
      );
    }
    if (/(?:could not be snapped|unable to snap|no road|road not found|out of coverage|outside coverage|no coverage|no route|routing unavailable)/i.test(providerMessage)) {
      return new RealtimeProviderError(
        "PROVIDER_UNAVAILABLE",
        providerId,
        `Provider could not use the requested points: ${providerMessage}`,
        { httpStatus, retryAfter: details?.retryAfter, transient: false }
      );
    }
    if (/(?:unauthori[sz]ed|forbidden|invalid api key|api key (?:is )?(?:invalid|missing)|authentication failed|invalid token|token (?:expired|invalid)|session (?:expired|invalid|not found)|session_id_not_found)/i.test(providerMessage)) {
      return new RealtimeProviderError(
        "AUTH_CONFIG_ERROR",
        providerId,
        `Provider authentication failed: ${providerMessage}`,
        { httpStatus, retryAfter: details?.retryAfter, transient: false }
      );
    }
    if (httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500 && /(?:invalid|required|missing|unsupported|malformed|bad request)/i.test(providerMessage)) {
      return new RealtimeProviderError(
        "INVALID_INPUT",
        providerId,
        `Provider rejected the request: ${providerMessage}`,
        { httpStatus, retryAfter: details?.retryAfter, transient: false }
      );
    }
  }

  if (httpStatus !== undefined) {
    if (httpStatus === 401 || httpStatus === 403) {
      return new RealtimeProviderError(
        "AUTH_CONFIG_ERROR",
        providerId,
        `Provider authentication failed (HTTP ${httpStatus})`,
        { httpStatus, retryAfter: details?.retryAfter, transient: false }
      );
    }
    if (httpStatus === 429) {
      return new RealtimeProviderError(
        "RATE_LIMITED",
        providerId,
        "Provider rate limit reached",
        { httpStatus, retryAfter: details?.retryAfter, transient: true }
      );
    }
    if (httpStatus === 408) {
      return new RealtimeProviderError("TIMEOUT", providerId, "Provider request timed out", {
        httpStatus,
        retryAfter: details?.retryAfter,
        transient: true,
      });
    }
    return new RealtimeProviderError(
      "PROVIDER_UNAVAILABLE",
      providerId,
      `Provider returned HTTP ${httpStatus}`,
      {
        httpStatus,
        retryAfter: details?.retryAfter,
        transient: httpStatus >= 500,
      }
    );
  }

  if (/timeout|timed out/i.test(message)) {
    return new RealtimeProviderError("TIMEOUT", providerId, "Provider request timed out", {
      transient: true,
    });
  }

  if (
    error instanceof SyntaxError ||
    /invalid content-type|response size limit exceeded/i.test(message)
  ) {
    return new RealtimeProviderError(
      "INVALID_RESPONSE",
      providerId,
      "Provider returned an invalid JSON response",
      { transient: false }
    );
  }

  if (/aborted|unsafe url|not allowlisted|non-public ip/i.test(message)) {
    return new RealtimeProviderError(
      "PROVIDER_UNAVAILABLE",
      providerId,
      "Provider request could not be completed",
      { transient: false }
    );
  }

  const code = details?.code ?? "";
  const transientNetworkCodes = new Set([
    "ECONNRESET",
    "ETIMEDOUT",
    "ECONNREFUSED",
    "EAI_AGAIN",
    "ENOTFOUND",
    "ENETUNREACH",
    "EHOSTUNREACH",
    "EPIPE",
  ]);
  return new RealtimeProviderError(
    "PROVIDER_UNAVAILABLE",
    providerId,
    "Provider request failed",
    { transient: transientNetworkCodes.has(code) }
  );
}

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
  return executeGuardedProviderBodylessJson<T>("GET", options);
}

export async function executeGuardedProviderBodylessJson<T>(
  method: "GET" | "DELETE",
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
      async (signal) => {
        try {
          return (await providerJsonTransport({
            url,
            method,
            headers,
            allowedHostnames,
            timeoutMs: policy.timeoutMs,
            signal,
          })) as T;
        } catch (error) {
          throw classifyRealtimeProviderTransportError(policy.providerId, error);
        }
      }
    );
  } catch (err) {
    if (err instanceof RealtimeProviderError) throw err;
    throw classifyRealtimeProviderTransportError(policy.providerId, err);
  }
}

export interface SecureProviderPostOptions {
  policy: ProviderPolicy;
  operation: string;
  url: string;
  body: unknown;
  maxRequestBytes?: number;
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
  return executeGuardedProviderWriteJson<T>("POST", options);
}

export async function executeGuardedProviderWriteJson<T>(
  method: "POST" | "PUT",
  options: SecureProviderPostOptions
): Promise<T> {
  const { policy, operation, url, body, maxRequestBytes, headers, allowedHostnames, costStatus, costUsd, ctx } = options;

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
      async (signal) => {
        try {
          return (await providerJsonTransport({
            url,
            method,
            body,
            maxRequestBytes,
            headers,
            allowedHostnames,
            timeoutMs: policy.timeoutMs,
            signal,
          })) as T;
        } catch (error) {
          throw classifyRealtimeProviderTransportError(policy.providerId, error);
        }
      }
    );
  } catch (err) {
    if (err instanceof RealtimeProviderError) throw err;
    throw classifyRealtimeProviderTransportError(policy.providerId, err);
  }
}
