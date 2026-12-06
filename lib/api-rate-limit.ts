import { NextResponse } from "next/server";
import { checkRateLimit } from "./rate-limit";

/**
 * Enforces per-user, per-route rate limiting via `checkRateLimit` and returns
 * a 429/503 NextResponse when blocked or unavailable, or `null` when allowed.
 */
export async function enforceApiRateLimit(
  userId: string,
  routeKey: string,
  limit = 30,
  windowMs = 60_000
): Promise<NextResponse | null> {
  const result = await checkRateLimit(`api:${routeKey}:${userId}`, limit, windowMs);
  if (result.allowed) return null;

  return NextResponse.json(
    {
      error: result.unavailable
        ? "Rate limit service unavailable"
        : "Too many requests. Please try again later.",
      retryAfterSeconds: result.retryAfterSeconds,
    },
    {
      status: result.unavailable ? 503 : 429,
      headers: { "Retry-After": String(result.retryAfterSeconds) },
    }
  );
}
