import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { readBoundedJson } from "@/lib/request-body";
import { canManageInvitations } from "@/features/collaboration/roles";
import { getConversationRole } from "@/features/collaboration/membership";
import { generateShareToken, hashShareToken } from "@/features/share/utils/tokens";

type Ctx = { params: Promise<{ id: string }> };
const schema = z.object({ role: z.enum(["EDITOR", "VIEWER"]).default("EDITOR"), expiresInHours: z.number().int().positive().max(8760).default(168), invitedEmail: z.string().trim().email().max(254).optional() }).strict();

export async function POST(req: Request, ctx: Ctx) {
  await auth.protect(); const user = await requireUser(); const { id } = await ctx.params;
  const rate = await checkRateLimit(`collab:invite:${user.id}`, 20, 60_000); if (!rate.allowed) return Response.json({ error: "Too many requests" }, { status: 429 });
  if (!canManageInvitations(await getConversationRole(id, user.id))) return Response.json({ error: "Not found" }, { status: 404 });
  const source = await prisma.conversation.findFirst({ where: { id, userId: user.id, deletedAt: null, isTemporary: false }, select: { id: true } });
  if (!source) return Response.json({ error: "This conversation cannot be shared" }, { status: 404 });
  const parsed = schema.safeParse(await readBoundedJson(req, 4 * 1024).catch(() => null)); if (!parsed.success) return Response.json({ error: "Invalid invitation" }, { status: 400 });
  const raw = generateShareToken();
  await prisma.conversationInvitation.create({ data: { conversationId: id, inviterUserId: user.id, tokenHash: hashShareToken(raw), role: parsed.data.role, invitedEmail: parsed.data.invitedEmail?.toLowerCase(), expiresAt: new Date(Date.now() + parsed.data.expiresInHours * 3600_000) } });
  return Response.json({ token: raw, inviteUrl: "/join/" + raw, role: parsed.data.role }, { status: 201 }); // secret once; no private account data
}

export async function GET(_req: Request, ctx: Ctx) {
  await auth.protect(); const user = await requireUser(); const { id } = await ctx.params;
  if (!canManageInvitations(await getConversationRole(id, user.id))) return Response.json({ error: "Not found" }, { status: 404 });
  const invitations = await prisma.conversationInvitation.findMany({ where: { conversationId: id }, orderBy: { createdAt: "desc" }, select: { id: true, role: true, expiresAt: true, revokedAt: true, acceptedAt: true, createdAt: true } });
  return Response.json({ invitations }); // tokenHash never returned
}
