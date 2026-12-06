import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";

const CreateProjectSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(2_000).optional(),
  goals: z.string().max(4_000).optional(),
  tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  instructions: z.string().max(500).optional(),
});

const UpdateProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(2_000).optional(),
  goals: z.string().max(4_000).optional(),
  tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  status: z.enum(["active", "paused", "completed"]).optional(),
  instructions: z.string().max(500).optional(),
  assignConversationId: z.string().min(1).optional(),
  unassignConversationId: z.string().min(1).optional(),
});

export async function GET() {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "projects");
  if (rateLimited) return rateLimited;

  const folders = await prisma.conversationFolder.findMany({
    where: { userId, archivedAt: null },
    include: {
      conversations: {
        select: { id: true, title: true },
        orderBy: { updatedAt: "desc" },
      },
    },
    orderBy: { updatedAt: "desc" },
  });

  const instructionRows = await prisma.userMemory.findMany({
    where: {
      userId,
      category: "instructions",
      sourceConversationId: { in: folders.map((f) => f.id) },
    },
  });
  const instructionsMap = new Map(
    instructionRows.map((r) => [r.sourceConversationId, r.content])
  );

  const projects = folders.map((f) => ({
    id: f.id,
    name: f.name,
    instructions: instructionsMap.get(f.id) ?? "",
    conversations: f.conversations,
  }));

  const activity = folders.length ? await prisma.activityEvent.findMany({ where: { userId, folderId: { in: folders.map((f) => f.id) } }, orderBy: { createdAt: "desc" }, take: 20 }) : [];
  return NextResponse.json({ projects, activity });
}

export async function POST(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "projects");
  if (rateLimited) return rateLimited;

  const parsed = CreateProjectSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid project payload" }, { status: 400 });
  }

  const folder = await prisma.conversationFolder.create({
    data: { userId, name: parsed.data.name.trim(), description: parsed.data.description?.trim(), goals: parsed.data.goals?.trim(), tags: parsed.data.tags ?? [] },
  });
  await prisma.activityEvent.create({ data: { userId, folderId: folder.id, type: "PROJECT_CREATED", payload: { name: folder.name } } });

  if (parsed.data.instructions?.trim()) {
    await prisma.userMemory.create({
      data: {
        userId,
        category: "instructions",
        content: parsed.data.instructions.trim().slice(0, 500),
        sourceConversationId: folder.id,
      },
    });
  }

  return NextResponse.json({ project: folder }, { status: 201 });
}

export async function PATCH(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "projects");
  if (rateLimited) return rateLimited;

  const parsed = UpdateProjectSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid project update payload" }, { status: 400 });
  }

  const folder = await prisma.conversationFolder.findFirst({
    where: { id: parsed.data.id, userId },
  });
  if (!folder) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  if (parsed.data.name) {
    await prisma.conversationFolder.update({
      where: { id: folder.id },
      data: { name: parsed.data.name.trim() },
    });
  }
  const projectData = { ...(parsed.data.description !== undefined ? { description: parsed.data.description.trim() } : {}), ...(parsed.data.goals !== undefined ? { goals: parsed.data.goals.trim() } : {}), ...(parsed.data.tags !== undefined ? { tags: parsed.data.tags } : {}), ...(parsed.data.status ? { status: parsed.data.status } : {}) };
  if (Object.keys(projectData).length) await prisma.conversationFolder.update({ where: { id: folder.id }, data: projectData });
  if (Object.keys(projectData).length || parsed.data.name) await prisma.activityEvent.create({ data: { userId, folderId: folder.id, type: "PROJECT_UPDATED", payload: { fields: Object.keys(projectData).concat(parsed.data.name ? ["name"] : []) } } });

  if (typeof parsed.data.instructions === "string") {
    const clean = parsed.data.instructions.trim().slice(0, 500);
    await prisma.userMemory.deleteMany({
      where: { userId, category: "instructions", sourceConversationId: folder.id },
    });
    if (clean) {
      await prisma.userMemory.create({
        data: {
          userId,
          category: "instructions",
          content: clean,
          sourceConversationId: folder.id,
        },
      });
    }
  }

  if (parsed.data.assignConversationId) {
    await prisma.conversation.updateMany({
      where: { id: parsed.data.assignConversationId, userId },
      data: { folderId: folder.id },
    });
  }

  if (parsed.data.unassignConversationId) {
    await prisma.conversation.updateMany({
      where: { id: parsed.data.unassignConversationId, userId, folderId: folder.id },
      data: { folderId: null },
    });
  }

  return NextResponse.json({ updated: true });
}

export async function DELETE(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "projects");
  if (rateLimited) return rateLimited;

  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing project id" }, { status: 400 });

  await prisma.userMemory.deleteMany({
    where: { userId, category: "instructions", sourceConversationId: id },
  });
  const deleted = await prisma.conversationFolder.deleteMany({
    where: { id, userId },
  });
  if (deleted.count === 0) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }
  return NextResponse.json({ deleted: true });
}
