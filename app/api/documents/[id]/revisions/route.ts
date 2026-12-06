import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { prisma } from "@/lib/db";

const RestoreRevisionSchema = z.object({
  revisionId: z.string().min(1),
  expectedVersion: z.number().int().min(1),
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
  const doc = await prisma.document.findFirst({ where: { id, userId }, select: { id: true } });
  if (!doc) return NextResponse.json({ error: "Document not found" }, { status: 404 });

  const revisions = await prisma.documentRevision.findMany({
    where: { documentId: id, userId },
    orderBy: { version: "desc" },
    take: 100,
  });

  return NextResponse.json({ revisions });
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "documents");
  if (rateLimited) return rateLimited;

  const { id } = await context.params;
  const parsed = RestoreRevisionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid restore payload" }, { status: 400 });
  }

  const result = await prisma.$transaction(async (tx) => {
    const doc = await tx.document.findFirst({ where: { id, userId } });
    if (!doc) return { status: 404 as const };
    if (doc.version !== parsed.data.expectedVersion) {
      return { status: 409 as const, currentVersion: doc.version };
    }

    const targetRev = await tx.documentRevision.findFirst({
      where: { id: parsed.data.revisionId, documentId: doc.id, userId },
    });
    if (!targetRev) return { status: 404 as const };

    const nextVersion = doc.version + 1;
    const updated = await tx.document.update({
      where: { id: doc.id },
      data: {
        title: targetRev.title,
        content: targetRev.content,
        version: nextVersion,
      },
    });

    const restoredRevision = await tx.documentRevision.create({
      data: {
        documentId: doc.id,
        userId,
        version: nextVersion,
        title: targetRev.title,
        content: targetRev.content,
        summary: `Restored from v${targetRev.version}`,
      },
    });

    return { status: 200 as const, document: updated, revision: restoredRevision };
  });

  if (result.status === 404) {
    return NextResponse.json({ error: "Document or revision not found" }, { status: 404 });
  }
  if (result.status === 409) {
    return NextResponse.json(
      { error: "Document was modified elsewhere. Reload before restoring.", currentVersion: result.currentVersion },
      { status: 409 }
    );
  }
  return NextResponse.json({ document: result.document, revision: result.revision });
}
