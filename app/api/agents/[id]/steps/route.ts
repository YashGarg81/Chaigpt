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
  const limited = await enforceApiRateLimit(user.id, "agents:steps", 60);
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
  const steps = await prisma.agentStep.findMany({
    where: { taskId: task.id },
    orderBy: [{ order: "asc" }, { id: "asc" }],
    select: {
      id: true, order: true, title: true, description: true, status: true,
      approvalRequired: true, startedAt: true, completedAt: true, errorCode: true,
    },
  });
  return NextResponse.json({ steps }, { headers: { "Cache-Control": "no-store" } });
}
