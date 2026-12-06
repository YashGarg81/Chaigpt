import { loadChatMessages } from '@/features/ai/actions/chat-store';
import { getConversationRole } from '@/features/collaboration/membership';
import { hasActiveCollaborator } from '@/features/collaboration/roles';
import { requireUser } from '@/features/auth/action/require-user';
import { prisma } from '@/lib/db';
import { ConversationView } from '@/features/conversation/components/conversation-view';
import { notFound } from 'next/navigation';
import React from 'react'

type ConversationPageProps = {
    params: Promise<{ id: string }>;
  };

/**
 * Conversation page — loads messages and renders the chat UI for a given ID.
 */
const page = async({params}:ConversationPageProps) => {
    const {id} = await params;

    const user = await requireUser();
    const role = await getConversationRole(id, user.id);
    if (!role) notFound();
    const conversation = await prisma.conversation.findUnique({
      where: { id, deletedAt: null },
      select: { title: true, model: true, isTemporary: true, userId: true,
        members: { where: { removedAt: null }, select: { userId: true } },
        conversationContinuations: { select: { sourceConversationId: true, shareId: true } } },
    });
    if (!conversation) notFound();
    const source = conversation.conversationContinuations.find((item) => item.sourceConversationId)?.sourceConversationId;
    const sourceId = source && await getConversationRole(source, user.id) ? source : undefined;
    const initialMessages = await loadChatMessages(id).catch(() => notFound());
    

  return (
    <ConversationView
      key={id}
      conversationId={id}
      initialMessages={initialMessages}
      role={role}
      viewerId={user.id}
      initialTitle={conversation.title}
      initialModel={conversation.model ?? user.defaultModel}
      sourceId={sourceId}
      initialTemporary={conversation.isTemporary}
      initiallyShared={role !== "OWNER" || hasActiveCollaborator(conversation.userId, conversation.members)}
    />
  )
}

export default page
