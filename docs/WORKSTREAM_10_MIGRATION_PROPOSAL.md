# Workstream 10: Migration Proposal (`isTemporary` on `Conversation`)

## Proposed Prisma Schema Change
Add `isTemporary Boolean @default(false)` to `model Conversation` in `prisma/schema.prisma`.

## Migration SQL (Additive, Backward-Compatible)
```sql
ALTER TABLE "Conversation"
  ADD COLUMN IF NOT EXISTS "isTemporary" BOOLEAN NOT NULL DEFAULT false;
```

## Compatibility & Rollback
- Existing `Conversation` rows default to `isTemporary = false` (ordinary persistent behavior preserved).
- When `isTemporary = true`, chat requests will skip `UserMemory` extraction and `ConversationSummary` creation/updates.
- **Status:** Stopped before modifying `prisma/schema.prisma` or Neon; awaiting explicit approval.
