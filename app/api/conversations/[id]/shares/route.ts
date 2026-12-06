import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { readBoundedJson, RequestBodyTooLargeError } from "@/lib/request-body";
import {
  generateShareToken,
  hashSharePassword,
  hashShareToken,
} from "@/features/share/utils/tokens";
import { encryptIntegrationToken } from "@/lib/crypto/integration-tokens";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_req: Request, context: RouteContext) {
  await auth.protect();
  const user = await requireUser();
  const { id } = await context.params;

  const shares = await prisma.conversationShare.findMany({
    where: { conversationId: id, userId: user.id },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      title: true,
      branchId: true,
      includeTimestamps: true,
      includeAttachments: true,
      showTitle: true,
      passwordHash: true,
      expiresAt: true,
      revokedAt: true,
      createdAt: true,
    },
  });

  return Response.json({
    shares: shares.map((s) => ({
      id: s.id,
      title: s.title,
      branchId: s.branchId,
      includeTimestamps: s.includeTimestamps,
      includeAttachments: s.includeAttachments,
      showTitle: s.showTitle,
      hasPassword: Boolean(s.passwordHash),
      expiresAt: s.expiresAt?.toISOString() ?? null,
      revokedAt: s.revokedAt?.toISOString() ?? null,
      createdAt: s.createdAt.toISOString(),
    })),
  });
}

export async function POST(req: Request, context: RouteContext) {
  await auth.protect();
  const user = await requireUser();
  const { id } = await context.params;

  const rate = await checkRateLimit(`share:create:${user.id}`, 20, 60_000);
  if (rate.unavailable) {
    return Response.json(
      { error: "Sharing service temporarily unavailable." },
      { status: 503, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many share requests. Please slow down." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  let body: unknown;
  try {
    body = await readBoundedJson(req, 16 * 1024);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return Response.json({ error: "Request body too large" }, { status: 413 });
    }
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Request body must be a JSON object" }, { status: 400 });
  }

  const {
    branchId,
    includeTimestamps = true,
    includeAttachments = true,
    showTitle = true,
    expiresInHours,
    password,
  } = body as {
    branchId?: string | null;
    includeTimestamps?: boolean;
    includeAttachments?: boolean;
    showTitle?: boolean;
    expiresInHours?: number | null;
    password?: string | null;
  };

  // Reject type-confused input early: `Boolean("false")` would otherwise
  // silently enable options the caller tried to disable.
  if (
    (branchId !== undefined && branchId !== null && typeof branchId !== "string") ||
    typeof includeTimestamps !== "boolean" ||
    typeof includeAttachments !== "boolean" ||
    typeof showTitle !== "boolean" ||
    (password !== undefined && password !== null && typeof password !== "string")
  ) {
    return Response.json({ error: "Invalid share options" }, { status: 400 });
  }
  if (
    expiresInHours !== undefined &&
    expiresInHours !== null &&
    (typeof expiresInHours !== "number" ||
      !Number.isFinite(expiresInHours) ||
      expiresInHours <= 0 ||
      expiresInHours > 8_760)
  ) {
    return Response.json(
      { error: "expiresInHours must be between 1 and 8760" },
      { status: 400 }
    );
  }

  const conversation = await prisma.conversation.findFirst({
    where: { id, userId: user.id, deletedAt: null },
  });

  if (!conversation) {
    return Response.json({ error: "Conversation not found" }, { status: 404 });
  }

  const targetBranchId =
    branchId !== undefined ? branchId : conversation.activeBranchId;

  // 5.7: validate the branch id belongs to THIS conversation before snapshot.
  if (targetBranchId !== null) {
    const branch = await prisma.conversationBranch.findFirst({
      where: { id: targetBranchId, conversationId: id },
      select: { id: true },
    });
    if (!branch) {
      return Response.json({ error: "Branch not found for this conversation" }, { status: 400 });
    }
  }

  const rows = await prisma.message.findMany({
    where: {
      conversationId: id,
      branchId: targetBranchId,
      supersededAt: null,
      role: { in: ["USER", "ASSISTANT"] }, // strict shareable allowlist; never SYSTEM/TOOL
    },
    orderBy: { createdAt: "asc" },
  });

  const attachments = includeAttachments
    ? await prisma.attachment.findMany({
        where: {
          conversationId: id,
          ownerId: user.id,
          deletedAt: null,
          messageId: { in: rows.map((r) => r.id) },
        },
        select: {
          id: true,
          messageId: true,
          originalName: true,
          mimeType: true,
          sizeBytes: true,
        },
      })
    : [];

  const attByMsg = new Map<string, typeof attachments>();
  for (const att of attachments) {
    if (!att.messageId) continue;
    const list = attByMsg.get(att.messageId) ?? [];
    list.push(att);
    attByMsg.set(att.messageId, list);
  }

  const snapshotJson = {
    title: showTitle ? conversation.title : "Shared Conversation",
    branchId: targetBranchId || "main",
    messages: rows.map((r) => ({
      id: r.id,
      role: r.role === "ASSISTANT" ? "assistant" : "user", // only USER/ASSISTANT present; no system/tool collapse
      content: r.content,
      ...(includeTimestamps ? { createdAt: r.createdAt.toISOString() } : {}),
      ...(includeAttachments && attByMsg.has(r.id)
        ? {
            attachments: attByMsg.get(r.id)!.map((a) => ({
              originalName: a.originalName,
              mimeType: a.mimeType,
              sizeBytes: a.sizeBytes,
            })),
          }
        : {}),
    })),
  };

  const rawToken = generateShareToken();
  const tokenHash = hashShareToken(rawToken);
  const expiresAt =
    typeof expiresInHours === "number" && expiresInHours > 0
      ? new Date(Date.now() + expiresInHours * 3600_000)
      : null;
  // 5.7: bound share-password length before synchronous hashing.
  if (typeof password === "string" && password.length > 256) {
    return Response.json({ error: "Password too long" }, { status: 400 });
  }
  const passwordHash =
    typeof password === "string" && password.trim().length > 0
      ? hashSharePassword(password.trim())
      : null;
  let encryptedToken: ReturnType<typeof encryptIntegrationToken> | null = null;
  try { encryptedToken = encryptIntegrationToken(rawToken); } catch { /* legacy hash-only mode */ }

  const created = await prisma.conversationShare.create({
    data: {
      conversationId: id,
      userId: user.id,
      branchId: targetBranchId || "main",
      tokenHash,
      ...(encryptedToken ? { encryptedToken: encryptedToken.encrypted, tokenIv: encryptedToken.iv, tokenAuthTag: encryptedToken.authTag, tokenKeyVersion: encryptedToken.keyVersion } : {}),
      title: conversation.title,
      snapshotJson,
      includeTimestamps,
      includeAttachments,
      showTitle,
      passwordHash,
      expiresAt,
    },
  });

  return Response.json(
    {
      id: created.id,
      token: rawToken,
      shareUrl: `/share/${rawToken}`,
      expiresAt: created.expiresAt?.toISOString() ?? null,
      hasPassword: Boolean(created.passwordHash),
    },
    { status: 201 }
  );
}
