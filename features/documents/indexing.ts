import { prisma } from "@/lib/db";
import { embedTexts, getEmbeddingModel, vectorLiteral } from "./embeddings";
import { Prisma } from "@/lib/generated/prisma/client";

export async function indexDocumentChunks(documentId: string, chunks: Array<{ id: string; text: string }>, signal?: AbortSignal) {
  const vectors = await embedTexts(chunks.map((chunk) => chunk.text), signal);
  if (!vectors) return { indexed: 0, mode: "keyword" as const };
  for (let index = 0; index < chunks.length; index++) {
    const chunk = chunks[index];
    await prisma.$executeRaw(Prisma.sql`UPDATE "DocumentChunk" SET "embedding" = ${vectorLiteral(vectors[index])}::vector, "embeddingModel" = ${getEmbeddingModel()} WHERE "id" = ${chunk.id} AND "documentId" = ${documentId}`);
  }
  return { indexed: chunks.length, mode: "vector" as const };
}
