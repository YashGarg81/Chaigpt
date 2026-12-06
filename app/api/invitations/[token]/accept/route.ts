import { auth, currentUser } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { redis } from "@/lib/redis";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { hashShareToken } from "@/features/share/utils/tokens";

type Ctx = { params: Promise<{ token: string }> };

export async function POST(_req: Request, ctx: Ctx) {
  await auth.protect(); const user = await requireUser(); const { token } = await ctx.params;
  const rate = await checkRateLimit(`collab:accept:${user.id}`, 20, 60_000); if (!rate.allowed) return Response.json({ error: "Too many requests" }, { status: 429 });
  if (!token || token.length < 16) return Response.json({ error: "Invitation not found" }, { status: 404 });
  const tokenHash = hashShareToken(token);
  const now = new Date();
  const targeted = await prisma.conversationInvitation.findUnique({
    where: { tokenHash },
    select: { invitedEmail: true, conversationId: true },
  });
  if (!targeted) return Response.json({ error: "Invitation not found" }, { status: 404 });
  const invitedEmail = targeted.invitedEmail;
  if (invitedEmail) {
    const clerkUser = await currentUser();
    const matches = clerkUser?.emailAddresses.some((email) =>
      email.verification?.status === "verified" &&
      email.emailAddress.toLowerCase() === invitedEmail.toLowerCase()
    );
    if (!matches) return Response.json({ error: "Invitation not found" }, { status: 404 });
  }

  const lockKey = "chat:lock:" + targeted.conversationId;
  const lease = crypto.randomUUID();
  const redisConfigured = Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
  if (redisConfigured) {
    const acquired = await redis.set(lockKey, lease, { nx: true, ex: 30 }).catch(() => null);
    if (acquired !== "OK") return Response.json({ error: "The conversation is busy. Try joining again shortly." }, { status: 409 });
  }
  try {
    const result = await prisma.$transaction(async (tx) => {
      // Atomic single-use acceptance; revoked/expired cannot be reused; duplicate acceptance safe.
      const claimed = await tx.conversationInvitation.updateMany({
        where: { tokenHash, invitedEmail: invitedEmail ?? null, conversation: { deletedAt: null, isTemporary: false }, revokedAt: null, acceptedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        data: { acceptedAt: now, acceptedByUserId: user.id },
      });
      if (claimed.count === 0) return { ok: false as const };
      const invitation = await tx.conversationInvitation.findUnique({ where: { tokenHash }, select: { conversationId: true, role: true } });
      if (!invitation) return { ok: false as const };
      await tx.conversationMember.upsert({
        where: { conversationId_userId: { conversationId: invitation.conversationId, userId: user.id } },
        update: { role: invitation.role, removedAt: null },
        create: { conversationId: invitation.conversationId, userId: user.id, role: invitation.role },
      });
      return { ok: true as const, conversationId: invitation.conversationId };
    });

    if (!result.ok) return Response.json({ error: "Invitation not found" }, { status: 404 }); // no private details
    return Response.json({ conversationId: result.conversationId });
  } finally {
    if (redisConfigured) await redis.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", [lockKey], [lease]).catch(() => {});
  }
}
