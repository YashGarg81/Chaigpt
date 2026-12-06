import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { checkRateLimit } from "@/lib/rate-limit";
import { canView } from "@/features/collaboration/roles";
import { getConversationRole, listMembers } from "@/features/collaboration/membership";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  await auth.protect(); const user = await requireUser(); const { id } = await ctx.params;
  const rate = await checkRateLimit(`collab:members:${user.id}`, 60, 60_000);
  if (!rate.allowed) return Response.json({ error: "Too many requests" }, { status: 429 });
  const role = await getConversationRole(id, user.id);
  if (!canView(role)) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ members: await listMembers(id), role });
}

export async function POST() { return Response.json({ error: "Not found" }, { status: 404 }); }

