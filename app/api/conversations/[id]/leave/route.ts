import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { redis } from "@/lib/redis";
import { checkRateLimit } from "@/lib/rate-limit";
import { canLeave } from "@/features/collaboration/roles";
import { getConversationRole } from "@/features/collaboration/membership";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_req: Request, ctx: Ctx) {
  await auth.protect(); const user = await requireUser(); const { id } = await ctx.params;
  const rate = await checkRateLimit(`collab:leave:${user.id}`, 30, 60_000); if (!rate.allowed) return Response.json({ error: "Too many requests" }, { status: 429 });
  const role = await getConversationRole(id, user.id);
  if (!canLeave(role)) return Response.json({ error: "Not found" }, { status: 404 });
  const lockKey = `chat:lock:${id}`; const lockToken = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const acquired = (await redis.set(lockKey, lockToken, { nx: true, ex: 60 })) === "OK";
  if (!acquired) return Response.json({ error: "Conversation busy" }, { status: 409 });
  try {
    await prisma.conversationMember.updateMany({ where: { conversationId: id, userId: user.id, removedAt: null }, data: { removedAt: new Date() } });
  } finally {
    try { await redis.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", [lockKey], [lockToken]); } catch { /* best effort */ }
  }
  return Response.json({ ok: true });
}

