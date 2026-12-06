import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { getConversationRole } from "@/features/collaboration/membership";
import { canView } from "@/features/collaboration/roles";

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  await auth.protect();
  const user = await requireUser();
  const limited = await enforceApiRateLimit(user.id, "agents:approvals", 60);
  if (limited) return limited;
  const { id } = await context.params;
  const task = await prisma.agentTask.findFirst({
    where: { id },
    select: { id: true, userId: true, conversationId: true },
  });
  if (!task) return NextResponse.json({ error: "Task not found" }, { status: 404 });
  if (task.userId !== user.id) {
    if (!task.conversationId) return NextResponse.json({ error: "Task not found" }, { status: 404 });
    const role = await getConversationRole(task.conversationId, user.id);
    if (!canView(role)) return NextResponse.json({ error: "Task not found" }, { status: 404 });
  }
  const approvals = await prisma.agentApproval.findMany({
    where: { taskId: task.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 100,
    select: {
      id: true, stepId: true, status: true, toolName: true, actionType: true,
      target: true, parameterVersion: true, expiresAt: true, resolvedAt: true,
      resolvedByUserId: true, rejectionReason: true, createdAt: true,
    },
  });
  return NextResponse.json({ approvals }, { headers: { "Cache-Control": "no-store" } });
}
