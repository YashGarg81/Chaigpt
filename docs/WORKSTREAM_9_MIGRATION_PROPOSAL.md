# Workstream 9: Migration Proposal (Approval Required)

## Proposed `AgentTask` Extensions
Add optional repository/Codex columns to `AgentTask` in `prisma/schema.prisma`:
- `repoFullName String?`
- `branch String?`
- `logsJson String @default("[]") @db.Text`
- `proposedDiff String? @db.Text`

## Migration SQL (Additive, Backward-Compatible)
```sql
ALTER TABLE "AgentTask"
  ADD COLUMN IF NOT EXISTS "repoFullName" TEXT,
  ADD COLUMN IF NOT EXISTS "branch" TEXT,
  ADD COLUMN IF NOT EXISTS "logsJson" TEXT NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS "proposedDiff" TEXT;
```

## Compatibility & Rollback
- Existing `AgentTask` rows remain valid (`repoFullName`, `branch`, `proposedDiff` default to `NULL`; `logsJson` defaults to `'[]'`).
- Rollback: drop the 4 additive columns if needed.
- **Status:** Stopped before modifying `prisma/schema.prisma` or Neon; awaiting explicit approval.
