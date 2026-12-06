-- Stage 1 durable independent-continuation idempotency (additive; no data loss)
CREATE TABLE "ConversationContinuation" (
    "id" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "shareId" TEXT NOT NULL,
    "recipientUserId" TEXT NOT NULL,
    "clientRequestKey" TEXT NOT NULL DEFAULT 'default',
    "conversationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConversationContinuation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ConversationContinuation_scopeKey_key" ON "ConversationContinuation"("scopeKey");
CREATE UNIQUE INDEX "ConversationContinuation_conversationId_key" ON "ConversationContinuation"("conversationId");
CREATE UNIQUE INDEX "ConversationContinuation_shareId_recipientUserId_clientRequestKey_key" ON "ConversationContinuation"("shareId", "recipientUserId", "clientRequestKey");
CREATE INDEX "ConversationContinuation_recipientUserId_createdAt_idx" ON "ConversationContinuation"("recipientUserId", "createdAt");
CREATE INDEX "ConversationContinuation_shareId_createdAt_idx" ON "ConversationContinuation"("shareId", "createdAt");

ALTER TABLE "ConversationContinuation" ADD CONSTRAINT "ConversationContinuation_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "ConversationShare"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConversationContinuation" ADD CONSTRAINT "ConversationContinuation_recipientUserId_fkey" FOREIGN KEY ("recipientUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConversationContinuation" ADD CONSTRAINT "ConversationContinuation_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
