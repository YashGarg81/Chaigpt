import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { readBoundedJson, RequestBodyTooLargeError } from "@/lib/request-body";
import { hashShareToken, verifySharePassword } from "@/features/share/utils/tokens";
import { filterSnapshotBySourceRoles, isSourceConversationActive } from "@/features/share/utils/share-snapshot";

type RouteContext = { params: Promise<{ token: string }> };

const unavailableShare = () =>
  Response.json(
    { error: "This link is not available" },
    {
      status: 404,
      headers: {
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex, nofollow",
      },
    }
  );

async function resolveActiveShare(token: string) {
  if (!token || token.length < 16) return null;
  const tokenHash = hashShareToken(token);
  const share = await prisma.conversationShare.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      conversationId: true,
      title: true,
      showTitle: true,
      snapshotJson: true,
      passwordHash: true,
      expiresAt: true,
      revokedAt: true,
      createdAt: true,
    },
  });
  if (!share) return null;
  if (share.revokedAt) return { status: "revoked" as const };
  if (share.expiresAt && share.expiresAt.getTime() <= Date.now()) {
    return { status: "expired" as const };
  }
  // Fail closed if source conversation is soft-deleted; do not serve stale shares.
  if (!(await isSourceConversationActive(share.conversationId))) {
    return { status: "deleted" as const };
  }
  const safeSnapshot = await filterSnapshotBySourceRoles(share.conversationId, share.snapshotJson);
  return { status: "active" as const, share: { ...share, snapshotJson: safeSnapshot } };
}

export async function GET(req: Request, context: RouteContext) {
  const { token } = await context.params;

  // Unauthenticated token lookups hit the DB; throttle to blunt token guessing
  // and scraping without breaking normal single-page views.
  const ip = clientIp(req);
  const rate = await checkRateLimit(`share:get:${ip}`, 60, 60_000);
  if (rate.unavailable) {
    return Response.json(
      { error: "Share service temporarily unavailable." },
      { status: 503, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many requests. Please try again later." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  const resolved = await resolveActiveShare(token);
  if (!resolved) {
    return unavailableShare();
  }
  if (resolved.status !== "active") return unavailableShare();

  const { share } = resolved;
  if (share.passwordHash) {
    return Response.json(
      {
        requiresPassword: true,
        title: share.showTitle ? share.title : "Shared Conversation",
      },
      { headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" } }
    );
  }

  return Response.json(
    {
      requiresPassword: false,
      createdAt: share.createdAt.toISOString(),
      snapshot: share.snapshotJson,
    },
    { headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" } }
  );
}

const MAX_SHARE_PASSWORD_LENGTH = 256;

/** Best-effort sanitized client IP; prefers proxy-set x-real-ip, then rightmost forwarded-for. */
function clientIp(req: Request): string {
  const real = req.headers.get("x-real-ip")?.trim();
  if (real && isIpLike(real)) return real;
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const parts = fwd.split(",").map((p) => p.trim()).filter(Boolean);
    // The rightmost entry is appended by the trusted proxy; don't trust the first.
    const candidate = parts[parts.length - 1];
    if (candidate && isIpLike(candidate)) return candidate;
  }
  return "unknown";
}

function isIpLike(s: string): boolean {
  return /^[0-9a-fA-F.:]+$/.test(s) && s.length <= 45;
}

export async function POST(req: Request, context: RouteContext) {
  const { token } = await context.params;
  const ip = clientIp(req);
  const rate = await checkRateLimit(`share:pw:${ip}:${hashShareToken(token || "")}`, 10, 60_000);
  if (rate.unavailable) {
    return Response.json(
      { error: "Rate limit service unavailable. Please try again shortly." },
      { status: 503, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many password attempts. Please try again later." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }
  const resolved = await resolveActiveShare(token);
  if (!resolved) {
    return Response.json({ error: "Share not found" }, { status: 404 });
  }
  if (resolved.status !== "active") {
    return Response.json({ error: `Share link is ${resolved.status}` }, { status: 410 });
  }

  const { share } = resolved;
  if (!share.passwordHash) {
    return Response.json(
      {
        requiresPassword: false,
        createdAt: share.createdAt.toISOString(),
        snapshot: share.snapshotJson,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  let body: unknown;
  try {
    body = await readBoundedJson(req, 4 * 1024);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return Response.json({ error: "Request body too large" }, { status: 413 });
    }
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { password } = (body ?? {}) as { password?: string };
  // 5.7: bound length before synchronous hashing.
  if (typeof password !== "string" || password.length > MAX_SHARE_PASSWORD_LENGTH || !verifySharePassword(password, share.passwordHash)) {
    return Response.json({ error: "Incorrect password" }, { status: 401 });
  }

  return Response.json(
    {
      requiresPassword: false,
      createdAt: share.createdAt.toISOString(),
      snapshot: share.snapshotJson,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
