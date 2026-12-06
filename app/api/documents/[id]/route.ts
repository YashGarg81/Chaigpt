import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { prisma } from "@/lib/db";

const UpdateDocumentSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  content: z.string().max(200_000).optional(),
  expectedVersion: z.number().int().min(1),
  createRevision: z.boolean().optional().default(false),
  summary: z.string().trim().max(200).optional(),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "documents");
  if (rateLimited) return rateLimited;

  const { id } = await context.params;
  const document = await prisma.document.findFirst({
    where: { id, userId },
    include: {
      revisions: {
        orderBy: { version: "desc" },
        take: 50,
      },
    },
  });

  if (!document) return NextResponse.json({ error: "Document not found" }, { status: 404 });
  return NextResponse.json({ document });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "documents");
  if (rateLimited) return rateLimited;

  const { id } = await context.params;
  const parsed = UpdateDocumentSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid document update payload" }, { status: 400 });
  }

  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.document.findFirst({ where: { id, userId } });
    if (!existing) return { status: 404 as const };
    if (existing.version !== parsed.data.expectedVersion) {
      return { status: 409 as const, currentVersion: existing.version };
    }

    const nextTitle = parsed.data.title ?? existing.title;
    const nextContent = parsed.data.content ?? existing.content;
    const nextVersion = existing.version + 1;

    const updated = await tx.document.update({
      where: { id: existing.id },
      data: {
        title: nextTitle,
        content: nextContent,
        version: nextVersion,
      },
    });

    if (parsed.data.createRevision) {
      await tx.documentRevision.create({
        data: {
          documentId: existing.id,
          userId,
          version: nextVersion,
          title: nextTitle,
          content: nextContent,
          summary: parsed.data.summary ?? `Revision v${nextVersion}`,
        },
      });
    }

    return { status: 200 as const, document: updated };
  });

  if (result.status === 404) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 });
  }
  if (result.status === 409) {
    return NextResponse.json(
      { error: "Document was modified elsewhere. Reload before saving.", currentVersion: result.currentVersion },
      { status: 409 }
    );
  }
  return NextResponse.json({ document: result.document });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "documents");
  if (rateLimited) return rateLimited;

  const { id } = await context.params;
  const deleted = await prisma.document.deleteMany({ where: { id, userId } });
  if (deleted.count === 0) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 });
  }
  return NextResponse.json({ deleted: true });
}
