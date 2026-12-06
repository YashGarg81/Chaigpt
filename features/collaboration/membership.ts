import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { effectiveRole, type ConversationRole } from "./roles";

type RoleDb = Prisma.TransactionClient | typeof prisma;

export async function getConversationRole(conversationId: string, userId: string, db: RoleDb = prisma): Promise<ConversationRole | null> {
  if (!conversationId || !userId) return null;
  const conversation = await db.conversation.findFirst({
    where: { id: conversationId, deletedAt: null },
    select: { userId: true, members: { select: { userId: true, role: true, removedAt: true } } },
  });
  if (!conversation) return null;
  return effectiveRole(conversation, conversation.members ?? [], userId);
}

export async function listMembers(conversationId: string) {
  const members = await prisma.conversationMember.findMany({
    where: { conversationId, removedAt: null },
    orderBy: { createdAt: "asc" },
    select: { userId: true, role: true, createdAt: true, user: { select: { firstName: true, lastName: true } } },
  });
  const owner = await prisma.conversation.findFirst({ where: { id: conversationId, deletedAt: null }, select: { userId: true, user: { select: { firstName: true, lastName: true } } } });
  const all = [...members];
  if (owner && !all.some((m) => m.userId === owner.userId)) all.unshift({ ...owner, role: "OWNER", createdAt: new Date(0) });
  return all.map(({ user, ...member }) => ({
    ...member,
    displayName: [user.firstName, user.lastName].filter(Boolean).join(" ") || "Participant",
  }));
}
