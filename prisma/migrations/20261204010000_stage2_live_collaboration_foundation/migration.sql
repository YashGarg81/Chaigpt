-- Stage 2 additive live-collaboration foundation; no data loss
CREATE TYPE "ConversationRole" AS ENUM ('OWNER', 'EDITOR', 'VIEWER');
CREATE TYPE "ConversationInvitationRole" AS ENUM ('EDITOR', 'VIEWER');

CREATE TABLE "ConversationMember" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "ConversationRole" NOT NULL DEFAULT 'EDITOR',
    "invitedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "ConversationMember_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ConversationMember_conversationId_userId_key" ON "ConversationMember"("conversationId", "userId");
CREATE INDEX "ConversationMember_userId_removedAt_idx" ON "ConversationMember"("userId", "removedAt");
CREATE INDEX "ConversationMember_conversationId_role_idx" ON "ConversationMember"("conversationId", "role");
CREATE INDEX "ConversationMember_conversationId_removedAt_idx" ON "ConversationMember"("conversationId", "removedAt");

ALTER TABLE "ConversationMember" ADD CONSTRAINT "ConversationMember_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConversationMember" ADD CONSTRAINT "ConversationMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConversationMember" ADD CONSTRAINT "ConversationMember_invitedByUserId_fkey" FOREIGN KEY ("invitedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "ConversationInvitation" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "inviterUserId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "role" "ConversationInvitationRole" NOT NULL DEFAULT 'EDITOR',
    "invitedEmail" TEXT,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "acceptedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConversationInvitation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ConversationInvitation_tokenHash_key" ON "ConversationInvitation"("tokenHash");
CREATE INDEX "ConversationInvitation_conversationId_revokedAt_expiresAt_idx" ON "ConversationInvitation"("conversationId", "revokedAt", "expiresAt");
CREATE INDEX "ConversationInvitation_inviterUserId_createdAt_idx" ON "ConversationInvitation"("inviterUserId", "createdAt");

ALTER TABLE "ConversationInvitation" ADD CONSTRAINT "ConversationInvitation_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConversationInvitation" ADD CONSTRAINT "ConversationInvitation_inviterUserId_fkey" FOREIGN KEY ("inviterUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConversationInvitation" ADD CONSTRAINT "ConversationInvitation_acceptedByUserId_fkey" FOREIGN KEY ("acceptedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Message" ADD COLUMN "senderUserId" TEXT;
CREATE INDEX "Message_conversationId_senderUserId_idx" ON "Message"("conversationId", "senderUserId");
ALTER TABLE "Message" ADD CONSTRAINT "Message_senderUserId_fkey" FOREIGN KEY ("senderUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Idempotent backfill; no rewriting of existing sharing/Stage1 rows.
INSERT INTO "ConversationMember" ("id", "conversationId", "userId", "role", "createdAt")
SELECT 'cm_' || md5(c."id" || ':' || c."userId"), c."id", c."userId", 'OWNER', c."createdAt"
FROM "Conversation" c
ON CONFLICT ("conversationId", "userId") DO NOTHING;

UPDATE "Message" m
SET "senderUserId" = c."userId"
FROM "Conversation" c
WHERE m."conversationId" = c."id"
  AND m."role" = 'USER'
  AND m."senderUserId" IS NULL;
