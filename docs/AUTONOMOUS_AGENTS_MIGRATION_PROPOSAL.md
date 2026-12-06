# Autonomous agents additive migration proposal (NOT APPLIED)

Phase A proposes; no `schema.prisma` edit, SQL migration, DB write, target connection or application. **Separate approval + safe isolated QA target required.** Reconcile already-present `ConversationGeneration`/`ConversationEvent` and its applied migration first; no duplicate ledger.

## Smallest model

Reuse existing `AgentTask` owner `userId`, objective/status/timestamps; do not add `AutonomousAgent`. But existing `stepsJson`, `logsJson`, unversioned `status`, no task-level idempotency/lease/checkpoint are insufficient. Options must be reviewed as a unit.

**Extend `AgentTask` additively:** nullable `conversationId FK Conversation ON DELETE SET NULL`; `initiatedByUserId FK User`; `idempotencyKey` + unique `(userId,idempotencyKey)` (DB requires backfill; choose nullable + partial unique or separate new table to preserve old rows); enum `AgentTaskStatus` migration from strings only after data inspection; `constraintsJson`, `maxSteps`, `maxDurationMs`, `maxReplans`, `attempt`, `executionRevision`, `leaseOwner`, `leaseExpiresAt`, `cancelRequestedAt`, `pausedAt`, `startedAt`, `completedAt`, `checkpointJson`, `resultJson`, safe `errorCode/errorMessage`, `retainUntil`. Existing `stepsJson` may remain read-compatible; stop using it after `AgentStep` backfill. Do not trust `role`, `ownerUserId`, `senderUserId`, `approverUserId`, `approved`, `tool`, `action`, or `scope` from clients.

**`AgentStep`:** `id PK`, `taskId FK CASCADE`, `ordinal`, `title`, `description`, `status`, `dependsOnStepIds Json` (app-validated acyclic; no DB graph cycle constraint), `expectedOutput`, `requiredTools Json`, `approvalRequired`, `successCriteria Json`, `attempt`, `maxAttempts`, `idempotencyKey`, `inputJson`, `outputJson`, `checkpointJson`, safe error, timestamps, `retainUntil`; `@@unique(taskId,ordinal)`, `@@unique(taskId,idempotencyKey)`, index `(taskId,status,ordinal)`. No raw credentials/private context.

**`AgentApproval`:** `id PK`, `taskId FK CASCADE`, nullable `stepId FK CASCADE`, `requestedByUserId`, `approverUserId`, `toolName`, `actionType`, `target`, canonical `actionJson`, `actionSha256`, `parameterVersion`, `idempotencyKey`, `status pending/approved/rejected/expired/cancelled`, `expiresAt`, `resolvedAt`, `resolvedByUserId`, safe `rejectionReason`, `createdAt`, `retainUntil`; `@@unique(taskId,idempotencyKey)`, indexes `(approverUserId,status,expiresAt)`, `(taskId,stepId,status)`. Approval rechecks current auth immediately before sensitive execution; changed action/parameters require new approval. DB uniqueness prevents double approval; CAS prevents duplicate resume/side effect.

**`AgentTaskEvent`:** `id PK`, `taskId FK CASCADE`, nullable `conversationId`, nullable `stepId`, `sequence`, `type`, `actorUserId nullable`, safe `payload Json`, `createdAt`, `retainUntil`, `idempotencyKey`; `@@unique(taskId,sequence)`, `@@unique(taskId,idempotencyKey)`, index `(taskId,sequence)`, `(conversationId,sequence)`, `(taskId,type,sequence)`. Conversation SSE can reuse existing `ConversationEvent`; do not require duplicate agent+conversation event writes unless reviewed. No secrets/private content. No placeholder events.

## Concurrency / retention

Sequence allocated under task-row lock in same transaction as durable change + event. Unique constraints. `executionRevision` + lease token + `leaseExpiresAt`, atomic `updateMany` claim; stale worker cannot checkpoint/event/persist. `P2002` reads canonical record, never repeats provider/side effect. Non-idempotent action ledger marks attempted before call and requires reconciliation on uncertainty. Task `userId` owner + current conversation membership; event reads reauth. Owner deletion cascade; conversation deletion preserves owner task with null conversation only if explicitly intended. Retention `retainUntil` + safe cleanup; active tasks excluded; no scheduler in proposal. Keep safe audit per policy; owner deletion applies. No secrets in JSON.

## Migration / rollback

Before apply: inspect schema/migrations; backup; target host/db/branch safe QA; row counts; existing string-status/JSON validity; duplicate idempotency; FK orphans; concurrent writers; migration lock; additive only. Create separate reviewed migration with explicit names. No reset/db push/production. Apply to empty copy first, then QA snapshot copy; verify counts, constraints, indexes, old reads, concurrency. Deploy compatible code, enable feature flag after tests, dual-read if needed; no live agent in migration. Rollback application flag first; additive SQL rollback only on QA after new rows preserved/exported; no destructive production down migration. Never delete user data. Generated Prisma client not migration evidence.

**Decision needed:** approve/reject model details + safe target. No migration is actually necessary for Phase A completion; full autonomous execution is not safely supported by current schema.
