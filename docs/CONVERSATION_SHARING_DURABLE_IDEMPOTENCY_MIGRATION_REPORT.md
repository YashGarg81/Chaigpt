# Durable Continuation Idempotency — Migration & Verification

Approved narrow scope; no Stage 2. No destructive ops; no `db push`; no existing migration edits; no data rewrite; no commits/pushes/deploy.

## Schema
`prisma/schema.prisma` additive `model ConversationContinuation`:
- `id` `@id @default(cuid())`; `scopeKey @unique`; `shareId`; `recipientUserId`; `clientRequestKey @default("default")`; `conversationId @unique`; `createdAt`.
- `@@unique([scopeKey])`; `@@unique([shareId, recipientUserId, clientRequestKey])`; `@@index([recipientUserId, createdAt])`; `@@index([shareId, createdAt])`; `conversationId @unique`.
- Relations cascade: `ConversationShare`, `User`, `Conversation`. Reverse lists. No broad collaboration schema.
- `scopeKey = share:{shareId}:recipient:{recipientUserId}:request:{clientRequestKey}`; `clientRequestKey=clientRequestId≤128 or "default"`; recipient from Clerk `requireUser`, never client userId; `shareId` server-resolved from `hashShareToken`; no cross-user return.

## Migration
`prisma/migrations/20261204000000_stage1_durable_continuation_idempotency/migration.sql`. Additive `CREATE TABLE`, unique indexes, indexes, FKs `ON DELETE CASCADE`. No data backfill (existing conversations/shares untouched). SQL inspected. 
- Applied `bunx prisma migrate deploy`: **applied `20261204000000_stage1_durable_continuation_idempotency`; 23 migrations found; all successfully applied**. Not `db push`. `bunx prisma generate`. `bunx prisma migrate status`: **23 found; up to date**. `bunx prisma validate`: valid. 

## Transaction
`buildSharedContinuationCopy`: source sanitize (`filterSnapshotBySourceRoles`, strict user/assistant, `supersededAt`, source role) **before**; then `prisma.$transaction`: check existing durable; `Conversation.create`; ordered `Message.create`; `lastMessageAt`; **`ConversationContinuation.create` same tx**. Atomic; rollback no orphan/no completed row. `P2002` race caught after rollback; re-read existing `scopeKey`, verify `recipientUserId`+`shareId`, return `messageCount`, **no second copy**. Existing inside tx returns reused. 

## Race/retry
`SET NX` Redis optional fast-retry + ownership `RELEASE/COMPLETE/RECORD_CREATED` Lua retained, **not source of truth**. `not acquired` queries DB `conversationContinuation` verified user/share before returning id; no Redis-pending override; stale Redis can't create second DB copy; DB unique still enforced if `buildShared...` called concurrently. `reused` no release. Transaction failure releases only own pending; failed tx no completed. 
**Crash after DB commit before Redis completion:** durable DB row remains; retry after pending expiry / Redis loss / stale lock queries `scopeKey` (and `not acquired`) returns original `conversationId`; no second copy. `RECORD_CREATED`/`COMPLETE` Redis failure no longer loses durable truth. 

**Honest scope:** one `ConversationContinuation` + one `Conversation` + messages per scope in committed DB transaction + DB uniqueness. **Not** claim global exactly-once for external effects, not claim Redis exactly-once, not claim response idempotency while `pending` returns retryable `409 Retry-After`; no cross-user; no share-password/auth weakening. 

## Preserved
A system/private allowlist; B soft-delete; share token/password/expiry/revocation/soft-delete re-check; rate limits; no private metadata; no `parts`/SYSTEM/TOOL/model/attachment expansion; no schema beyond `ConversationContinuation`.

## Tests & gates (actually run)
Full `bun test` **373/373** (first parallel `.next/types` race 1 flaky timeout; rerun clean 373/373; then rerun 373/373); `bunx tsc --noEmit` 0; `bun run lint` 0 errors/1 pre-existing; `bun run build` 0; `bunx prisma validate`; `migrate status`; `git diff --check`. **No new mocked full-route concurrency test added in this pass; no two-account browser QA.** Real DB migration applied; real concurrent-load not separately executed. No unrelated schema/app changes. 

**Durable DB identity closes previously documented DB-commit→Redis crash window for `POST /api/share/[token]/continue`.** Stop; no Stage 2.
