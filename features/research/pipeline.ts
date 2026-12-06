import crypto from "node:crypto";
import { prisma } from "@/lib/db";
import { createTavilySearchProvider } from "./sources/provider";
import { fetchResearchSource } from "./sources/fetch-extract";
import { getResearchLimits, type ResearchDepth } from "./config";
import { extractFindings, groupFindings, planResearch, verifyFindings } from "./analysis";
import type { RealtimeProviderRequest } from "@/features/realtime/types";

export async function createResearchRun(input: { userId: string; conversationId?: string; question: string; depth?: ResearchDepth }) {
  const depth = input.depth ?? "standard";
  return prisma.researchRun.create({ data: { userId: input.userId, conversationId: input.conversationId, question: input.question.trim().slice(0, 2_000), depth, limits: getResearchLimits(depth), status: "queued" } });
}

export async function executeResearchRun(runId: string, ctx: RealtimeProviderRequest) {
  const run = await prisma.researchRun.findFirst({ where: { id: runId, userId: ctx.userId }, include: { sources: true } });
  if (!run) throw new Error("Research run not found");
  const limits = getResearchLimits((run.depth as ResearchDepth) || "standard");
  await prisma.researchRun.update({ where: { id: run.id }, data: { status: "planning" } });
  const plan = await planResearch(run.question, ctx.signal);
  await prisma.researchRun.update({ where: { id: run.id }, data: { plan } });
  await prisma.researchStep.create({ data: { runId: run.id, kind: "planning", status: "completed", startedAt: new Date(), completedAt: new Date(), checkpoint: plan } });
  const provider = createTavilySearchProvider(ctx);
  const queries = [...new Set(plan.searchQueries)].slice(0, limits.maxSearches);
  const searchResults = (await Promise.all(queries.map((query) => provider.search(query, { maxResults: Math.ceil(limits.maxSources / queries.length), signal: ctx.signal }).catch(() => [])))).flat();
  const unique = searchResults.filter((item, index, all) => all.findIndex((candidate) => candidate.url === item.url) === index).slice(0, limits.maxSources);
  await prisma.researchRun.update({ where: { id: run.id }, data: { status: "fetching" } });
  for (const item of unique) {
    if (ctx.signal?.aborted) throw new Error("Research cancelled");
    const canonicalUrl = item.url;
    let fetched: Awaited<ReturnType<typeof fetchResearchSource>> | null = null;
    try { fetched = await fetchResearchSource(item.url, ctx.signal); } catch { /* unavailable source */ }
    await prisma.researchSource.upsert({ where: { runId_canonicalUrl: { runId: run.id, canonicalUrl } }, create: { runId: run.id, url: item.url, canonicalUrl, title: item.title.slice(0, 300), domain: item.domain, publishedAt: item.publishedDate ? new Date(item.publishedDate) : undefined, fetchedAt: fetched ? new Date() : undefined, status: fetched ? "fetched" : "unavailable", extractedText: fetched?.extractedText, snippet: item.snippet.slice(0, 2_000), contentHash: fetched ? crypto.createHash("sha256").update(fetched.extractedText).digest("hex") : undefined, qualityScore: item.domain.endsWith(".gov") || item.domain.endsWith(".edu") ? 0.9 : 0.6, qualityNotes: "Heuristic domain/evidence score" }, update: { status: fetched ? "fetched" : "unavailable", fetchedAt: fetched ? new Date() : undefined, extractedText: fetched?.extractedText, snippet: item.snippet.slice(0, 2_000) } });
  }
  const sources = await prisma.researchSource.findMany({ where: { runId: run.id }, orderBy: { createdAt: "asc" } });
  const rawFindings = await extractFindings(run.question, sources, ctx.signal);
  const verified = verifyFindings(rawFindings.findings, sources);
  const groups = groupFindings(verified);
  await prisma.researchRun.update({ where: { id: run.id }, data: { status: "analyzing" } });
  if (verified.length) await prisma.researchFinding.createMany({ data: verified.map((finding) => ({ runId: run.id, sourceId: sources[finding.sourceIndex].id, subQuestion: finding.subQuestion, claim: finding.claim, excerpt: finding.excerpt, confidence: finding.confidence, stance: finding.stance })) });
  if (groups.length) await prisma.researchClaimGroup.createMany({ data: groups.map((group) => ({ runId: run.id, summary: group.summary, agreement: group.agreement, sources: group.sources })) });
  const markdown = `# Deep Research: ${run.question}\n\n## Executive summary\n\nPlanned ${queries.length} search angle(s), reviewed ${sources.length} source(s), and retained ${verified.length} verified finding(s).\n\n## Findings\n\n${verified.map((finding) => `- ${finding.claim} [${finding.sourceIndex + 1}]`).join("\n") || "No claims passed citation verification."}\n\n## Comparison and conflicts\n\n${groups.map((group) => `- **${group.agreement}** ${group.summary} (sources: ${group.sources.map((index) => `[${index + 1}]`).join(", ")})`).join("\n") || "No claim groups were established."}\n\n## Limitations\n\nUnavailable, paywalled, or insufficiently supported sources are not treated as confirmed evidence.\n\n## Sources\n\n${sources.map((source, index) => `[${index + 1}] ${source.title} — ${source.url}`).join("\n")}`;
  const report = await prisma.researchReport.create({ data: { runId: run.id, title: `Deep Research: ${run.question.slice(0, 120)}`, markdown, content: { citations: sources.map((source, index) => ({ marker: index + 1, sourceId: source.id, url: source.url })), verifiedFindingCount: verified.length, groups } } });
  await prisma.researchRun.update({ where: { id: run.id }, data: { status: "completed", completedAt: new Date(), partial: verified.length === 0 || sources.length === 0 } });
  return report;
}
