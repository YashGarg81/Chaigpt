import { describe, expect, it } from "bun:test";
import {
  buildOwnedAttachmentConversationQuery,
  MAX_ATTACHMENT_SCOPE_CONVERSATIONS,
  pageOwnedAttachmentConversations,
} from "@/features/attachments/utils/attachment-library-query";

describe("Phase C attachment conversation scope", () => {
  it("builds an owner-only, active-conversation query with attachment scope", () => {
    expect(buildOwnedAttachmentConversationQuery("session-user")).toEqual({
      where: {
        userId: "session-user",
        deletedAt: null,
        attachments: { some: { deletedAt: null } },
      },
      orderBy: { lastMessageAt: "desc" },
      take: 501,
      select: { id: true, title: true, lastMessageAt: true },
    });
  });

  it("limits the Images selector to conversations with active image attachments", () => {
    expect(buildOwnedAttachmentConversationQuery("session-user", true).where.attachments)
      .toEqual({ some: { deletedAt: null, mimeType: { startsWith: "image/" } } });
  });

  it("caps the conversation selector and reports truncation", () => {
    const conversations = Array.from({ length: MAX_ATTACHMENT_SCOPE_CONVERSATIONS + 1 }, (_, index) => index);
    expect(pageOwnedAttachmentConversations(conversations)).toEqual({
      conversations: conversations.slice(0, MAX_ATTACHMENT_SCOPE_CONVERSATIONS),
      truncated: true,
    });
  });
});
