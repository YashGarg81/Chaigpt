import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { generateResearchReportPdf } from "@/features/research/utils/research-pdf";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  await auth.protect(); const user = await requireUser(); const { id } = await params;
  const run = await prisma.researchRun.findFirst({ where: { id, userId: user.id }, include: { sources: true, reports: { orderBy: { version: "desc" }, take: 1 } } });
  const report = run?.reports[0]; if (!run || !report) return Response.json({ error: "Report not found" }, { status: 404 });
  const pdf = await generateResearchReportPdf({ objective: run.question, executiveSummary: `Research report for ${run.question}`, sources: run.sources.map((s) => ({ title: s.title, url: s.url, domain: s.domain, snippet: s.snippet ?? "", ...(s.publishedAt ? { publishedDate: s.publishedAt.toISOString() } : {}) })), limitations: run.partial ? ["This report is partial and should be independently verified."] : [], retrievedAt: report.createdAt.toISOString(), stage: "completed", stagesCompleted: ["search", "fetch", "report"], freshness: "live", searchDepth: run.depth === "quick" ? "basic" : "advanced", domainCount: new Set(run.sources.map((s) => s.domain)).size });
  return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="research-${id}.pdf"` } });
}
