export const CONVERSATION_ROLES = ["OWNER", "EDITOR", "VIEWER"] as const;
export type ConversationRole = (typeof CONVERSATION_ROLES)[number];
export const INVITATION_ROLES = ["EDITOR", "VIEWER"] as const;
export type InvitationRole = (typeof INVITATION_ROLES)[number];

export interface MembershipLike {
  userId: string;
  role: ConversationRole;
  removedAt?: Date | string | null;
}

export interface ConversationOwnerLike {
  userId: string;
}

export function hasActiveCollaborator(ownerUserId: string, members: Array<{ userId: string; removedAt?: Date | string | null }>): boolean {
  return members.some((member) => member.userId !== ownerUserId && !member.removedAt);
}

/** Owner retained via `Conversation.userId` AND/OR active OWNER membership. */
export function effectiveRole(
  conversation: ConversationOwnerLike,
  members: MembershipLike[],
  userId: string
): ConversationRole | null {
  if (!userId) return null;
  if (conversation.userId === userId) return "OWNER";
  const m = members.find((x) => x.userId === userId && !x.removedAt);
  return m?.role ?? null;
}

export function canView(role: ConversationRole | null): boolean {
  return role === "OWNER" || role === "EDITOR" || role === "VIEWER";
}

export function canSendMessage(role: ConversationRole | null): boolean {
  return role === "OWNER" || role === "EDITOR"; // VIEWER cannot send
}

export function canManageConversation(role: ConversationRole | null): boolean {
  return role === "OWNER"; // owner-only membership/invitation/manage
}

export function canManageMembers(role: ConversationRole | null): boolean {
  return role === "OWNER";
}

export function canManageInvitations(role: ConversationRole | null): boolean {
  return role === "OWNER";
}

export function canChangeRole(role: ConversationRole | null, targetRole: ConversationRole): boolean {
  return role === "OWNER" && targetRole !== "OWNER"; // no self/client owner assignment; use explicit owner transfer flow if added
}

export function canRemoveMember(role: ConversationRole | null, targetUserId: string, actorUserId: string): boolean {
  if (role !== "OWNER") return false;
  return targetUserId !== actorUserId; // owner cannot accidentally remove self; use leave/owner-transfer rules
}

export function canLeave(role: ConversationRole | null): boolean {
  return role === "EDITOR" || role === "VIEWER"; // owner leave needs separate ownership transfer; not silently orphan
}

