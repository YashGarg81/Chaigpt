# Stage 2 Migration Proposal (NOT APPLIED — separate approval required)

Additive; no Stage 3. Roles **OWNER/EDITOR/VIEWER**. `ConversationMember`, `ConversationInvitation`, `Message.senderUserId`. No `db push`, no reset, no existing migration edits. **STOP.**

## Prisma
```prisma
enum ConversationRole { OWNER EDITOR VIEWER }
enum ConversationInvitationRole { EDITOR VIEWER }

model ConversationMember {
  id String @id @default(cuid())
  conversationId String
  userId String
  role ConversationRole @default(EDITOR)
  invitedByUserId String?
  createdAt DateTime @default(now())
  removedAt DateTime?
  conversation Conversation @relation(fields:[conversationId],references:[id],onDelete:Cascade)
  user User @relation(fields:[userId],references:[id],onDelete:Cascade)
  invitedBy User? @relation("ConversationMemberInviter",fields:[invitedByUserId],references:[id],onDelete:SetNull)
  @@unique([conversationId,userId])
  @@index([userId,removedAt])
  @@index([conversationId,role])
  @@index([conversationId,removedAt])
}

model ConversationInvitation {
  id String @id @default(cuid())
  conversationId String
  inviterUserId String
  tokenHash String @unique // SHA-256; raw once; no secret stored/returned later
  role ConversationInvitationRole @default(EDITOR)
  invitedEmail String? // optional matching hint, never private output
  expiresAt DateTime?
  revokedAt DateTime?
  acceptedAt DateTime?
  acceptedByUserId String?
  createdAt DateTime @default(now())
  conversation Conversation @relation(fields:[conversationId],references:[id],onDelete:Cascade)
  inviter User @relation("ConversationInvitationInviter",fields:[inviterUserId],references:[id],onDelete:Cascade)
  acceptedBy User? @relation("ConversationInvitationAcceptedBy",fields:[acceptedByUserId],references:[id],onDelete:SetNull)
  @@index([conversationId,revokedAt,expiresAt])
  @@index([inviterUserId,createdAt])
}

model Conversation { /* ... */ members ConversationMember[] invitations ConversationInvitation[] }
model User { /* ... */ conversationMembers ConversationMember[] conversationInvitationsReceived... } // names implementation detail

model Message {
  /* ... */
  senderUserId String?
  sender User? @relation(fields:[senderUserId],references:[id],onDelete:SetNull)
  @@index([conversationId,senderUserId])
}
```
`Conversation.userId` remains **canonical owner**; OWNER member backfilled/mirrored. `ConversationShare`/`ConversationContinuation` unchanged Stage 1. 

## SQL
```sql
CREATE TYPE "ConversationRole" AS ENUM ('OWNER','EDITOR','VIEWER');
CREATE TYPE "ConversationInvitationRole" AS ENUM ('EDITOR','VIEWER');

CREATE TABLE "ConversationMember" (
 id TEXT NOT NULL, "conversationId" TEXT NOT NULL, "userId" TEXT NOT NULL,
 role "ConversationRole" NOT NULL DEFAULT 'EDITOR', "invitedByUserId" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "removedAt" TIMESTAMP(3),
 CONSTRAINT "ConversationMember_pkey" PRIMARY KEY(id)
);
CREATE UNIQUE INDEX "ConversationMember_conversationId_userId_key" ON "ConversationMember"("conversationId","userId");
CREATE INDEX "ConversationMember_userId_removedAt_idx" ON "ConversationMember"("userId","removedAt");
CREATE INDEX "ConversationMember_conversationId_role_idx" ON "ConversationMember"("conversationId",role);
CREATE INDEX "ConversationMember_conversationId_removedAt_idx" ON "ConversationMember"("conversationId","removedAt");
ALTER TABLE "ConversationMember" ADD CONSTRAINT ... FOREIGN KEY ("conversationId") REFERENCES "Conversation"(id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConversationMember" ADD CONSTRAINT ... FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConversationMember" ADD CONSTRAINT ... FOREIGN KEY ("invitedByUserId") REFERENCES "User"(id) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "ConversationInvitation" (
 id TEXT NOT NULL, "conversationId" TEXT NOT NULL, "inviterUserId" TEXT NOT NULL,
 "tokenHash" TEXT NOT NULL, role "ConversationInvitationRole" NOT NULL DEFAULT 'EDITOR',
 "invitedEmail" TEXT, "expiresAt" TIMESTAMP(3), "revokedAt" TIMESTAMP(3),
 "acceptedAt" TIMESTAMP(3), "acceptedByUserId" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "ConversationInvitation_pkey" PRIMARY KEY(id)
);
CREATE UNIQUE INDEX "ConversationInvitation_tokenHash_key" ON "ConversationInvitation"("tokenHash");
CREATE INDEX ... ;
ALTER TABLE ... FKs CASCADE/SET NULL;

ALTER TABLE "Message" ADD COLUMN "senderUserId" TEXT;
CREATE INDEX "Message_conversationId_senderUserId_idx" ON "Message"("conversationId","senderUserId");
ALTER TABLE "Message" ADD CONSTRAINT ... FOREIGN KEY ("senderUserId") REFERENCES "User"(id) ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill existing conversations/messages (idempotent):
INSERT INTO "ConversationMember" (id,"conversationId","userId",role,"createdAt")
SELECT 'cm_'||md5(c.id||':'||c."userId"), c.id,c."userId",'OWNER',c."createdAt" FROM "Conversation" c
ON CONFLICT ("conversationId","userId") DO NOTHING;
UPDATE "Message" m SET "senderUserId"=c."userId" FROM "Conversation" c
WHERE m."conversationId"=c.id AND m.role='USER' AND m."senderUserId" IS NULL;
-- assistant/system/tool senderUserId stays NULL; no fabricated attribution.
```
Use `CREATE INDEX CONCURRENTLY` in production (not inside tx); omitted names shortened here but exact migration file would name fully. **No constraint `acceptedBy != inviter` required; app checks.** Invitations single-use via atomic update `acceptedAt WHERE acceptedAt IS NULL AND revokedAt IS NULL AND expiresAt>now`, membership upsert + acceptance in one transaction. Duplicate acceptance safe. Revoked can't reuse. Removed member `removedAt`; authorization `removedAt IS NULL`. 

## Backfill / rollback / tests
Backfill OWNER + sender. Existing owner-only unaffected; `user` sender. No destructive. Rollback drop tables/enums/column + index after app rollback; cannot recover dropped records; down safe only. Tests owner/editor/viewer, invite expired/revoked/duplicate, cross-user, removal, leave, attribution, owner backfill, WS10. **Not applied.** 
