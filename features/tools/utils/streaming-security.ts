import { isSafePublicUrl } from "@/features/search/utils/web-search";

export interface StreamingTransportPolicy {
  url: string;
  allowedHostnames: string[];
  connectTimeoutMs: number;
  idleChunkTimeoutMs: number;
  maxTotalDurationMs: number;
  maxResponseBytes: number;
  maxEventBytes: number;
  maxConcurrentStreamsPerUser: number;
  signal?: AbortSignal;
}

export const DEFAULT_STREAMING_LIMITS = {
  connectTimeoutMs: 5_000,
  idleChunkTimeoutMs: 10_000,
  maxTotalDurationMs: 60_000,
  maxResponseBytes: 2 * 1024 * 1024,
  maxEventBytes: 64 * 1024,
  maxConcurrentStreamsPerUser: 2,
} as const;

/**
 * Validates a future streaming transport request against Phase 0 security gates.
 * Does NOT open any SSE, WebSocket, or MCP connection.
 */
export function validateStreamingTransportPolicy(policy: StreamingTransportPolicy): {
  valid: boolean;
  reason?: string;
} {
  if (policy.signal?.aborted) {
    return { valid: false, reason: "Stream aborted before start" };
  }
  if (!isSafePublicUrl(policy.url)) {
    return { valid: false, reason: "Unsafe or non-HTTPS streaming URL rejected" };
  }
  const host = new URL(policy.url).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!policy.allowedHostnames.some((h) => h.toLowerCase() === host)) {
    return { valid: false, reason: `Streaming hostname not allowlisted: ${host}` };
  }
  if (policy.connectTimeoutMs <= 0 || policy.idleChunkTimeoutMs <= 0 || policy.maxTotalDurationMs <= 0) {
    return { valid: false, reason: "Invalid streaming timeout configuration" };
  }
  if (policy.maxResponseBytes <= 0 || policy.maxEventBytes <= 0 || policy.maxEventBytes > policy.maxResponseBytes) {
    return { valid: false, reason: "Invalid streaming size limits" };
  }
  if (policy.maxConcurrentStreamsPerUser <= 0) {
    return { valid: false, reason: "Invalid concurrent stream limit" };
  }
  return { valid: true };
}
