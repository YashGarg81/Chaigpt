export const MAX_ATTACHMENT_SCOPE_CONVERSATIONS = 500;

/** Build the owner-only, bounded query used by attachment conversation selection. */
export function buildOwnedAttachmentConversationQuery(
  userId: string,
  imagesOnly = false
) {
  return {
    where: {
      userId,
      deletedAt: null,
      attachments: {
        some: {
          deletedAt: null,
          ...(imagesOnly ? { mimeType: { startsWith: "image/" } } : {}),
        },
      },
    },
    orderBy: { lastMessageAt: "desc" as const },
    take: MAX_ATTACHMENT_SCOPE_CONVERSATIONS + 1,
    select: { id: true, title: true, lastMessageAt: true },
  };
}

export function pageOwnedAttachmentConversations<T>(conversations: T[]) {
  return {
    conversations: conversations.slice(0, MAX_ATTACHMENT_SCOPE_CONVERSATIONS),
    truncated: conversations.length > MAX_ATTACHMENT_SCOPE_CONVERSATIONS,
  };
}
