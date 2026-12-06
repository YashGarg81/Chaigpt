import { prisma } from "@/lib/db";
import { verifySharePassword } from "@/features/share/utils/tokens";
import { filterSnapshotBySourceRoles } from "@/features/share/utils/share-snapshot";

export class ShareContinuationError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ShareContinuationError";
  }
}

/**
 * Creates a NEW owner-scoped conversation for `recipientUserId` copying only
 * the permitted shared snapshot. Never mutates the source conversation.
 * Strips all private metadata, system prompts, credentials, and internal fields.
 * Original timestamps are preserved when present.
 */
export async function buildSharedContinuationCopy(params: {
  shareId: string;
  recipientUserId: string;
  snapshotJson: unknown;
  title: string;
  conversationId: string;
  scopeKey: string;
  clientRequestKey: string;
  sourceSenderUserId?: string | null;
}): Promise<{ conversationId: string; messageCount: number; reused?: boolean }> {
  const safe = await filterSnapshotBySourceRoles(params.conversationId, params.snapshotJson);
  const snapshot = { title: safe.title, branchId: safe.branchId };
  const permitted = safe.messages;

  const rows = permitted
    .map((m, index) => {
      const content = typeof m.content === "string" ? m.content : "";
      const role = m.role === "assistant" ? "ASSISTANT" : "USER";
      const createdAt =
        typeof m.createdAt === "string" && !Number.isNaN(Date.parse(m.createdAt))
          ? new Date(m.createdAt)
          : new Date();
      return {
        id: `${params.shareId}-${index}`,
        parentMessageId: index > 0 ? `${params.shareId}-${index - 1}` : null,
        role,
        content,
        createdAt,
      };
    });

  try {
  return await prisma.$transaction(async (tx) => {
    // Durable idempotency: return existing authorized result, no second copy.
    const existing = await tx.conversationContinuation.findUnique({ where: { scopeKey: params.scopeKey } });
    if (existing && existing.recipientUserId === params.recipientUserId && existing.shareId === params.shareId) {
      const messageCount = await tx.message.count({ where: { conversationId: existing.conversationId } });
      return { conversationId: existing.conversationId, messageCount, reused: true };
    }

    const conversation = await tx.conversation.create({
      data: {
        userId: params.recipientUserId,
        title: (params.title || snapshot.title || "Shared Conversation").slice(0, 200),
        // No systemPrompt copy. No model copy (recipient access not verified).
        // No metadata copy. No original-owner data.
      },
    });

    for (let offset = 0; offset < rows.length; offset += 250) {
      const batch = rows.slice(offset, offset + 250);
      await tx.message.createMany({
        data: batch.map((m) => ({
          id: m.id,
          conversationId: conversation.id,
          role: m.role as "USER" | "ASSISTANT",
          content: m.content,
          status: "COMPLETE" as const,
          createdAt: m.createdAt,
          parentMessageId: m.parentMessageId,
          // Supported minimal text part only; no private `parts`/`metadata` copy.
          parts: [{ type: "text", text: m.content }],
          senderUserId: m.role === "USER" ? (params.sourceSenderUserId ?? null) : null,
        })),
      });
    }

    if (rows.length > 0) {
      await tx.conversation.update({
        where: { id: conversation.id },
        data: { lastMessageAt: rows[rows.length - 1].createdAt },
      });
    }

    // Same transaction: idempotency record atomically with conversation + messages.
    await tx.conversationContinuation.create({
      data: {
        scopeKey: params.scopeKey,
        shareId: params.shareId,
        sourceConversationId: params.conversationId,
        recipientUserId: params.recipientUserId,
        // Namespace by share so the source-scoped unique key cannot collide
        // when the recipient continues the same source through another link.
        clientRequestKey: `${params.shareId}:${params.clientRequestKey}`,
        conversationId: conversation.id,
      },
    });

    return { conversationId: conversation.id, messageCount: rows.length };
  }, { maxWait: 10_000, timeout: 60_000 });
  } catch (error) {
    // Unique-constraint race: winner committed; return existing authorized result, no orphan copy.
    if (isUniqueViolation(error)) {
      const existing = await prisma.conversationContinuation.findUnique({ where: { scopeKey: params.scopeKey } });
      if (existing && existing.recipientUserId === params.recipientUserId && existing.shareId === params.shareId) {
        const messageCount = await prisma.message.count({ where: { conversationId: existing.conversationId } });
        return { conversationId: existing.conversationId, messageCount, reused: true };
      }
    }
    throw error;
  }
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: string }).code === "P2002");
}

export function shareSnapshotIsPermitted(share: {
  revokedAt: Date | null;
  expiresAt: Date | null;
  passwordHash: string | null;
}, password: unknown): void {
  if (share.revokedAt) throw new ShareContinuationError("Share link has been revoked", 410);
  if (share.expiresAt && share.expiresAt.getTime() <= Date.now()) {
    throw new ShareContinuationError("Share link has expired", 410);
  }
  if (share.passwordHash) {
    if (typeof password !== "string" || password.length > 256 || !verifySharePassword(password, share.passwordHash)) {
      throw new ShareContinuationError("Incorrect password", 403);
    }
  }
}




