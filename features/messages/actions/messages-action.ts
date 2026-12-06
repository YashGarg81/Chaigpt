"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import type { MessageRole } from "@/lib/generated/prisma/client";


/** Shape of a message record returned from the database. */
export type MessageItem = {
    id: string;
    conversationId: string;
    role: MessageRole;
    status: "PENDING" | "COMPLETE" | "ERROR";
    content: string;
    createdAt: Date;
    updatedAt: Date;
};

/**
 * Verifies that a conversation exists and belongs to the given user.
 *
 * @throws {Error} When the conversation is not found.
 */
async function assertOwnsConversation(conversationId: string, userId: string) {
    const conversation = await prisma.conversation.findFirst({
        // soft-deleted conversations are not accessible
        where: { id: conversationId, userId, deletedAt: null },
    });

    if (!conversation) {
        throw new Error("Conversation not found");
    }

    return conversation;
}

/** Load messages for a conversation (oldest → newest). */
export async function listMessages(
    conversationId: string
  ): Promise<MessageItem[]> {
    const user = await requireUser();
    const conversation = await assertOwnsConversation(conversationId, user.id);
  
    return prisma.message.findMany({
      // M2/L5: scope to active branch + non-superseded messages
      where: {
        conversationId,
        supersededAt: null,
        ...(conversation.activeBranchId ? { branchId: conversation.activeBranchId } : {}),
      },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        conversationId: true,
        role: true,
        status: true,
        content: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }
  
  /**
   * Create a user message in a conversation.
   * No AI reply yet — this only persists the user's text.
   * Optionally renames "New Chat" using the first message.
   */
  export async function createMessage(conversationId: string, content: string) {
    const user = await requireUser();
    const conversation = await assertOwnsConversation(conversationId, user.id);
  
    const trimmed = content.trim();
    if (!trimmed) {
      throw new Error("Message cannot be empty");
    }
    if (trimmed.length > 16_000) {
      throw new Error("Message exceeds 16000 character limit");
    }
  
    const message = await prisma.message.create({
      data: {
        conversationId,
        // L5: set branch + parts so the message is visible on the active branch
        branchId: conversation.activeBranchId ?? null,
        role: "USER",
        status: "COMPLETE",
        content: trimmed,
        parts: [{ type: "text", text: trimmed }],
      },
    });
  
    const shouldRename =
      conversation.title === "New Chat" || conversation.title.trim() === "";
  
    await prisma.conversation.update({
      where: { id: conversationId },
      data: {
        lastMessageAt: new Date(),
        ...(shouldRename
          ? {
              title:
                trimmed.length > 48 ? `${trimmed.slice(0, 48)}…` : trimmed,
            }
          : {}),
      },
    });
  
    revalidatePath("/");
    revalidatePath(`/c/${conversationId}`);
    return message;
  }
  
  /** Update message text (e.g. edit). */
  export async function updateMessage(messageId: string, content: string) {
    const user = await requireUser();
    const trimmed = content.trim();
  
    if (!trimmed) {
      throw new Error("Message cannot be empty");
    }
    if (trimmed.length > 16_000) {
      throw new Error("Message exceeds 16000 character limit");
    }
  
    const existing = await prisma.message.findUnique({
      where: { id: messageId },
      include: { conversation: true },
    });
  
    if (
      !existing ||
      existing.conversation.userId !== user.id ||
      existing.conversation.deletedAt !== null
    ) {
      throw new Error("Message not found");
    }
    // Only user messages carry editable text; rewriting an assistant turn in
    // place would desync it from the model transcript.
    if (existing.role !== "USER") {
      throw new Error("Only user messages can be edited");
    }
  
    const message = await prisma.message.update({
      where: { id: messageId },
      // M2: update BOTH content and parts (loadChatMessages prefers parts)
      data: { content: trimmed, parts: [{ type: "text", text: trimmed }] },
    });
  
    revalidatePath(`/c/${existing.conversationId}`);
    return message;
  }
  
  /** Delete a single message. */
  export async function deleteMessage(messageId: string) {
    const user = await requireUser();
  
    const existing = await prisma.message.findUnique({
      where: { id: messageId },
      include: { conversation: true },
    });
  
    if (
      !existing ||
      existing.conversation.userId !== user.id ||
      existing.conversation.deletedAt !== null
    ) {
      throw new Error("Message not found");
    }
  
    await prisma.message.delete({ where: { id: messageId } });
  
    revalidatePath(`/c/${existing.conversationId}`);
    return { id: messageId, conversationId: existing.conversationId };
  }
  