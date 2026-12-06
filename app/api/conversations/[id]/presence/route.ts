import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { getConversationRole, listMembers } from "@/features/collaboration/membership";
import { checkRateLimit } from "@/lib/rate-limit";
import { readBoundedJson } from "@/lib/request-body";
import { redis } from "@/lib/redis";

type Context = { params: Promise<{ id: string }> };

const key = (conversationId: string, userId: string) => "collab:presence:" + conversationId + ":" + userId;

async function handlePresence(req: Request, { params }: Context) {
  await auth.protect();
  const user = await requireUser();
  const { id } = await params;
  const role = await getConversationRole(id, user.id);
  if (!role) return Response.json({ error: "Forbidden" }, { status: 403 });
  const rate = await checkRateLimit("collab:presence:" + id + ":" + user.id, 60, 60_000);
  if (!rate.allowed) return Response.json({ error: "Presence unavailable" }, { status: rate.unavailable ? 503 : 429 });

  if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) {
    return Response.json({ participants: [] });
  }
  try {
    if (req.method === "POST") {
      const body = await readBoundedJson(req, 256) as { isTyping?: unknown } | null;
      const typingUntil = role !== "VIEWER" && body?.isTyping === true ? Date.now() + 5000 : 0;
      await redis.set(key(id, user.id), { typingUntil }, { ex: 25 });
    }
    const roster = await listMembers(id);
    if (!roster.length) return Response.json({ participants: [] });
    const entries = await redis.mget<Array<{ typingUntil: number } | null>>(...roster.map((member) => key(id, member.userId)));
    const participants = roster.flatMap((member, index) => {
      const entry = entries[index];
      return entry ? [{ userId: member.userId, displayName: member.displayName, isTyping: entry.typingUntil > Date.now() }] : [];
    });
    return Response.json({ participants }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Presence unavailable" }, { status: 503 });
  }
}

export { handlePresence as GET, handlePresence as POST };
