import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { getConversationRole } from "@/features/collaboration/membership";
import { canView } from "@/features/collaboration/roles";

function parseAfter(raw: string | null) {
  if (!raw) return 0;
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  await auth.protect();
  const user = await requireUser();
  const limited = await enforceApiRateLimit(user.id, "agents:events", 60);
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

  const url = new URL(req.url);
  const after = parseAfter(url.searchParams.get("after"));
  if (after === null) return NextResponse.json({ error: "Invalid after cursor" }, { status: 400 });
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? "50")));
  if (!Number.isFinite(limit)) return NextResponse.json({ error: "Invalid pagination limit" }, { status: 400 });
  const events = await prisma.agentTaskEvent.findMany({
    where: { taskId: task.id, sequence: { gt: after } },
    orderBy: { sequence: "asc" },
    take: limit,
  });
  return NextResponse.json({
    events: events.map((event) => ({
      sequence: event.sequence,
      type: event.type,
      stepId: event.stepId,
      payload: event.payload ? (() => { try { return JSON.parse(event.payload); } catch { return null; } })() : null,
      createdAt: event.createdAt,
    })),
  }, { headers: { "Cache-Control": "no-store" } });
}
