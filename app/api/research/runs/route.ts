import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { readBoundedJson } from "@/lib/request-body";
import { createResearchRun } from "@/features/research/pipeline";
import { researchDepthSchema } from "@/features/research/config";
import { prisma } from "@/lib/db";

export async function GET() { await auth.protect(); const user = await requireUser(); return Response.json(await prisma.researchRun.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, question: true, depth: true, status: true, partial: true, createdAt: true, completedAt: true } })); }
export async function POST(req: Request) {
  await auth.protect(); const user = await requireUser();
  const body = await readBoundedJson(req, 32 * 1024).catch(() => null) as Record<string, unknown> | null;
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  if (question.length < 3 || question.length > 2000) return Response.json({ error: "Question must be 3-2000 characters" }, { status: 400 });
  const parsed = researchDepthSchema.safeParse(body?.depth ?? "standard"); if (!parsed.success) return Response.json({ error: "Invalid depth" }, { status: 400 });
  const run = await createResearchRun({ userId: user.id, conversationId: typeof body?.conversationId === "string" ? body.conversationId : undefined, question, depth: parsed.data });
  return Response.json({ run }, { status: 201 });
}
