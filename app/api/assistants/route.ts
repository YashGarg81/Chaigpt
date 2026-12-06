import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { prisma } from "@/lib/db";
import { CreateAssistantSchema } from "@/features/workstream8/assistant-validation";

export async function GET(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "assistants");
  if (rateLimited) return rateLimited;

  const { searchParams } = new URL(req.url);
  const includeArchived = searchParams.get("archived") === "true";

  const assistants = await prisma.assistant.findMany({
    where: {
      userId,
      ...(includeArchived ? {} : { archivedAt: null }),
    },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });

  return NextResponse.json({ assistants });
}

export async function POST(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "assistants");
  if (rateLimited) return rateLimited;

  const parsed = CreateAssistantSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid assistant payload" }, { status: 400 });
  }

  const assistant = await prisma.assistant.create({
    data: {
      userId,
      name: parsed.data.name,
      description: parsed.data.description,
      instructions: parsed.data.instructions,
      modelId: parsed.data.modelId ?? null,
      responseStyle: parsed.data.responseStyle,
      startersJson: JSON.stringify(parsed.data.starters),
      allowedTools: parsed.data.allowedTools,
      version: 1,
    },
  });

  return NextResponse.json({ assistant }, { status: 201 });
}
