# Migration Proposal (NOT APPLIED — separate explicit approval required)

Additive, backward-compatible. **Do not run `prisma migrate dev`, `prisma db push`, or execute SQL against Neon.** No migration approval implied by scope approval. Stop before any schema change. Baseline has 22 applied migrations incl. `20261203232600_workstream10_temporary_chats` (`Conversation.isTemporary`).

## Feature A (minimal; independent continuation)
Feature A can run with **no schema change** (Redis `SET NX` idempotency; no persistent fork links; attachments not copied) BUT spec prefers persistent relationship + shareable attachments + idempotency uniqueness. Recommended additive:
```prisma
model Conversation {
  // ... existing
  originType                 String   @default("original") // original | shared_fork | summary_continuation | collaborative_continuation
  parentConversationId       String?
  sourceShareId              String?
  sourceMessageId            String?
  continuationKey            String?  @unique // idempotency for fork/continuation
  // no change to userId (owner-scoped new conv)
  @@index([parentConversationId])
  @@index([sourceShareId])
}
model Attachment {
  // ... existing
  shareable                  Boolean  @default(false) // explicit; only then share-scoped + recipient-authorized copy
  @@index([conversationId, shareable])
}
```
SQL: `ALTER TABLE "Conversation" ADD COLUMN IF NOT EXISTS ...; CREATE UNIQUE INDEX ...; ALTER TABLE "Attachment" ADD COLUMN IF NOT EXISTS "shareable" BOOLEAN NOT NULL DEFAULT false;` (nullable for `*Id`, `@default` for `originType`).

## Feature B (REQUIRED) — collaboration
```prisma
enum ConversationMemberRole { OWNER COLLABORATOR VIEWER }
enum ConversationInvitationRole { COLLABORATOR VIEWER }

model ConversationMember {
  id             String                 @id @default(cuid())
  conversationId String
  userId         String
  role           ConversationMemberRole @default(COLLABORATOR)
  createdAt      DateTime               @default(now())
  addedByUserId  String?
  conversation   Conversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)
  user           User         @relation(fields: [userId], references: [id], onDelete: Cascade)
  @@unique([conversationId, userId])
  @@index([userId])
  @@index([conversationId, role])
}

model ConversationInvitation {
  id             String                   @id @default(cuid())
  conversationId String
  inviterUserId  String
  tokenHash      String                   @unique // SHA-256; raw token once
  role           ConversationInvitationRole @default(COLLABORATOR)
  invitedEmail   String?
  invitedUserId  String?
  expiresAt      DateTime?
  revokedAt      DateTime?
  acceptedAt     DateTime?
  acceptedByUserId String?
  createdAt      DateTime                 @default(now())
  conversation   Conversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)
  @@index([conversationId])
  @@index([expiresAt])
  @@index([invitedEmail])
}

model Message {
  // ... existing
  senderUserId   String?  // attribution for USER messages; null = system/assistant; NOT authority
  senderDisplayName String?
  clientMessageId String? // idempotency key per conversation
  @@unique([conversationId, clientMessageId]) // partial NULL ok in PG; app ensures null excluded
  @@index([conversationId, senderUserId])
}

model Conversation {
  // ... existing
  version        Int      @default(0) // revision bumped transactionally; stale-gen protection; sync cursor
  members        ConversationMember[]
  invitations    ConversationInvitation[]
}
```
Shared generation coordination: reuse Redis `chat:lock:{conversationId}` + Lua; **no new DB table required**. Idempotency via `Message.clientMessageId` unique + `Conversation.continuationKey`. Optional `SharedGeneration` table only if DB-level generation ledger required (not proposed minimal). SQL equivalents `CREATE TABLE`, `ALTER TABLE ... ADD COLUMN`, `CREATE UNIQUE INDEX`, `CREATE INDEX`. Enums `CREATE TYPE`. 

## Feature C (recommended) — trusted summary + relationship
```prisma
model ConversationSummary {
  // ... existing
  originType   String  @default("conversation") // conversation | app_generated_continuation
  trusted      Boolean @default(false) // app-generated; NOT user/system message; NOT untrusted
  sourceConversationId String?  // navigable; no cycle enforced
}
```
Prefer attaching a `ConversationSummary` on the new conversation + `Conversation.originType='summary_continuation'` + `Conversation.parentConversationId`; **do not** create fake USER/SYSTEM `Message`. Trusted framing in `formatSummaryContext`. Alternatively no schema change: append trusted summary to `Conversation.systemPrompt` + `ConversationSummary` row; still no fake message. `continuationKey` unique for idempotency.

