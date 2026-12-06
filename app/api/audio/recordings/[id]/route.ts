import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { storage } from "@/lib/storage";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_req: Request, context: RouteContext) {
  await auth.protect();
  const user = await requireUser();
  const { id } = await context.params;

  const recording = await prisma.audioRecording.findFirst({
    where: { id, userId: user.id },
    select: {
      id: true,
      originalFilename: true,
      mimeType: true,
      sizeBytes: true,
      durationSeconds: true,
      detectedLanguage: true,
      processingStatus: true,
      createdAt: true,
      updatedAt: true,
      transcripts: {
        orderBy: { createdAt: "desc" },
        include: { segments: { orderBy: { sequence: "asc" } } },
      },
      translations: { orderBy: { createdAt: "desc" } },
      analyses: { orderBy: { createdAt: "desc" } },
      jobs: { orderBy: { createdAt: "desc" }, take: 5 },
    },
  });

  if (!recording) {
    return Response.json({ error: "Recording not found" }, { status: 404 });
  }

  return Response.json(recording);
}

export async function DELETE(_req: Request, context: RouteContext) {
  await auth.protect();
  const user = await requireUser();
  const { id } = await context.params;

  const existing = await prisma.audioRecording.findFirst({
    where: { id, userId: user.id },
    select: { id: true, storageKey: true },
  });

  if (!existing) {
    return Response.json({ error: "Recording not found" }, { status: 404 });
  }

  // M8: delete DB (cascade) first, then best-effort storage, no orphaned file
  // left by DB failure and no dangling DB row if storage delete fails.
  await prisma.audioRecording.delete({ where: { id: existing.id } });
  await storage.deleteObject(existing.storageKey).catch(() => {});
  return Response.json({ id: existing.id, deleted: true });
}
