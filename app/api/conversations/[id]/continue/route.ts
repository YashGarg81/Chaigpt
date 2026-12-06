import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { getConversationRole } from "@/features/collaboration/membership";
import { checkRateLimit } from "@/lib/rate-limit";
import { prisma } from "@/lib/db";
import { redis } from "@/lib/redis";
import { RELEASE_PENDING_LUA, SHARE_IDEMPOTENCY_PENDING_TTL_SECONDS, newPendingToken } from "@/lib/share-idempotency";
import { readBoundedJson } from "@/lib/request-body";
import { shouldPersistMemoryAndSummary } from "@/features/workstream10/temporary-chat";
import {
  buildExtractiveFallbackSummary,
  formatStructuredSummaryText,
  generateRollingSummary,
  parseConversationSummaryData,
} from "@/features/context/utils/summarization";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  await auth.protect();
  const user = await requireUser();
  const { id: conversationId } = await context.params;

  const role = await getConversationRole(conversationId, user.id);
  if (!role || role === "VIEWER") {
    return Response.json(
      { error: "Forbidden: only OWNER or EDITOR can continue a conversation" },
      { status: 403 }
    );
  }

  const rate = await checkRateLimit(`continue:${conversationId}:${user.id}`, 10, 60_000);
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many continuation requests" },
      {
        status: rate.unavailable ? 503 : 429,
        headers: { "Retry-After": String(rate.retryAfterSeconds) },
      }
    );
  }

  const source = await prisma.conversation.findFirst({
    where: { id: conversationId, deletedAt: null },
    select: {
      id: true,
      title: true,
      userId: true,
      model: true,
      isTemporary: true,
      activeBranchId: true,
    },
  });

  if (!source) {
    return Response.json({ error: "Conversation not found" }, { status: 404 });
  }

  if (!shouldPersistMemoryAndSummary(source.isTemporary)) {
    return Response.json(
      {
        error:
          "Temporary conversations cannot be automatically continued into persistent conversations.",
      },
      { status: 403 }
    );
  }

  const priorSummaryRow = await prisma.conversationSummary.findFirst({
    where: {
      conversationId: source.id,
      branchId: source.activeBranchId ?? "main",
      userId: source.userId,
    },
    select: { summaryJson: true, coveredUntilMessageId: true },
  }).catch(() => null);
  const previousSummary = parseConversationSummaryData(priorSummaryRow?.summaryJson);

  const body = await readBoundedJson(req, 1024).catch(() => null) as { clientRequestId?: unknown } | null;
  const rawKey = body?.clientRequestId;
  if (rawKey !== undefined && (typeof rawKey !== "string" || !/^[a-zA-Z0-9:_-]{1,150}$/.test(rawKey))) {
    return Response.json({ error: "Invalid continuation request key" }, { status: 400 });
  }
  const clientRequestKey = typeof rawKey === "string" ? rawKey : "default";

  // 1. Durable PostgreSQL idempotency check (source of truth)
  const existingDb = await prisma.conversationContinuation.findUnique({
    where: {
      sourceConversationId_recipientUserId_clientRequestKey: {
        sourceConversationId: source.id,
        recipientUserId: user.id,
        clientRequestKey,
      },
    },
    select: { conversationId: true },
  });
  if (existingDb) {
    if (!await getConversationRole(existingDb.conversationId, user.id)) return Response.json({ error: "Continuation not available" }, { status: 404 });
    return Response.json({
      conversationId: existingDb.conversationId,
      sourceConversationId: source.id,
      clientRequestId: clientRequestKey,
      idempotent: true,
    });
  }

  const idemKey = "continue:" + source.id + ":" + user.id + ":" + clientRequestKey;
  const pendingToken = newPendingToken();
  const useRedis = Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
  if (useRedis) {
    let acquired: string | null;
    try {
      acquired = await redis.set(idemKey, pendingToken, { ex: SHARE_IDEMPOTENCY_PENDING_TTL_SECONDS, nx: true });
    } catch {
      return Response.json({ error: "Continuation service temporarily unavailable" }, { status: 503 });
    }
    if (acquired !== "OK") return Response.json({ error: "Continuation already in progress" }, { status: 409 });
  }

  try {
    const messages = await prisma.message.findMany({
      where: {
        conversationId: source.id,
        branchId: source.activeBranchId ?? null,
        supersededAt: null,
        role: { in: ["USER", "ASSISTANT"] },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, role: true, content: true, createdAt: true, senderUserId: true },
      take: 200,
    });
    messages.reverse();

    const recentCount = 4;
    let olderMessages =
      messages.length > recentCount ? messages.slice(0, -recentCount) : [];
    if (priorSummaryRow?.coveredUntilMessageId) {
      const coveredIndex = olderMessages.findIndex((message) => message.id === priorSummaryRow.coveredUntilMessageId);
      if (coveredIndex >= 0) olderMessages = olderMessages.slice(coveredIndex + 1);
    }
    const recentMessages = messages.slice(-recentCount);

    const summarizable = olderMessages.map((m) => ({
      id: m.id,
      role: m.role === "ASSISTANT" ? ("assistant" as const) : ("user" as const),
      text: m.content,
    }));

    const summaryData =
      summarizable.length > 0
        ? await generateRollingSummary({
            messagesToSummarize: summarizable,
            previousSummary,
            modelId: source.model,
          }).then((summary) => summary.data).catch(() => buildExtractiveFallbackSummary(summarizable, previousSummary))
        : previousSummary ?? buildExtractiveFallbackSummary([], previousSummary);

    const summaryText = formatStructuredSummaryText(summaryData);

    let createdId: string;
    try {
      const created = await prisma.$transaction(async (tx) => {
        const currentRole = await getConversationRole(source.id, user.id, tx);
        if (currentRole !== "OWNER" && currentRole !== "EDITOR") throw new Error("Continuation access changed");
        const participants = await tx.conversationMember.findMany({
          where: { conversationId: source.id, removedAt: null, userId: { not: source.userId } },
          select: { userId: true, role: true },
        });
        const shared = participants.length > 0;
        const ownerId = shared ? source.userId : user.id;
        const conv = await tx.conversation.create({
          data: {
            userId: ownerId,
            title: `${source.title} (Continued)`,
            model: source.model,
            isTemporary: false,
          },
        });

        if (participants.length > 0) {
          await tx.conversationMember.createMany({
            data: participants.map((member) => ({
              conversationId: conv.id,
              userId: member.userId,
              role: member.role === "VIEWER" ? "VIEWER" : "EDITOR",
            })),
          });
        }

        await tx.conversationSummary.create({
          data: {
            conversationId: conv.id,
            userId: ownerId,
            branchId: "main",
            summaryJson: { ...summaryData },
            summaryText,
            coveredMessageCount: 0,
          },
        });

        for (const msg of recentMessages) {
          await tx.message.create({
            data: {
              conversationId: conv.id,
              role: msg.role,
              content: msg.content,
              createdAt: msg.createdAt,
              senderUserId: msg.senderUserId,
            },
          });
        }

        await tx.conversationContinuation.create({
          data: {
            scopeKey: `direct:${source.id}:${user.id}:${clientRequestKey}`,
            sourceConversationId: source.id,
            recipientUserId: user.id,
            clientRequestKey,
            conversationId: conv.id,
          },
        });

        return conv;
      }, { isolationLevel: "Serializable" });
      createdId = created.id;
    } catch (txErr) {
      // Resolve unique constraint conflict by reading the committed durable record
      const conflict = await prisma.conversationContinuation.findUnique({
        where: {
          sourceConversationId_recipientUserId_clientRequestKey: {
            sourceConversationId: source.id,
            recipientUserId: user.id,
            clientRequestKey,
          },
        },
        select: { conversationId: true },
      });
      if (conflict) {
        if (!await getConversationRole(conflict.conversationId, user.id)) return Response.json({ error: "Continuation not available" }, { status: 404 });
        return Response.json({
          conversationId: conflict.conversationId,
          sourceConversationId: source.id,
          clientRequestId: clientRequestKey,
          idempotent: true,
        });
      }
      throw txErr;
    }

    return Response.json({
      conversationId: createdId,
      sourceConversationId: source.id,
      clientRequestId: clientRequestKey,
      summaryProvenance: {
        sourceConversationId: source.id,
        summarizedMessageCount: olderMessages.length,
        retainedMessageCount: recentMessages.length,
        model: source.model,
      },
    });
  } finally {
    if (useRedis) await redis.eval(RELEASE_PENDING_LUA, [idemKey], [pendingToken]).catch(() => null);
  }
}
