import { prisma } from "@/lib/db";
import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { loadChatMessages } from "@/features/ai/actions/chat-store";
import { checkRateLimit } from "@/lib/rate-limit";
import { canView } from "@/features/collaboration/roles";
import { getConversationRole } from "@/features/collaboration/membership";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  await auth.protect(); const user = await requireUser(); const { id } = await ctx.params;
  const rate = await checkRateLimit(`conversation:messages:${user.id}`, 60, 60_000);
  if (!rate.allowed) return Response.json({ error: "Too many requests" }, { status: 429 });
  const role = await getConversationRole(id, user.id);
  if (!canView(role)) return Response.json({ error: "Not found" }, { status: 404 });
  const url = new URL(req.url); const branchId = url.searchParams.get("branchId");
  try {
    const messages = await loadChatMessages(id, branchId); // membership rechecked; owner-only attachments not exposed
    const [generation, conversation] = await Promise.all([
      prisma.conversationGeneration.findFirst({
        where: { conversationId: id, state: { in: ["STARTED", "CANCELLING"] }, startedAt: { gt: new Date(Date.now() - 120_000) } },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      }),
      prisma.conversation.findUniqueOrThrow({
        where: { id },
        select: {
          user: { select: { id: true, firstName: true, lastName: true } },
          members: { where: { removedAt: null }, select: { user: { select: { id: true, firstName: true, lastName: true } } } },
        },
      }),
    ]);
    const participants = [
      conversation.user,
      ...conversation.members.map(({ user }) => user).filter((member) => member.id !== conversation.user.id),
    ];
    return Response.json({ messages, generation, role, participants }, { headers: { "Cache-Control": "no-store" } });
  } catch { return Response.json({ error: "Not found" }, { status: 404 }); }
}
