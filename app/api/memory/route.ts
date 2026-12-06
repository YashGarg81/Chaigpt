import { prisma } from "@/lib/db";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { NextResponse } from "next/server";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { z } from "zod";
import {
  deleteUserMemoryDb,
  listUserMemoriesDb,
  retrieveRelevantMemoriesDb,
  upsertUserMemoryDb,
} from "@/features/intelligence/memory/memory-manager";

const CreateMemorySchema = z.object({
  category: z.enum([
    "preferences",
    "projects",
    "workflows",
    "technical_decisions",
    "learning_goals",
    "instructions",
  ]),
  content: z.string().min(1).max(500),
  sourceConversationId: z.string().optional().nullable(),
});

export async function GET(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "memory");
  if (rateLimited) return rateLimited;

  const { searchParams } = new URL(req.url);
  const query = searchParams.get("q")?.trim();
  const memories = query
    ? await retrieveRelevantMemoriesDb(userId, query, 10)
    : await listUserMemoriesDb(userId, 50);

  return NextResponse.json({ memories });
}

export async function POST(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "memory");
  if (rateLimited) return rateLimited;

  const parsed = CreateMemorySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid memory payload" }, { status: 400 });
  }

  const result = await upsertUserMemoryDb({
    userId,
    category: parsed.data.category,
    content: parsed.data.content,
    sourceConversationId: parsed.data.sourceConversationId ?? null,
  });

  if (!result.accepted) {
    return NextResponse.json({ error: result.reason ?? "Rejected" }, { status: 400 });
  }

  return NextResponse.json({ memory: result.memory }, { status: 201 });
}

export async function DELETE(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "memory");
  if (rateLimited) return rateLimited;

  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing memory id" }, { status: 400 });

  const deleted = await deleteUserMemoryDb(userId, id);
  if (!deleted) return NextResponse.json({ error: "Not found" }, { status: 404 });

  return NextResponse.json({ deleted: true });
}

const UpdateMemorySchema = z.object({
  id: z.string().min(1),
  content: z.string().min(1).max(500),
});

export async function PATCH(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "memory");
  if (rateLimited) return rateLimited;

  const parsed = UpdateMemorySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid memory update payload" }, { status: 400 });
  }

  const updated = await prisma.userMemory.updateMany({
    where: { id: parsed.data.id, userId },
    data: { content: parsed.data.content.trim().slice(0, 500) },
  });
  if (updated.count === 0) {
    return NextResponse.json({ error: "Memory not found" }, { status: 404 });
  }
  return NextResponse.json({ updated: true });
}
