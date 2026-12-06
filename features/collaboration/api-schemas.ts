import { z } from "zod";
import { INVITATION_ROLES } from "./roles";

const id = z.string().trim().min(1).max(256);
const clientRequestId = z.string().trim().min(1).max(128).optional();

export const createInvitationSchema = z.object({
  role: z.enum(INVITATION_ROLES).default("EDITOR"),
  expiresInHours: z.number().int().positive().max(8760).optional(),
  // No invited userId/owner/role-by-client; token returned once; invited identity proven by auth at accept.
}).strict();

export const acceptInvitationSchema = z.object({
  token: z.string().trim().min(16).max(512),
}).strict();

export const revokeInvitationSchema = z.object({ id }).strict();

export const listMembersSchema = z.object({ conversationId: id }).strict();

export const changeRoleSchema = z.object({
  conversationId: id,
  userId: id,
  role: z.enum(["EDITOR", "VIEWER"]), // cannot self-assign OWNER
}).strict();

export const removeMemberSchema = z.object({ conversationId: id, userId: id }).strict();
export const leaveSchema = z.object({ conversationId: id }).strict();

export const sendMessageSchema = z.object({
  conversationId: id,
  content: z.string().min(1).max(16000),
  clientMessageId: clientRequestId, // Stage 2 attribution only; duplicate generation is Stage 3
  // sender identity NEVER client-provided
}).strict();
