# ChaiGPT — Workstream 4: Files, Images & Data Analysis

**Browser QA Status:** `INTEGRATION TEST PASS — BROWSER QA BLOCKED` (due to `mcp_chrome_devtools_upload_file` workspace-root path restriction and `evaluate_script` user deny rule)

## 1. Aggregate Limits & Retry-Safe Deduplication (`app/api/attachments/upload/route.ts`)
- **Per-File Limit:** `MAX_FILE_SIZE_BYTES` (20 MB).
- **Aggregate Conversation Limits:** `MAX_ATTACHMENTS_PER_CONVERSATION` and `MAX_CONVERSATION_ATTACHMENT_BYTES` enforced inside `prisma.$transaction` (`timeout: 10_000`) serialized by `SELECT id FROM "Conversation" ... FOR UPDATE`.
- **Retry-Safe Deduplication & `P2002` Recovery:** SHA-256 `checksum` scoped to `ownerId`, `conversationId`, and `deletedAt: null`, backed by partial unique index `Attachment_owner_conv_checksum_active_key` (`20261203191500_attachment_active_checksum_unique`, applied to Neon; 16 migrations up to date). `P2002` conflicts return the winning active attachment and delete only the losing request's newly created `storageKey`.
- **CSV & Visual Security:** `sanitizeCsvCell` neutralizes CSV formula injection; XLSX remains explicitly unsupported; image analysis uses existing chat-model native vision.

## 2. Automated & Integration Test Evidence
- `bun test`: **330 pass, 0 fail** (1,439 `expect()` calls across 62 files, exit `0`) — including `workstream4-attachment-api.test.ts` and `workstream4-files-data-analysis.test.ts`.
- `bun run lint`: **exit `0`**.
