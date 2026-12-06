"use server";

import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { createStorageKey, storage } from "@/lib/storage";
import { revalidatePath } from "next/cache";

const MAX_EDIT_CHARS = 16_000;

export type BranchItem = {
  id: string;
  name: string;
  parentBranchId: string | null;
  forkMessageId: string | null;
  createdAt: Date;
};

/** Lists all branches for a conversation owned by the current user. */
export async function listConversationBranches(conversationId: string): Promise<{
  activeBranchId: string | null;
  branches: BranchItem[];
}> {
  const user = await requireUser();
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId: user.id, deletedAt: null },
    select: { id: true, activeBranchId: true },
  });

  if (!conversation) {
    throw new Error("Conversation not found");
  }

  const branches = await prisma.conversationBranch.findMany({
    where: { conversationId },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      name: true,
      parentBranchId: true,
      forkMessageId: true,
      createdAt: true,
    },
  });

  return { activeBranchId: conversation.activeBranchId, branches };
}

/**
 * Edits a user message by creating a new conversation branch, preserving the
 * original branch and all historical messages.
 */
export async function editMessageAndBranch(
  conversationId: string,
  messageId: string,
  newContent: string
) {
  const user = await requireUser();
  const trimmed = newContent.trim();

  if (!trimmed) {
    throw new Error("Message cannot be empty");
  }
  if (trimmed.length > MAX_EDIT_CHARS) {
    throw new Error(`Message exceeds ${MAX_EDIT_CHARS} character limit`);
  }

  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId: user.id, deletedAt: null },
    select: { id: true, activeBranchId: true },
  });

  if (!conversation) {
    throw new Error("Conversation not found");
  }

  const activeMessages = await prisma.message.findMany({
    where: {
      conversationId,
      branchId: conversation.activeBranchId,
      supersededAt: null,
    },
    orderBy: { createdAt: "asc" },
  });

  const targetIndex = activeMessages.findIndex((m) => m.id === messageId);
  if (targetIndex === -1) {
    throw new Error("Message not found");
  }

  const target = activeMessages[targetIndex];
  if (target.role !== "USER") {
    throw new Error("Only user messages can be edited");
  }

  const ancestors = activeMessages.slice(0, targetIndex);
  const existingBranchCount = await prisma.conversationBranch.count({
    where: { conversationId },
  });

  const result = await prisma.$transaction(async (tx) => {
    const branch = await tx.conversationBranch.create({
      data: {
        conversationId,
        name: `Branch ${existingBranchCount + 1}`,
        parentBranchId: conversation.activeBranchId,
        forkMessageId: messageId,
      },
    });

    // Map original message id -> id of the message copy in the new branch.
    const idMap = new Map<string, string>();

    for (const ancestor of ancestors) {
      const created = await tx.message.create({
        data: {
          conversationId,
          branchId: branch.id,
          parentMessageId: ancestor.id,
          versionNumber: ancestor.versionNumber,
          role: ancestor.role,
          status: ancestor.status,
          content: ancestor.content,
          parts: ancestor.parts ?? undefined,
          createdAt: ancestor.createdAt,
        },
      });
      idMap.set(ancestor.id, created.id);
    }

    const editedMessage = await tx.message.create({
      data: {
        conversationId,
        branchId: branch.id,
        parentMessageId: target.id,
        versionNumber: target.versionNumber + 1,
        role: "USER",
        status: "COMPLETE",
        content: trimmed,
        parts: [{ type: "text", text: trimmed }],
      },
    });

    // Map the edited source message to its replacement in the new branch too.
    idMap.set(target.id, editedMessage.id);

    // P0-07 (C): preserve attachments when forking a branch. Copy each
    // attachment row onto the corresponding copied message, referencing a
    // copied object under a new unique storage key so both branches work.
    const sourceMessageIds = [...ancestors.map((a) => a.id), target.id];
    const sourceAttachments = await tx.attachment.findMany({
      where: {
        conversationId,
        messageId: { in: sourceMessageIds },
        deletedAt: null,
      },
    });

    for (const att of sourceAttachments) {
      if (!att.messageId) continue;
      const newMessageId = idMap.get(att.messageId);
      if (!newMessageId) continue;
      const newStorageKey = createStorageKey(att.ownerId, conversationId, att.fileExtension || "bin");
      let objectCopied = false;
      try {
        const data = await storage.getObject(att.storageKey);
        await storage.putObject(newStorageKey, data);
        objectCopied = true;
      } catch {
        // Without a copied object we can't create a second unique row; skip
        // rather than create a dangling reference.
      }
      if (!objectCopied) continue;
      await tx.attachment.create({
        data: {
          ownerId: att.ownerId,
          conversationId,
          messageId: newMessageId,
          originalName: att.originalName,
          storageKey: newStorageKey,
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
          fileExtension: att.fileExtension,
          checksum: att.checksum,
          processingStatus: att.processingStatus,
          extractedText: att.extractedText,
          metadata: att.metadata ?? undefined,
        },
      });
    }

    await tx.conversation.update({
      where: { id: conversationId },
      data: {
        activeBranchId: branch.id,
        lastMessageAt: new Date(),
      },
    });

    return { branchId: branch.id, editedMessage };
  });

  revalidatePath(`/c/${conversationId}`);
  return result;
}

