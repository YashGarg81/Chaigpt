import { executeResearchRun } from "@/features/research/pipeline";
import { prisma } from "@/lib/db";

export const maxDuration = 60;
export async function POST(req: Request) {
  const expected = process.env.CRON_SECRET?.trim();
  const supplied = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!expected || supplied !== expected) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const runs = await prisma.researchRun.findMany({ where: { status: { in: ["queued", "planning", "fetching", "analyzing"] }, cancelRequestedAt: null }, orderBy: { createdAt: "asc" }, take: 2 });
  const results: Array<{ id: string; status: string }> = [];
  for (const run of runs) { try { await executeResearchRun(run.id, { userId: run.userId, conversationId: run.conversationId ?? undefined, requestId: crypto.randomUUID(), signal: req.signal }); results.push({ id: run.id, status: "completed" }); } catch (error) { await prisma.researchRun.updateMany({ where: { id: run.id, userId: run.userId }, data: { status: "failed", error: error instanceof Error ? error.message : "Research failed" } }); results.push({ id: run.id, status: "failed" }); } }
  return Response.json({ results });
}
