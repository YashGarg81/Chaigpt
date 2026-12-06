ALTER TABLE "Document" ADD COLUMN "contentHash" TEXT, ADD COLUMN "folderId" TEXT, ADD COLUMN "status" TEXT NOT NULL DEFAULT 'ready', ADD COLUMN "storageKey" TEXT;
CREATE TABLE "DocumentChunk" ("id" TEXT NOT NULL, "documentId" TEXT NOT NULL, "userId" TEXT NOT NULL, "folderId" TEXT, "sequence" INTEGER NOT NULL, "text" TEXT NOT NULL, "page" INTEGER, "headingPath" TEXT, "startOffset" INTEGER, "endOffset" INTEGER, "embeddingModel" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "DocumentChunk_pkey" PRIMARY KEY ("id"));
CREATE INDEX "DocumentChunk_userId_folderId_createdAt_idx" ON "DocumentChunk"("userId", "folderId", "createdAt");
CREATE UNIQUE INDEX "DocumentChunk_documentId_sequence_key" ON "DocumentChunk"("documentId", "sequence");
ALTER TABLE "Document" ADD CONSTRAINT "Document_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "ConversationFolder"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DocumentChunk" ADD CONSTRAINT "DocumentChunk_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DocumentChunk" ADD CONSTRAINT "DocumentChunk_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
