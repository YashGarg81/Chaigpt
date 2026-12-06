import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { storage } from "@/lib/storage";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_req: Request, context: RouteContext) {
  await auth.protect();
  const user = await requireUser();
  const { id } = await context.params;

  const generation = await prisma.imageGeneration.findFirst({
    where: { id, userId: user.id, deletedAt: null },
    include: {
      outputs: {
        where: { ownerId: user.id, deletedAt: null },
        orderBy: { position: "asc" },
      },
    },
  });
  if (!generation) {
    return Response.json({ error: "Generation not found" }, { status: 404 });
  }
  return Response.json(
    { generation },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}

export async function DELETE(_req: Request, context: RouteContext) {
  await auth.protect();
  const user = await requireUser();
  const { id } = await context.params;

  const generation = await prisma.imageGeneration.findFirst({
    where: { id, userId: user.id, deletedAt: null },
    include: { outputs: { where: { ownerId: user.id, deletedAt: null } } },
  });
  if (!generation) {
    return Response.json({ error: "Generation not found" }, { status: 404 });
  }

  await prisma.$transaction([
    prisma.imageGeneration.update({
      where: { id: generation.id },
      data: { status: "DELETED", deletedAt: new Date() },
    }),
    prisma.imageGenerationOutput.updateMany({
      where: { generationId: generation.id, ownerId: user.id, deletedAt: null },
      data: { status: "DELETED", deletedAt: new Date() },
    }),
  ]);

  await Promise.all(
    generation.outputs.map((output) => storage.deleteObject(output.storageKey).catch(() => {}))
  );
  if (generation.sourceStorageKey && !generation.sourceAttachmentId) {
    await storage.deleteObject(generation.sourceStorageKey).catch(() => {});
  }

  return Response.json({ id: generation.id, deleted: true });
}
