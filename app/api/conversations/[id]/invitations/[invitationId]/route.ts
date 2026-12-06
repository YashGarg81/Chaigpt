import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { canManageInvitations } from "@/features/collaboration/roles";
import { getConversationRole } from "@/features/collaboration/membership";

type Ctx = { params: Promise<{ id: string; invitationId: string }> };

export async function DELETE(_req: Request, ctx: Ctx) {
  await auth.protect(); const user = await requireUser(); const { id, invitationId } = await ctx.params;
  const rate = await checkRateLimit(`collab:revoke-invite:${user.id}`, 30, 60_000); if (!rate.allowed) return Response.json({ error: "Too many requests" }, { status: 429 });
  if (!canManageInvitations(await getConversationRole(id, user.id))) return Response.json({ error: "Not found" }, { status: 404 });
  await prisma.conversationInvitation.updateMany({ where: { id: invitationId, conversationId: id, revokedAt: null }, data: { revokedAt: new Date() } });
  return Response.json({ ok: true });
}
