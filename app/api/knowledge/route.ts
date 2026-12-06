import { getAuthenticatedUserId } from "@/lib/api-auth";
import { NextResponse } from "next/server";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  addKnowledgeEdgeDb,
  queryKnowledgeGraphDb,
} from "@/features/knowledge/graph/knowledge-graph";

const CreateEdgeSchema = z.object({
  sourceEntity: z.string().min(1).max(120),
  relation: z.string().min(1).max(80),
  targetEntity: z.string().min(1).max(120),
  sourceConversationId: z.string().optional().nullable(),
});

export async function GET(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "knowledge");
  if (rateLimited) return rateLimited;

  const { searchParams } = new URL(req.url);
  const entity = searchParams.get("q") ?? "";
  const edges = await queryKnowledgeGraphDb(userId, entity);
  return NextResponse.json({ edges });
}

export async function POST(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "knowledge");
  if (rateLimited) return rateLimited;

  const parsed = CreateEdgeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid knowledge edge payload" }, { status: 400 });
  }

  const edge = await addKnowledgeEdgeDb({
    userId,
    sourceEntity: parsed.data.sourceEntity,
    relation: parsed.data.relation,
    targetEntity: parsed.data.targetEntity,
    sourceConversationId: parsed.data.sourceConversationId ?? null,
  });

  if (!edge) {
    return NextResponse.json({ error: "Empty knowledge edge fields" }, { status: 400 });
  }

  return NextResponse.json({ edge }, { status: 201 });
}

const UpdateEdgeSchema = z.object({
  id: z.string().min(1),
  relation: z.string().min(1).max(80),
});

export async function PATCH(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "knowledge");
  if (rateLimited) return rateLimited;

  const parsed = UpdateEdgeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid knowledge update payload" }, { status: 400 });
  }

  const updated = await prisma.knowledgeEdge.updateMany({
    where: { id: parsed.data.id, userId },
    data: { relation: parsed.data.relation.trim() },
  });
  if (updated.count === 0) {
    return NextResponse.json({ error: "Knowledge edge not found" }, { status: 404 });
  }
  return NextResponse.json({ updated: true });
}

export async function DELETE(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "knowledge");
  if (rateLimited) return rateLimited;

  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing edge id" }, { status: 400 });

  const deleted = await prisma.knowledgeEdge.deleteMany({
    where: { id, userId },
  });
  if (deleted.count === 0) {
    return NextResponse.json({ error: "Knowledge edge not found" }, { status: 404 });
  }
  return NextResponse.json({ deleted: true });
}
