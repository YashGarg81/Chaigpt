import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { prisma } from "@/lib/db";
import { chunkDocumentText } from "@/features/documents/chunking";
import { indexDocumentChunks } from "@/features/documents/indexing";

const CreateDocumentSchema = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().max(200_000).optional().default(""),
  folderId: z.string().optional(),
});

export async function GET(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "documents");
  if (rateLimited) return rateLimited;

  const { searchParams } = new URL(req.url);
  const query = searchParams.get("q")?.trim() ?? "";

  const documents = await prisma.document.findMany({
    where: {
      userId,
      ...(query
        ? {
            OR: [
              { title: { contains: query, mode: "insensitive" } },
              { content: { contains: query, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });

  return NextResponse.json({ documents });
}

export async function POST(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "documents");
  if (rateLimited) return rateLimited;

  const parsed = CreateDocumentSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid document payload" }, { status: 400 });
  }

  const document = await prisma.$transaction(async (tx) => {
    const created = await tx.document.create({
      data: {
        userId,
        title: parsed.data.title,
        content: parsed.data.content,
        version: 1,
        folderId: parsed.data.folderId,
      },
    });
    const chunks = chunkDocumentText(created.content);
    if (chunks.length) await tx.documentChunk.createMany({ data: chunks.map((chunk) => ({ documentId: created.id, userId, folderId: created.folderId, sequence: chunk.sequence, text: chunk.text, startOffset: chunk.startOffset, endOffset: chunk.endOffset })) });
    await tx.documentRevision.create({
      data: {
        documentId: created.id,
        userId,
        version: 1,
        title: created.title,
        content: created.content,
        summary: "Initial version",
      },
    });
    return created;
  });

  const createdChunks = await prisma.documentChunk.findMany({ where: { documentId: document.id, userId }, select: { id: true, text: true }, orderBy: { sequence: "asc" } });
  await indexDocumentChunks(document.id, createdChunks);

  return NextResponse.json({ document }, { status: 201 });
}
