-- Additive Stage 3 ledger. NOT APPLIED by this change.
CREATE TYPE "ConversationGenerationState" AS ENUM ('CREATED','STARTED','CANCELLING','CANCELLED','COMPLETED','FAILED');
CREATE TYPE "ConversationEventType" AS ENUM ('MESSAGE_CREATED','GENERATION_STARTED','GENERATION_PROGRESS','GENERATION_COMPLETED','GENERATION_FAILED','GENERATION_CANCELLED');

ALTER TABLE "Conversation" ADD COLUMN "eventSequence" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Message" ADD COLUMN "generationId" TEXT;

CREATE TABLE "ConversationGeneration" (
  "id" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "initiatedByUserId" TEXT NOT NULL,
  "state" "ConversationGenerationState" NOT NULL DEFAULT 'CREATED',
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "retainUntil" TIMESTAMP(3),
  "errorCode" TEXT,
  CONSTRAINT "ConversationGeneration_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ConversationEvent" (
  "id" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "generationId" TEXT,
  "type" "ConversationEventType" NOT NULL,
  "sequence" INTEGER NOT NULL,
  "payload" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "retainUntil" TIMESTAMP(3),
  CONSTRAINT "ConversationEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ConversationGeneration_conversationId_initiatedByUserId_idempotencyKey_key" ON "ConversationGeneration"("conversationId","initiatedByUserId","idempotencyKey");
CREATE INDEX "ConversationGeneration_conversationId_state_createdAt_idx" ON "ConversationGeneration"("conversationId","state","createdAt");
CREATE INDEX "ConversationGeneration_initiatedByUserId_createdAt_idx" ON "ConversationGeneration"("initiatedByUserId","createdAt");
CREATE INDEX "ConversationGeneration_retainUntil_idx" ON "ConversationGeneration"("retainUntil");
CREATE UNIQUE INDEX "ConversationEvent_conversationId_sequence_key" ON "ConversationEvent"("conversationId","sequence");
CREATE INDEX "ConversationEvent_conversationId_type_sequence_idx" ON "ConversationEvent"("conversationId","type","sequence");
CREATE INDEX "ConversationEvent_generationId_sequence_idx" ON "ConversationEvent"("generationId","sequence");
CREATE INDEX "ConversationEvent_retainUntil_idx" ON "ConversationEvent"("retainUntil");
CREATE UNIQUE INDEX "Message_generationId_key" ON "Message"("generationId");

ALTER TABLE "Message" ADD CONSTRAINT "Message_generationId_fkey" FOREIGN KEY ("generationId") REFERENCES "ConversationGeneration"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ConversationGeneration" ADD CONSTRAINT "ConversationGeneration_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConversationGeneration" ADD CONSTRAINT "ConversationGeneration_initiatedByUserId_fkey" FOREIGN KEY ("initiatedByUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConversationEvent" ADD CONSTRAINT "ConversationEvent_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConversationEvent" ADD CONSTRAINT "ConversationEvent_generationId_fkey" FOREIGN KEY ("generationId") REFERENCES "ConversationGeneration"("id") ON DELETE CASCADE ON UPDATE CASCADE;