/** Switches the active branch for a conversation owned by the current user. */
export async function switchConversationBranch(
  conversationId: string,
  branchId: string | null
) {
  const user = await requireUser();
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId: user.id, deletedAt: null },
    select: { id: true },
  });

  if (!conversation) {
    throw new Error("Conversation not found");
  }

  if (branchId !== null) {
    const branch = await prisma.conversationBranch.findFirst({
      where: { id: branchId, conversationId },
      select: { id: true },
    });
    if (!branch) {
      throw new Error("Branch not found");
    }
  }

  // P0-06: refuse to switch branches while a generation is active on this
  // conversation, so an in-flight response cannot be saved to the wrong branch.
  const hasRedis = Boolean(
    process.env.UPSTASH_REDIS_REST_URL?.trim() && process.env.UPSTASH_REDIS_REST_TOKEN?.trim()
  );
  if (hasRedis) {
    const { redis } = await import("@/lib/redis");
    const locked = await redis.exists(`chat:lock:${conversationId}`).catch(() => 0);
    if (locked) {
      throw new Error("Cannot switch branches while a response is being generated.");
    }
  }

  await prisma.conversation.update({
    where: { id: conversationId },
    data: { activeBranchId: branchId },
  });

  revalidatePath(`/c/${conversationId}`);
  return { branchId };
}

export type MessageVersionItem = {
  id: string;
  content: string;
  versionNumber: number;
  role: "USER" | "ASSISTANT" | "SYSTEM" | "TOOL";
  branchId: string | null;
  supersededAt: Date | null;
  createdAt: Date;
  isCurrent: boolean;
};

/**
 * Lists all historical versions related to a message (same parentMessageId chain
 * or superseded assistant responses in the same branch), scoped to the owning user.
 */
export async function listMessageVersions(
  conversationId: string,
  messageId: string
): Promise<MessageVersionItem[]> {
  const user = await requireUser();
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId: user.id, deletedAt: null },
    select: { id: true, activeBranchId: true },
  });

  if (!conversation) {
    throw new Error("Conversation not found");
  }

  const target = await prisma.message.findFirst({
    where: { id: messageId, conversationId },
  });

  if (!target) {
    throw new Error("Message not found");
  }

  const rootId = target.parentMessageId ?? target.id;
  const isAssistant = target.role === "ASSISTANT";
  const branchId = target.branchId;
  const candidates = await prisma.message.findMany({
    where: {
      conversationId,
      OR: [
        { id: rootId },
        { parentMessageId: rootId },
        // Assistant regeneration marks prior answers superseded in-place.
        ...(target.parentMessageId ? [{ id: target.parentMessageId }] : []),
        ...(isAssistant && branchId ? [{ branchId, role: "ASSISTANT" as const, supersededAt: { not: null } }] : []),
      ],
    },
    orderBy: [{ versionNumber: "asc" }, { createdAt: "asc" }],
  });

  // P0-07 (B): only include messages actually in THIS message's version
  // chain, not unrelated assistant answers on the same branch.
  const versions = isAssistant
    ? candidates.filter((v) => {
        const chained =
          v.id === rootId ||
          v.parentMessageId === rootId ||
          (target.parentMessageId !== null && v.id === target.parentMessageId) ||
          v.supersededAt !== null ||
          v.id === target.id;
        // Exclude unrelated active assistant messages on the branch.
        return chained;
      })
    : candidates;

  return versions.map((v) => ({
    id: v.id,
    content: v.content,
    versionNumber: v.versionNumber,
    role: v.role,
    branchId: v.branchId,
    supersededAt: v.supersededAt,
    createdAt: v.createdAt,
    isCurrent:
      v.supersededAt === null && v.branchId === conversation.activeBranchId,
  }));
}

/**
 * Non-destructively restores an earlier message version.
 * - For USER messages: creates a new branch with the restored content.
 * - For ASSISTANT messages: marks current active assistant message superseded
 *   and restores the selected version on the active branch.
 */
export async function restoreMessageVersion(
  conversationId: string,
  versionMessageId: string
) {
  const user = await requireUser();
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId: user.id, deletedAt: null },
    select: { id: true, activeBranchId: true },
  });

  if (!conversation) {
    throw new Error("Conversation not found");
  }

  const versionMsg = await prisma.message.findFirst({
    where: { id: versionMessageId, conversationId },
  });

  if (!versionMsg) {
    throw new Error("Version not found");
  }

  if (versionMsg.role === "USER") {
    // P0-07: restore THIS version's content onto THIS message's own version
    // chain — not simply "the most recently active user message on the branch".
    const rootId = versionMsg.parentMessageId ?? versionMsg.id;
    const activeUserMessages = await prisma.message.findMany({
      where: {
        conversationId,
        branchId: conversation.activeBranchId,
        role: "USER",
        supersededAt: null,
      },
      orderBy: { createdAt: "asc" },
    });
    const inChain = (m: { id: string; parentMessageId: string | null }) =>
      m.id === versionMsg.id || m.id === rootId || m.parentMessageId === rootId || m.id === versionMsg.parentMessageId;
    const target =
      activeUserMessages.find(inChain) ??
      activeUserMessages.find((m) => m.id === versionMsg.id);
    if (!target) {
      throw new Error("Cannot restore version: matching active user message not found on this branch");
    }
    return editMessageAndBranch(conversationId, target.id, versionMsg.content);
  }

  await prisma.$transaction(async (tx) => {
    await tx.message.updateMany({
      where: {
        conversationId,
        branchId: conversation.activeBranchId,
        role: "ASSISTANT",
        supersededAt: null,
      },
      data: { supersededAt: new Date() },
    });

    await tx.message.create({
      data: {
        conversationId,
        branchId: conversation.activeBranchId,
        parentMessageId: versionMsg.parentMessageId ?? versionMsg.id,
        versionNumber: versionMsg.versionNumber + 1,
        role: "ASSISTANT",
        status: "COMPLETE",
        content: versionMsg.content,
        parts: versionMsg.parts ?? [{ type: "text", text: versionMsg.content }],
      },
    });
  });

  revalidatePath(`/c/${conversationId}`);
  return { restored: true };
}
