import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { readBoundedJson } from "@/lib/request-body";
import { canManageMembers, canRemoveMember } from "@/features/collaboration/roles";
import { getConversationRole } from "@/features/collaboration/membership";

type Ctx = { params: Promise<{ id: string; userId: string }> };
const roleSchema = z.object({ role: z.enum(["EDITOR", "VIEWER"]) }).strict();

export async function PATCH(req: Request, ctx: Ctx) {
  await auth.protect(); const user = await requireUser(); const { id, userId } = await ctx.params;
  const rate = await checkRateLimit(`collab:role:${user.id}`, 30, 60_000); if (!rate.allowed) return Response.json({ error: "Too many requests" }, { status: 429 });
  if (!canManageMembers(await getConversationRole(id, user.id))) return Response.json({ error: "Not found" }, { status: 404 });
  const parsed = roleSchema.safeParse(await readBoundedJson(req, 4 * 1024).catch(() => ({}))); if (!parsed.success) return Response.json({ error: "Invalid role" }, { status: 400 });
  if (userId === user.id) return Response.json({ error: "Cannot change own owner role" }, { status: 400 });
  const conv = await prisma.conversation.findFirst({ where: { id, deletedAt: null }, select: { userId: true } }); if (!conv || conv.userId === userId) return Response.json({ error: "Not found" }, { status: 404 });
  const updated = await prisma.conversationMember.updateMany({
    where: { conversationId: id, userId, removedAt: null },
    data: { role: parsed.data.role },
  });
  if (updated.count !== 1) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ ok: true });
}

export async function DELETE(_req: Request, ctx: Ctx) {
  await auth.protect(); const user = await requireUser(); const { id, userId } = await ctx.params;
  const rate = await checkRateLimit(`collab:remove:${user.id}`, 30, 60_000); if (!rate.allowed) return Response.json({ error: "Too many requests" }, { status: 429 });
  const actorRole = await getConversationRole(id, user.id);
  if (!canRemoveMember(actorRole, userId, user.id)) return Response.json({ error: "Not found" }, { status: 404 });
  const conv = await prisma.conversation.findFirst({ where: { id, deletedAt: null }, select: { userId: true } }); if (!conv || conv.userId === userId) return Response.json({ error: "Not found" }, { status: 404 });
  await prisma.conversationMember.updateMany({ where: { conversationId: id, userId, removedAt: null }, data: { removedAt: new Date() } });
  return Response.json({ ok: true });
}

