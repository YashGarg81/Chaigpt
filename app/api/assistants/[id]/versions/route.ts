import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { prisma } from "@/lib/db";

const VersionActionSchema = z.object({
  action: z.enum(["publish", "restore"]),
  versionId: z.string().min(1).optional(),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "assistants");
  if (rateLimited) return rateLimited;

  const { id } = await context.params;
  const assistant = await prisma.assistant.findFirst({ where: { id, userId }, select: { id: true } });
  if (!assistant) return NextResponse.json({ error: "Assistant not found" }, { status: 404 });

  const versions = await prisma.assistantVersion.findMany({
    where: { assistantId: id, userId },
    orderBy: { version: "desc" },
    take: 50,
  });

  return NextResponse.json({ versions });
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "assistants");
  if (rateLimited) return rateLimited;

  const { id } = await context.params;
  const parsed = VersionActionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid version action payload" }, { status: 400 });
  }

  if (parsed.data.action === "publish") {
    const result = await prisma.$transaction(async (tx) => {
      const assistant = await tx.assistant.findFirst({ where: { id, userId } });
      if (!assistant) return null;

      const latest = await tx.assistantVersion.findFirst({
        where: { assistantId: assistant.id },
        orderBy: { version: "desc" },
        select: { version: true },
      });
      const nextVersion = (latest?.version ?? 0) + 1;

      const published = await tx.assistantVersion.create({
        data: {
          assistantId: assistant.id,
          userId,
          version: nextVersion,
          name: assistant.name,
          description: assistant.description,
          instructions: assistant.instructions,
          modelId: assistant.modelId,
          responseStyle: assistant.responseStyle,
          startersJson: assistant.startersJson,
          allowedTools: assistant.allowedTools,
        },
      });

      const updatedAssistant = await tx.assistant.update({
        where: { id: assistant.id },
        data: {
          version: nextVersion,
          publishedVersionId: published.id,
        },
      });

      return { assistant: updatedAssistant, version: published };
    });

    if (!result) return NextResponse.json({ error: "Assistant not found" }, { status: 404 });
    return NextResponse.json(result, { status: 201 });
  }

  if (!parsed.data.versionId) {
    return NextResponse.json({ error: "versionId is required for restore" }, { status: 400 });
  }

  const target = await prisma.assistantVersion.findFirst({
    where: { id: parsed.data.versionId, assistantId: id, userId },
  });
  if (!target) return NextResponse.json({ error: "Version not found" }, { status: 404 });

  const updated = await prisma.assistant.update({
    where: { id },
    data: {
      name: target.name,
      description: target.description,
      instructions: target.instructions,
      modelId: target.modelId,
      responseStyle: target.responseStyle,
      startersJson: target.startersJson,
      allowedTools: target.allowedTools,
    },
  });

  return NextResponse.json({ assistant: updated });
}
