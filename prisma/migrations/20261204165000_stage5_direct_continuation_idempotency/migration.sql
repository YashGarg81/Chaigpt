-- Additive Stage 5 durable idempotency for direct conversation continuation.
ALTER TABLE "ConversationContinuation" ALTER COLUMN "shareId" DROP NOT NULL;
ALTER TABLE "ConversationContinuation" ADD COLUMN "sourceConversationId" TEXT;

CREATE UNIQUE INDEX "ConversationContinuation_sourceConversationId_recipientUserId_clientRequestKey_key"
  ON "ConversationContinuation"("sourceConversationId", "recipientUserId", "clientRequestKey");

CREATE INDEX "ConversationContinuation_sourceConversationId_createdAt_idx"
  ON "ConversationContinuation"("sourceConversationId", "createdAt");

ALTER TABLE "ConversationContinuation"
  ADD CONSTRAINT "ConversationContinuation_sourceConversationId_fkey"
  FOREIGN KEY ("sourceConversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
