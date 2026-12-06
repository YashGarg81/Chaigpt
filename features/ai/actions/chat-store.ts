import { isTextUIPart, type UIMessage } from "ai";
import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { requireUser } from "@/features/auth/action/require-user";
import { canSendMessage, canView } from "@/features/collaboration/roles";
import { getConversationRole } from "@/features/collaboration/membership";

/** Extracts plain text from an AI SDK `UIMessage` by joining all text parts. */
function getMessageText(message: UIMessage) {
  return message.parts.filter(isTextUIPart).map((part) => part.text).join("");
}

/**
 * Normalizes stored message parts from the database into AI SDK `UIMessage` parts.
 * Falls back to a single text part when no structured parts are stored.
 */
function toUIMessageParts(
  parts: Prisma.JsonValue | null,
  content: string
): UIMessage["parts"] {
  const stored = parts as UIMessage["parts"] | null;
  if (Array.isArray(stored) && stored.length > 0) {
    return stored;
  }

  return [{ type: "text", text: content }];
}

/**
 * Loads all messages for a conversation from the database as AI SDK `UIMessage`s.
 *
 * @param conversationId - The conversation whose messages to load.
 * @returns Messages ordered oldest to newest, ready for `useChat`.
 */
export async function loadChatMessages(
  conversationId: string,
  branchId?: string | null
): Promise<UIMessage[]> {
  const user = await requireUser();
  const role = await getConversationRole(conversationId, user.id);
  if (!canView(role)) throw new Error("Conversation not found");
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, deletedAt: null },
    select: { id: true, activeBranchId: true, members: { where: { removedAt: null, userId: { not: user.id } }, select: { id: true }, take: 1 } },
  });

  if (!conversation) {
    throw new Error("Conversation not found");
  }

  const rows = await prisma.message.findMany({
    where: {
      conversationId,
      // P0-06: callers may pin the branch explicitly; default to active.
      branchId: branchId ?? conversation.activeBranchId,
      supersededAt: null,
      role: { in: ["USER", "ASSISTANT"] },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });

  const shared = role !== "OWNER" || Boolean(conversation.members?.length);
  const attachments = shared ? [] : await prisma.attachment.findMany({
    where: {
      conversationId,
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
      fileExtension: true,
    },
  });

  const byMessageId = new Map<string, typeof attachments>();
  for (const att of attachments) {
    if (!att.messageId) continue;
    const list = byMessageId.get(att.messageId) ?? [];
    list.push(att);
    byMessageId.set(att.messageId, list);
  }

  return rows.map((row) => {
    const msgAttachments = byMessageId.get(row.id);
    return {
      id: row.id,
      role: row.role === "ASSISTANT" ? "assistant" : "user",
      parts: toUIMessageParts(shared ? null : row.parts, row.content),
      metadata: {
        senderUserId: row.senderUserId, // server-derived attribution; no private account fields
        ...(msgAttachments && msgAttachments.length > 0
          ? { attachments: msgAttachments.map((a) => ({
              id: a.id,
              originalName: a.originalName,
              mimeType: a.mimeType,
              sizeBytes: a.sizeBytes,
              fileExtension: a.fileExtension,
            })) }
          : {}),
      },
    };
  });
}

type SaveChatMessagesOptions = {
  generationId?: string;
  updateTitle?: boolean;
  /**
   * P0-06: pin the branch. When omitted, the conversation's *current*
   * activeBranchId is used. Callers mid-generation should pass the branch
   * captured at request start so a concurrent branch switch can't misdirect
   * where messages are written.
   */
  branchId?: string | null;
  /** P0-05: message ids to mark superseded atomically with persisting `messages`. */
  supersedeIds?: string[];
  /** P0-05: run inside a caller-managed transaction instead of opening one. */
  tx?: Prisma.TransactionClient;
};

/**
 * Upserts AI SDK `UIMessage`s into the database for a conversation.
 *
 * @param conversationId - Target conversation ID.
 * @param messages - Messages to persist (system messages are skipped).
 * @param options.updateTitle - When true, auto-titles "New Chat" from the first user message.
 */
export async function saveChatMessages(
  conversationId: string,
  messages: UIMessage[],
  options: SaveChatMessagesOptions = {}
) {
  const { updateTitle = true, supersedeIds = [], tx } = options;
  const user = await requireUser();

  const firstUser = messages.find((message) => message.role === "user");
  const firstUserText = firstUser ? getMessageText(firstUser).trim() : "";

  const run = async (db: Prisma.TransactionClient) => {
    // Re-check membership INSIDE persistence transaction; removed/role-change cannot slip between auth and write.
    const conversationRole = await getConversationRole(conversationId, user.id, db);
    if (!canSendMessage(conversationRole)) throw new Error("Conversation not found");

    const conversation = await db.conversation.findFirst({
      where: { id: conversationId, deletedAt: null },
      select: { title: true, activeBranchId: true, userId: true },
    });
    if (!conversation) throw new Error("Conversation not found");

    // P0-06: pin branch; do NOT re-read activeBranchId at save time.
    const branchId = options.branchId ?? conversation.activeBranchId;

    // P0-05: supersede previous messages in the SAME transaction as persisting
    // the replacement, so an old answer is never superseded without its
    // replacement being committed.
    if (supersedeIds.length > 0) {
      await db.message.updateMany({
        where: { id: { in: supersedeIds }, conversationId },
        data: { supersededAt: new Date() },
      });
    }

    for (const message of messages) {
      if (message.role === "system") continue;

      const content = getMessageText(message);
      const role = message.role === "assistant" ? "ASSISTANT" : "USER";

      const existing = await db.message.findUnique({
        where: { id: message.id },
        select: { conversationId: true, role: true, senderUserId: true },
      });

      if (existing && existing.conversationId !== conversationId) {
        throw new Error("Message does not belong to this conversation");
      }

      // Cross-participant replay: only update your own original message of same role; no overwrite.
      if (existing && message.role === "user") {
        const ownSender = existing.senderUserId === user.id || !existing.senderUserId;
        const own = (existing.role ?? "USER") === "USER" && ownSender && (!existing.senderUserId ? conversation.userId === user.id : true);
        if (!own) throw new Error("Message does not belong to this conversation");
      }
      if (existing && message.role === "assistant" && (existing.role ?? "ASSISTANT") !== "ASSISTANT") throw new Error("Message does not belong to this conversation");

      if (existing) {
        const updated = await db.message.updateMany({
          where: { id: message.id, conversationId, ...(message.role === "user" ? { role: "USER" as const, senderUserId: existing.senderUserId } : {}) },
          data: { content, parts: message.parts as Prisma.InputJsonValue, status: "COMPLETE" },
        });
        if (updated.count !== 1) throw new Error("Message does not belong to this conversation");
      } else {
        await db.message.create({
          data: {
            id: message.id,
            conversationId,
            branchId,
            role,
            status: "COMPLETE",
            content,
            parts: message.parts as Prisma.InputJsonValue,
            senderUserId: message.role === "user" ? user.id : null,
            generationId: message.role === "assistant" ? options?.generationId : undefined,
          },
        });
      }
    }

    await db.conversation.update({
      where: { id: conversationId },
      data: {
        lastMessageAt: new Date(),
        title: updateTitle && conversation.title === "New Chat" && firstUserText ? firstUserText.slice(0, 48) : conversation.title,
      },
    });
  };

  if (tx) await run(tx);
  else await prisma.$transaction(run, { maxWait: 10_000, timeout: 20_000 });
}