## Backward compatibility
All additive nullable / `@default`; existing `Conversation`,`Message`,`ConversationShare`,`ConversationSummary`,`Attachment` rows unaffected; `originType='original'`, `version=0`, `shareable=false`, `trusted=false`, `role=COLLABORATOR`, `ConversationMember` backfill: insert `OWNER` member per existing `Conversation.userId` (data migration, idempotent `ON CONFLICT DO NOTHING`). `isTemporary` unaffected. `ConversationShare` unaffected. `metadata` not retroactively scrubbed (no copy policy applied going forward; existing data review separate).

## Data-migration implications
Backfill `ConversationMember` OWNER rows for existing conversations; optional backfill `Message.senderUserId` for `role=USER` (only if ownership known; else null); `Conversation.version=0`; `originType` default; no `Message.parts`/`metadata` rewriting; attachments `shareable=false`. Large tables: `CREATE INDEX CONCURRENTLY`. Neon Postgres; review `docs/NEON_MIGRATION_DRIFT_*`. Must re-check schema drift before applying; not applied here.

## Rollback
Drop added columns/indexes/constraints/types (`DROP COLUMN`, `DROP INDEX`, `DROP TYPE`, `DROP TABLE ConversationMember/ConversationInvitation`); revert backfill `DELETE FROM ConversationMember WHERE role='OWNER' AND addedByUserId IS NULL ...`; application code must not depend on new fields when rolled back; `ConversationShare` untouched. No destructive ops proposed.

## Indexes & constraints
`ConversationMember @@unique([conversationId,userId])`, `@@index([userId])`, `@@index([conversationId,role])`; `ConversationInvitation tokenHash @unique`, `@@index([conversationId])`, `@@index([expiresAt])`, `@@index([invitedEmail])`, `revokedAt`/`acceptedAt` checks at read; `Message @@unique([conversationId,clientMessageId])`, `@@index([conversationId,senderUserId])`, existing `[conversationId,branchId,createdAt]`; `Conversation @@index([parentConversationId])`, `@@index([sourceShareId])`, `continuationKey @unique`, `version`; `Attachment @@index([conversationId,shareable])`; `ConversationSummary` existing `@@unique([conversationId,branchId])` + `@@index([userId,conversationId])`, `sourceConversationId`,`trusted`,`originType`. FK cascade `onDelete: Cascade` for members/invitations on Conversation/User. Owner removal rules enforced in app.

## Tests (proposed; production paths)
Authn/membership per op; role matrix; IDOR; invitation expiry/revoke/replay; revoked member immediate; viewer/owner; **concurrent submission → one generation**; `clientMessageId` duplicate; `continuationKey` duplicate; stale `version` rejected; reconnection; private-memory isolation; fork correctness; attachment `shareable` + authorized; no secret/metadata copy; summary trusted; backfill correctness; rollback smoke. Existing `phase3-3-1-two-user-security`, `phase3-3-1-redis-concurrency`, `phase9-rate-limit-quota-concurrency`, `phase3-2-branching`, `workstream10-*`, `phase3-5-*`. **Status: PROPOSED, NOT APPLIED. Approval required.**

## Stage 2 addendum
See CONVERSATION_SHARING_STAGE_2_MIGRATION_PROPOSAL.md. Additive ConversationMember/ConversationInvitation + Message.senderUserId; not applied.

## Current Stage 0 migration decision · 2026-12-04

The SQL and schema ideas above are historical. No new Prisma edits, SQL migration, index, backfill or rollback are proposed for the baseline in the refreshed audit.

The working-tree schema already includes ConversationContinuation with share and direct-source lineage and unique request scope, ConversationMember and ConversationInvitation, nullable sender attribution, ConversationGeneration with unique per-conversation/initiator/request identity, ConversationEvent with unique per-conversation sequence, and ConversationSummary with unique conversation/branch scope. Existing Stage 1, 2, 3 and 5 migration files describe these pieces. The shared continuation plan can reuse existing member rows and summary storage. Older messages can retain null attribution and legacy summaries can remain readable. Schema declarations and historical deployment reports do not establish the target's present database state.

Private attachment access stays denied. If explicit recipient grants or an additive constraint prove necessary after approved integration testing, submit a separate proposal containing exact Prisma changes and SQL, indexes, compatibility and data implications, rollback and isolated tests before making changes. No database commands or migration approval are implied by the Stage 0 review.


## Implementation decision — 2026-12-05

The user explicitly authorized schema changes. Review of the current schema and migration set found that the already-present Stage 1/2/3/5 migrations cover the feature’s data needs, including conversation lineage/idempotency, roles/invitations, sender attribution, generation/event durability, and summary continuation. No additional Prisma change or migration is necessary for this implementation. Local `prisma validate` passes. No database command was run, so verify the deployment target’s migration state before rollout.
