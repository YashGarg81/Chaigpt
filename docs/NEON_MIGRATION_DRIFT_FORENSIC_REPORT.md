# Neon Prisma Migration Drift Forensic Report

## Executive Summary
Read-only forensic investigation of `prisma migrate dev --name workstream7_documents_pages_sites` failure on Neon (`ep-young-boat-be645zod.c-9.us-east-2.aws.neon.tech`). **No repairs or schema mutations were executed.**

---

## Investigation A — `20261203191500_attachment_active_checksum_unique` Checksum
- **Current Local File:** `prisma/migrations/20261203191500_attachment_active_checksum_unique/migration.sql`
- **Current Local SHA-256:** `0308b3a646b965d7b87580e850b5c05e7b5b75bfd52a25349773dea49e12fa4c`
- **Neon `_prisma_migrations` Records:** Two rows exist for `20261203191500_attachment_active_checksum_unique`:
  1. `started_at: 2026-12-03T13:46:42.815Z`, `finished_at: null`, `rolled_back_at: 2026-12-03T13:49:05.014Z`, `checksum: d8f2e115e9203a9942aa141cad885b8e0e3dcc4fc716034bb794329cc40a5f1f` (initial failed/rolled-back attempt).
  2. `started_at: 2026-12-03T13:49:19.543Z`, `finished_at: 2026-12-03T13:49:22.845Z`, `rolled_back_at: null`, `checksum: 0308b3a646b965d7b87580e850b5c05e7b5b75bfd52a25349773dea49e12fa4c` (applied successfully; matches local file).
- **Root Cause:** `prisma migrate dev` flagged the earlier rolled-back row's checksum (`d8f2e115...`) as a checksum mismatch against the current local file.

---

## Investigation B — Unexpected Tables (`ConversationShare`, `ConversationSummary`)
- **Neon Presence & Row Counts:**
  - `ConversationShare`: **5 rows**
  - `ConversationSummary`: **0 rows**
- **Prisma Schema:** Both models exist in `prisma/schema.prisma`.
- **Migration History Search:** Searching `prisma/migrations/*/migration.sql` for `ConversationShare` or `ConversationSummary` returned **0 matches**.
- **Root Cause:** Both tables were created outside tracked migrations (e.g., `prisma db push` or manual SQL) prior to this audit.

---

## Investigation C — Complete Migration History
- **Local Migrations:** 16 directories (all 16 have matching applied rows with `rolled_back_at IS NULL` in Neon `_prisma_migrations`).
- **Extra Neon Row:** 1 rolled-back row for `20261203191500_attachment_active_checksum_unique`.
- **Unapplied Local Migrations:** 0.

---

## Investigation D — Workstream 7 Status
- `Document`, `DocumentRevision`, `Page`, and `Site` remain in `prisma/schema.prisma`.
- No `workstream7_documents_pages_sites` migration directory exists on disk.
- None of the 4 Workstream 7 tables exist in Neon.

---

## Non-Destructive Recovery Plan (Do Not Execute Without Approval)
1. **Preserve all Neon data** (especially the 5 rows in `ConversationShare`). Never run `prisma migrate reset`.
2. **Baseline `ConversationShare` & `ConversationSummary`:** Create a migration directory (e.g. `20261203210000_baseline_share_and_summary`) containing `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` for `ConversationShare` and `ConversationSummary`, and mark it applied via `prisma migrate resolve --applied 20261203210000_baseline_share_and_summary`.
3. **Clean up rolled-back checksum row (if needed):** Remove or update only the rolled-back `_prisma_migrations` row (`rolled_back_at IS NOT NULL`, `checksum = 'd8f2e115...'`) so `prisma migrate dev` sees only the applied `0308b3a6...` row.
4. **Apply Workstream 7:** Run `prisma migrate dev --name workstream7_documents_pages_sites` (or generate SQL with `prisma migrate diff` and apply via `prisma migrate deploy`).

### Risks & Rollback
- **Risk:** Modifying `_prisma_migrations` or baselining requires exact SQL matching Neon's existing `ConversationShare` / `ConversationSummary` definitions.
- **Rollback:** Take a Neon branch/snapshot before running `migrate resolve` or `migrate deploy`.
