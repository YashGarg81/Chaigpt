import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { MAX_ATTACHMENTS_PER_CONVERSATION } from "@/features/attachments/utils/validation";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";

const MAX_LISTED_ATTACHMENTS = MAX_ATTACHMENTS_PER_CONVERSATION;

/**
 * W4: owner-scoped attachment listing for a conversation.
 *
 * Only ever returns non-deleted attachments belonging to the signed-in user in
 * a conversation the same user owns — storage keys and extracted text are not
 * exposed here (use `GET /api/attachments/[id]?preview=1` for a preview).
 */
export async function GET(req: Request) {
  await auth.protect();
  const user = await requireUser();

  const rate = await checkRateLimit(`attachments:list:${user.id}`, 120, 60_000);
  if (rate.unavailable) {
    return Response.json(
      { error: "Rate limit service unavailable" },
      { status: 503, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many requests. Please slow down." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  const conversationId = new URL(req.url).searchParams.get("conversationId")?.trim();
  if (!conversationId) {
    return Response.json({ error: "Missing conversationId" }, { status: 400 });
  }

  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId: user.id, deletedAt: null },
    select: { id: true },
  });
  if (!conversation) {
    return Response.json({ error: "Conversation not found" }, { status: 404 });
  }

  const attachments = await prisma.attachment.findMany({
    where: {
      ownerId: user.id,
      conversationId: conversation.id,
      deletedAt: null,
    },
    orderBy: { createdAt: "asc" },
    take: MAX_LISTED_ATTACHMENTS,
    select: {
      id: true,
      originalName: true,
      mimeType: true,
      sizeBytes: true,
      fileExtension: true,
      processingStatus: true,
      messageId: true,
      createdAt: true,
    },
  });

  return Response.json(
    { attachments, truncated: attachments.length === MAX_LISTED_ATTACHMENTS },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
