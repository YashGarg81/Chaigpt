import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { canSendMessage } from "@/features/collaboration/roles";
import { getConversationRole } from "@/features/collaboration/membership";
import { abortLocalGeneration, cancelGeneration, readCancellation, readGeneration } from "@/features/collaboration/generation";
import { checkRateLimit } from "@/lib/rate-limit";
import { prisma } from "@/lib/db";
import { redis } from "@/lib/redis";

type Ctx = { params: Promise<{ id: string }> };
const noStore = { "Cache-Control": "no-store" };

export async function POST(req: Request, ctx: Ctx) {
  await auth.protect();
  const user = await requireUser();
  const { id: conversationId } = await ctx.params;
  let generationId = "";
  try {
    const body = await req.json() as { generationId?: unknown };
    generationId = typeof body.generationId === "string" ? body.generationId.trim() : "";
  } catch { /* invalid body handled below */ }
  if (!generationId || generationId.length > 200) return Response.json({ error: "generationId required" }, { status: 400, headers: noStore });

  const rate = await checkRateLimit(`conversation:generation-cancel:${user.id}`, 30, 60_000);
  if (!rate.allowed) return Response.json({ error: "Too many requests" }, { status: 429, headers: noStore });

  const conversation = await prisma.conversation.findFirst({ where: { id: conversationId, deletedAt: null }, select: { id: true } });
  if (!conversation) return Response.json({ error: "Conversation not found" }, { status: 404, headers: noStore });
  // Always re-read current membership and role; never trust client identity/role.
  const role = await getConversationRole(conversationId, user.id);
  if (!canSendMessage(role)) return Response.json({ error: "Insufficient role" }, { status: 403, headers: noStore });

  const redisEnabled = Boolean(process.env.UPSTASH_REDIS_REST_URL?.trim() && process.env.UPSTASH_REDIS_REST_TOKEN?.trim());
  if (!redisEnabled) return Response.json({ error: "Cancellation service unavailable" }, { status: 503, headers: noStore });

  try {
    const priorCancellation = await readCancellation(redis, generationId);
    if (priorCancellation?.conversationId === conversationId && priorCancellation.id === generationId) {
      return Response.json({ status: "already_cancelled", generationId }, { status: 200, headers: noStore });
    }

    const generation = await readGeneration(redis, generationId);
    if (!generation || generation.conversationId !== conversationId || generation.id !== generationId || generation.lockKey !== `chat:lock:${conversationId}`) {
      return Response.json({ error: "Generation not found" }, { status: 404, headers: noStore });
    }
    if (generation.state !== "active") return Response.json({ error: `Generation ${generation.state}` }, { status: 409, headers: noStore });

    // Lua rechecks exact conversation/generation, active state, stored lock token and current lock owner atomically.
    const result = Number(await cancelGeneration(redis, { id: generationId, conversationId, lockKey: generation.lockKey, lockToken: generation.lockToken }));
    if (result === 1) {
      abortLocalGeneration(generationId, conversationId);
      return Response.json({ status: "cancelled", generationId }, { status: 200, headers: noStore });
    }

    const cancellation = await readCancellation(redis, generationId);
    if (cancellation?.conversationId === conversationId && cancellation.id === generationId) {
      return Response.json({ status: "already_cancelled", generationId }, { status: 200, headers: noStore });
    }
    const latest = await readGeneration(redis, generationId);
    if (!latest || latest.conversationId !== conversationId || latest.id !== generationId) return Response.json({ error: "Generation not found" }, { status: 404, headers: noStore });
    return Response.json({ error: "Generation is no longer active or lock ownership changed" }, { status: 409, headers: noStore });
  } catch (error) {
    console.error("Shared generation cancellation failed", error);
    return Response.json({ error: "Cancellation service unavailable" }, { status: 503, headers: noStore });
  }
}
