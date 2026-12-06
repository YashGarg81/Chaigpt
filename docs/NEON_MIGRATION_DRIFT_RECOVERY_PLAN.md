# Neon Migration Drift Recovery Plan

## 1. Confirmed Root Causes
1. **Rolled-back checksum row (`20261203191500_attachment_active_checksum_unique`):**
   - Neon `_prisma_migrations` contains **two** rows for `20261203191500_attachment_active_checksum_unique`:
     - Row 1 (rolled back): `started_at: 2026-12-03T13:46:42.815Z`, `finished_at: null`, `rolled_back_at: 2026-12-03T13:49:05.014Z`, `checksum: d8f2e115e9203a9942aa141cad885b8e0e3dcc4fc716034bb794329cc40a5f1f`.
     - Row 2 (applied): `started_at: 2026-12-03T13:49:19.543Z`, `finished_at: 2026-12-03T13:49:22.845Z`, `rolled_back_at: null`, `checksum: 0308b3a646b965d7b87580e850b5c05e7b5b75bfd52a25349773dea49e12fa4c` (matches local `migration.sql`).
   - `prisma migrate dev` checks all `_prisma_migrations` rows for `migration_name` and flags Row 1's checksum (`d8f2e115...`) as a mismatch.
2. **Untracked tables (`ConversationShare`, `ConversationSummary`):**
   - Both tables exist in Neon (`ConversationShare`: **5 rows**; `ConversationSummary`: **0 rows**) and in `prisma/schema.prisma`, but no local migration in `prisma/migrations/` creates them.

---

## 2. Exact Database-vs-Prisma Structural Comparison
- **`ConversationShare`:** All 15 columns (`id`, `conversationId`, `userId`, `branchId` default `'main'`, `tokenHash`, `title`, `snapshotJson` `jsonb`, `includeTimestamps`, `includeAttachments`, `showTitle`, `passwordHash`, `expiresAt`, `revokedAt`, `createdAt`, `updatedAt`) and all 4 indexes (`pkey`, `tokenHash_key`, `userId_conversationId_idx`, `expiresAt_idx`) match `schema.prisma` exactly.
- **`ConversationSummary`:** All 11 columns (`id`, `conversationId`, `branchId` default `'main'`, `userId`, `summaryJson` `jsonb`, `summaryText`, `coveredUntilMessageId`, `coveredMessageCount` default `0`, `version` default `1`, `createdAt`, `updatedAt`) and all 3 indexes (`pkey`, `conversationId_branchId_key`, `userId_conversationId_idx`) match `schema.prisma` exactly.

---

## 3. Supported Recovery Options (Ordered by Safety)

### Option A (Safest — Recommended): Baseline + `migrate resolve --applied` + `migrate deploy`
1. Create a Neon branch/snapshot before any change.
2. Create a baseline migration `prisma/migrations/20261203210000_baseline_share_and_summary/migration.sql` containing `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` for `ConversationShare` and `ConversationSummary` (so shadow-DB replay succeeds while Neon's 5 `ConversationShare` rows are untouched).
3. Mark the baseline applied: `bunx prisma migrate resolve --applied 20261203210000_baseline_share_and_summary`.
4. Generate Workstream 7 SQL cleanly using `bunx prisma migrate diff --from-schema-datasource ... --to-schema-datamodel prisma/schema.prisma --script` into `prisma/migrations/<ts>_workstream7_documents_pages_sites/migration.sql` and apply with `bunx prisma migrate deploy` (which does not fail on rolled-back checksums).

### Option B: Delete only the rolled-back `_prisma_migrations` row + `migrate dev`
- **Risk:** Directly mutating `_prisma_migrations` (`DELETE FROM _prisma_migrations WHERE migration_name = '20261203191500_attachment_active_checksum_unique' AND rolled_back_at IS NOT NULL`) removes audit history of the failed attempt. Option A avoids mutating `_prisma_migrations` manually.

---

## 4. Risks and Rollback Plan
- **Risk:** `IF NOT EXISTS` in a baseline could mask future drift if `schema.prisma` were out of sync, though Section 2 confirms exact parity today.
- **Rollback:** Restore from the Neon branch/snapshot taken in Step 1.

---

## 5. Exact Proposed Commands (Pending Explicit Approval)
```bash
# 1. Mark baseline applied after creating 20261203210000_baseline_share_and_summary/migration.sql
bunx prisma migrate resolve --applied 20261203210000_baseline_share_and_summary

# 2. Apply Workstream 7 migration via migrate deploy
bunx prisma migrate deploy

# 3. Verify
bunx prisma migrate status
```

---

## 6. Verified Facts vs Unresolved Questions
- **Verified:** Exact `_prisma_migrations` rows, SHA-256 checksums, `ConversationShare` (5 rows) and `ConversationSummary` (0 rows) schema parity, and absence of Workstream 7 tables in Neon.
- **Unresolved:** Exact historical command (`db push` vs manual SQL) that originally created `ConversationShare` and `ConversationSummary`.

---

## 7. Exact PostgreSQL DDL (Observed from Neon `information_schema` & `pg_indexes`)

```sql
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
```
