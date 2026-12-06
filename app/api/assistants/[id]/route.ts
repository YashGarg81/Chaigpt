import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { prisma } from "@/lib/db";
import { UpdateAssistantSchema } from "@/features/workstream8/assistant-validation";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "assistants");
  if (rateLimited) return rateLimited;

  const { id } = await context.params;
  const assistant = await prisma.assistant.findFirst({
    where: { id, userId },
    include: {
      versions: {
        orderBy: { version: "desc" },
        take: 50,
      },
    },
  });
  if (!assistant) return NextResponse.json({ error: "Assistant not found" }, { status: 404 });
  return NextResponse.json({ assistant });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "assistants");
  if (rateLimited) return rateLimited;

  const { id } = await context.params;
  const parsed = UpdateAssistantSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid assistant update payload" }, { status: 400 });
  }

  const existing = await prisma.assistant.findFirst({ where: { id, userId } });
  if (!existing) return NextResponse.json({ error: "Assistant not found" }, { status: 404 });

  if (parsed.data.action === "duplicate") {
    const duplicated = await prisma.assistant.create({
      data: {
        userId,
        name: `${existing.name} (Copy)`.slice(0, 120),
        description: existing.description,
        instructions: existing.instructions,
        modelId: existing.modelId,
        responseStyle: existing.responseStyle,
        startersJson: existing.startersJson,
        allowedTools: existing.allowedTools,
        version: 1,
      },
    });
    return NextResponse.json({ assistant: duplicated }, { status: 201 });
  }

  const assistant = await prisma.assistant.update({
    where: { id: existing.id },
    data: {
      name: parsed.data.name ?? existing.name,
      description: parsed.data.description ?? existing.description,
      instructions: parsed.data.instructions ?? existing.instructions,
      modelId: parsed.data.modelId !== undefined ? parsed.data.modelId : existing.modelId,
      responseStyle: parsed.data.responseStyle ?? existing.responseStyle,
      startersJson: parsed.data.starters ? JSON.stringify(parsed.data.starters) : existing.startersJson,
      allowedTools: parsed.data.allowedTools ?? existing.allowedTools,
      archivedAt:
        parsed.data.action === "archive"
          ? new Date()
          : parsed.data.action === "restore"
            ? null
            : existing.archivedAt,
    },
  });

  return NextResponse.json({ assistant });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "assistants");
  if (rateLimited) return rateLimited;

  const { id } = await context.params;
  const deleted = await prisma.assistant.deleteMany({ where: { id, userId } });
  if (deleted.count === 0) return NextResponse.json({ error: "Assistant not found" }, { status: 404 });
  return NextResponse.json({ deleted: true });
}
