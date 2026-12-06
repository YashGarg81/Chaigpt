import { prisma } from "@/lib/db";

export function isResumeIntent(text: string) { return /\b(continue where i left off|what was i working on|catch me up|what(?:'s| is) pending|resume my work)\b/i.test(text); }

export async function buildResumeDigest(userId: string, input?: { folderId?: string; since?: Date }) {
  const since = input?.since ?? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const folders = await prisma.conversationFolder.findMany({ where: { userId, archivedAt: null, ...(input?.folderId ? { id: input.folderId } : {}) }, include: { summaries: { orderBy: { createdAt: "desc" }, take: 1 }, activities: { orderBy: { createdAt: "desc" }, take: 10 }, conversations: { where: { updatedAt: { gte: since }, deletedAt: null }, orderBy: { updatedAt: "desc" }, take: 5, select: { id: true, title: true, updatedAt: true, lastMessageAt: true } }, tasks: { where: { status: { not: "done" } }, orderBy: [{ priority: "asc" }, { dueAt: "asc" }], take: 20, select: { id: true, title: true, status: true, priority: true, dueAt: true } }, documents: { where: { updatedAt: { gte: since } }, orderBy: { updatedAt: "desc" }, take: 10, select: { id: true, title: true, updatedAt: true } } } });
  const candidates = folders.map((folder) => ({ folder, score: folder.conversations.length * 3 + folder.activities.length + folder.tasks.length }));
  const selected = candidates.sort((a, b) => b.score - a.score)[0]?.folder;
  if (!selected) return { kind: "empty" as const, candidates: [] };
  const sources = [
    ...selected.conversations.map((conversation) => ({ type: "conversation", id: conversation.id, label: conversation.title, updatedAt: conversation.updatedAt })),
    ...selected.documents.map((document) => ({ type: "document", id: document.id, label: document.title, updatedAt: document.updatedAt })),
    ...selected.activities.map((event) => ({ type: "activity", id: event.id, label: event.type, updatedAt: event.createdAt })),
  ];
  return { kind: "digest" as const, project: { id: selected.id, name: selected.name, description: selected.description, goals: selected.goals }, summary: selected.summaries[0]?.content ?? "No project summary has been written yet.", pendingTasks: selected.tasks, recentConversations: selected.conversations, recentDocuments: selected.documents, activity: selected.activities, sources, generatedAt: new Date().toISOString() };
}

export async function saveSessionSummary(input: { userId: string; folderId?: string; conversationId?: string; summary: string; sourceRefs?: unknown; startedAt: Date }) { return prisma.sessionSummary.create({ data: { userId: input.userId, folderId: input.folderId, conversationId: input.conversationId, summary: input.summary.slice(0, 20_000), sourceRefs: (input.sourceRefs ?? []) as never, startedAt: input.startedAt } }); }
