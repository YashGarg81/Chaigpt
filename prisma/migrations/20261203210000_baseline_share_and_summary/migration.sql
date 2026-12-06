CREATE TABLE IF NOT EXISTS "ConversationShare" (
  "id" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL DEFAULT 'main',
  "tokenHash" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "snapshotJson" JSONB NOT NULL,
  "includeTimestamps" BOOLEAN NOT NULL DEFAULT true,
  "includeAttachments" BOOLEAN NOT NULL DEFAULT true,
  "showTitle" BOOLEAN NOT NULL DEFAULT true,
  "passwordHash" TEXT,
  "expiresAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ConversationShare_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ConversationShare_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ConversationShare_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ConversationShare_tokenHash_key" ON "ConversationShare"("tokenHash");
CREATE INDEX IF NOT EXISTS "ConversationShare_userId_conversationId_idx" ON "ConversationShare"("userId", "conversationId");
CREATE INDEX IF NOT EXISTS "ConversationShare_expiresAt_idx" ON "ConversationShare"("expiresAt");

CREATE TABLE IF NOT EXISTS "ConversationSummary" (
  "id" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL DEFAULT 'main',
  "userId" TEXT NOT NULL,
  "summaryJson" JSONB NOT NULL,
  "summaryText" TEXT NOT NULL,
  "coveredUntilMessageId" TEXT,
  "coveredMessageCount" INTEGER NOT NULL DEFAULT 0,
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ConversationSummary_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ConversationSummary_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ConversationSummary_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ConversationSummary_conversationId_branchId_key" ON "ConversationSummary"("conversationId", "branchId");
CREATE INDEX IF NOT EXISTS "ConversationSummary_userId_conversationId_idx" ON "ConversationSummary"("userId", "conversationId");
