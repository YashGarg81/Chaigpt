import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { readBoundedJson, RequestBodyTooLargeError } from "@/lib/request-body";
import { redis } from "@/lib/redis";
import { COMPLETE_LUA, RECORD_CREATED_LUA, RELEASE_PENDING_LUA, SHARE_IDEMPOTENCY_COMPLETED_TTL_SECONDS, SHARE_IDEMPOTENCY_PENDING_TTL_SECONDS, completedConversationId, createdConversationId, createdValue, doneValue, isCreated, isPending, newPendingToken } from "@/lib/share-idempotency";
import { hashShareToken } from "@/features/share/utils/tokens";
import { isSourceConversationActive } from "@/features/share/utils/share-snapshot";
import {
  buildSharedContinuationCopy,
  shareSnapshotIsPermitted,
  ShareContinuationError,
} from "@/features/share/actions/continue-shared-conversation";

type RouteContext = { params: Promise<{ token: string }> };

const MAX_SHARE_PASSWORD_LENGTH = 256;

export async function POST(req: Request, context: RouteContext) {
  // Recipient authentication REQUIRED; owner derived server-side from Clerk only.
  await auth.protect();
  const user = await requireUser();

  const rate = await checkRateLimit(`share:continue:${user.id}`, 10, 60_000);
  if (rate.unavailable) {
    return Response.json({ error: "Service temporarily unavailable." }, { status: 503 });
  }
  if (!rate.allowed) {
    return Response.json({ error: "Too many requests. Please slow down." }, { status: 429 });
  }

  const { token } = await context.params;
  if (!token || token.length < 16) {
    return Response.json({ error: "Share not found" }, { status: 404 });
  }

  let body: unknown = {};
  try {
    body = await readBoundedJson(req, 4 * 1024);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return Response.json({ error: "Request body too large" }, { status: 413 });
    }
    // Empty body is acceptable for non-password shares.
    body = {};
  }
  const { password, clientRequestId } = (body ?? {}) as { password?: unknown; clientRequestId?: unknown };
  if (typeof password === "string" && password.length > MAX_SHARE_PASSWORD_LENGTH) {
    return Response.json({ error: "Incorrect password" }, { status: 403 });
  }

  const tokenHash = hashShareToken(token);
  const share = await prisma.conversationShare.findUnique({ where: { tokenHash } });
  if (!share) return Response.json({ error: "Share not found" }, { status: 404 });

  // Fail closed if source conversation is soft-deleted; re-read current state.
  if (!(await isSourceConversationActive(share.conversationId))) {
    return Response.json({ error: "Share link has been revoked" }, { status: 410 });
  }

  // Re-verify expiration, revocation, password at call time.
  try {
    shareSnapshotIsPermitted(share, password);
  } catch (error) {
    if (error instanceof ShareContinuationError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  // Durable DB idempotency scope + Redis fast-retry. DB is source of truth.
  const clientRequestKey =
    typeof clientRequestId === "string" && clientRequestId.length > 0 && clientRequestId.length <= 128
      ? clientRequestId
      : "default";
  const scopeKey = `share:${share.id}:recipient:${user.id}:request:${clientRequestKey}`;
  const idKey = scopeKey;

  const pendingValue = newPendingToken();
  let acquired = false;
  try {
    acquired = (await redis.set(idKey, pendingValue, { nx: true, ex: SHARE_IDEMPOTENCY_PENDING_TTL_SECONDS })) === "OK";
  } catch {
    return Response.json({ error: "Service temporarily unavailable." }, { status: 503 }); // fail closed
  }

  if (!acquired) {
    // Durable DB source of truth: return original authorized id if DB already committed.
    try {
      const durable = await prisma.conversationContinuation.findUnique({
        where: { scopeKey: idKey },
        select: { conversationId: true, recipientUserId: true, shareId: true },
      });
      if (durable && durable.recipientUserId === user.id && durable.shareId === share.id) {
        return Response.json({ conversationId: durable.conversationId, duplicate: true, recovered: true }, { status: 200 });
      }
    } catch { /* fail closed to retryable pending below */ }
    try {
      const existing = await redis.get(idKey);
      const done = completedConversationId(existing);
      if (done) return Response.json({ conversationId: done, duplicate: true, reused: true });
      // DB committed but completion failed -> recover original id; do NOT create another copy.
      const recovered = createdConversationId(existing);
      if (recovered && isCreated(existing)) {
        return Response.json({ conversationId: recovered, duplicate: true, recovered: true, completed: false }, { status: 200 });
      }
      // genuinely in progress -> clear retryable; no duplicate
      if (isPending(existing)) return Response.json({ error: "Continuation already in progress.", pending: true }, { status: 409, headers: { "Retry-After": "1" } });
    } catch { /* fail closed below */ }
    return Response.json({ error: "Continuation already in progress." }, { status: 409, headers: { "Retry-After": "1" } });
  }

  // 1) Create atomically in DB. ONLY release pending if DB tx failed.
  let conversationId: string; let messageCount: number;
  try {
    const r = await buildSharedContinuationCopy({
      shareId: share.id, recipientUserId: user.id, snapshotJson: share.snapshotJson,
      title: share.showTitle ? share.title : "Shared Conversation", conversationId: share.conversationId,
      scopeKey, clientRequestKey, sourceSenderUserId: share.userId,
    });
    conversationId = r.conversationId; messageCount = r.messageCount;
  } catch (error) {
    try { await redis.eval(RELEASE_PENDING_LUA, [idKey], [pendingValue]); } catch { /* best effort; own-pending only */ }
    console.error("share continue failed", error);
    return Response.json({ error: "Failed to create conversation." }, { status: 500 });
  }

  // 2) Preserve created id in recoverable `created` state (owner-checked). Never release created.
  const createdCurrent = createdValue(pendingValue, conversationId);
  try {
    await redis.eval(RECORD_CREATED_LUA, [idKey], [pendingValue, createdCurrent, SHARE_IDEMPOTENCY_PENDING_TTL_SECONDS]);
  } catch { /* cannot record; no second copy; no release; see limitation */ }

  // 3) Complete only if we still own current value; retry once. Never unconditional delete.
  let completed = false;
  try {
    completed = (await redis.eval(COMPLETE_LUA, [idKey], [createdCurrent, doneValue(conversationId), SHARE_IDEMPOTENCY_COMPLETED_TTL_SECONDS])) === 1;
    if (!completed) completed = (await redis.eval(COMPLETE_LUA, [idKey], [createdCurrent, doneValue(conversationId), SHARE_IDEMPOTENCY_COMPLETED_TTL_SECONDS])) === 1;
  } catch { /* leave `created` recoverable; do NOT claim durable completed; no release */ }

  return Response.json({ conversationId, messageCount, duplicate: false, completed, forkOfShareId: share.id }, { status: 201 });
}

