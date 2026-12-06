import { prisma } from "@/lib/db";
import { executeResearchRun } from "@/features/research/pipeline";

const workerId = `research-${crypto.randomUUID()}`;
const runs = await prisma.researchRun.findMany({ where: { status: { in: ["queued", "planning", "fetching", "analyzing"] }, cancelRequestedAt: null }, orderBy: { createdAt: "asc" }, take: 3 });
for (const run of runs) {
  try { await executeResearchRun(run.id, { userId: run.userId, conversationId: run.conversationId ?? undefined, requestId: workerId }); }
  catch (error) { await prisma.researchRun.updateMany({ where: { id: run.id, userId: run.userId }, data: { status: "failed", error: error instanceof Error ? error.message : "Research worker failed" } }); }
}
await prisma.$disconnect();
