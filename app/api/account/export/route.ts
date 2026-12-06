import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { prisma } from "@/lib/db";

export async function GET() {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "export");
  if (rateLimited) return rateLimited;

  const [user, conversations, memories, memoryItems, memoryProposals, documents, tasks, projects, sessionSummaries, connectorResources, syncRuns, pages, sites, assistants, shares, integrations] =
    await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, firstName: true, lastName: true, bio: true, defaultModel: true, themePreference: true, createdAt: true },
      }),
      prisma.conversation.findMany({
        where: { userId, deletedAt: null },
        select: { id: true, title: true, model: true, createdAt: true, updatedAt: true },
        take: 200,
      }),
      prisma.userMemory.findMany({
        where: { userId },
        select: { id: true, category: true, content: true, createdAt: true },
        take: 200,
      }),
      prisma.memoryItem.findMany({ where: { userId }, take: 500 }),
      prisma.memoryProposal.findMany({ where: { userId }, take: 500 }),
      prisma.document.findMany({
        where: { userId },
        select: { id: true, title: true, content: true, version: true, createdAt: true, updatedAt: true },
        take: 200,
      }),
      prisma.userTask.findMany({ where: { userId }, take: 500 }),
      prisma.conversationFolder.findMany({ where: { userId }, take: 200 }),
      prisma.sessionSummary.findMany({ where: { userId }, take: 500 }),
      prisma.connectorResource.findMany({ where: { userId }, take: 500 }),
      prisma.syncRun.findMany({ where: { userId }, take: 200 }),
      prisma.page.findMany({
        where: { userId },
        select: { id: true, title: true, slug: true, content: true, createdAt: true },
        take: 200,
      }),
      prisma.site.findMany({
        where: { userId },
        select: { id: true, title: true, description: true, createdAt: true },
        take: 200,
      }),
      prisma.assistant.findMany({
        where: { userId },
        select: { id: true, name: true, description: true, version: true, createdAt: true },
        take: 200,
      }),
      prisma.conversationShare.findMany({
        where: { userId },
        select: { id: true, conversationId: true, title: true, expiresAt: true, revokedAt: true, createdAt: true },
        take: 200,
      }),
      prisma.integrationConnection.findMany({
        where: { userId },
        select: { id: true, provider: true, scopes: true, revokedAt: true, createdAt: true },
        take: 50,
      }),
    ]);

  return new NextResponse(
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        user,
        conversations,
        memories,
        memoryItems,
        memoryProposals,
        documents,
        tasks,
        projects,
        sessionSummaries,
        connectorResources,
        syncRuns,
        pages,
        sites,
        assistants,
        shares,
        integrations,
      },
      null,
      2
    ),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": 'attachment; filename="chaigpt-account-export.json"',
        "Cache-Control": "no-store",
      },
    }
  );
}
