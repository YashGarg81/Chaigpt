import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import {
  buildOwnedAttachmentConversationQuery,
  pageOwnedAttachmentConversations,
} from "@/features/attachments/utils/attachment-library-query";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";

/** Lists conversation choices owned by the signed-in user for attachment views. */
export async function GET(request: Request) {
  await auth.protect();
  const user = await requireUser();
  const rate = await checkRateLimit(`attachments:conversation-scope:${user.id}`, 60, 60_000);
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

  const conversations = await prisma.conversation.findMany(
    buildOwnedAttachmentConversationQuery(
      user.id,
      new URL(request.url).searchParams.get("imagesOnly") === "true"
    )
  );

  return Response.json(
    pageOwnedAttachmentConversations(conversations),
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
