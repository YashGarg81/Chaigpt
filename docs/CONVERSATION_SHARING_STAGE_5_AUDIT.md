# ChaiGPT — Stage 5 Audit: Automatic Summarization, Compaction & Continuation

**Date:** 2026-12-04

## Existing Architecture
- `features/context/utils/summarization.ts`: `generateRollingSummary()`, `buildExtractiveFallbackSummary()`, `sanitizeUntrustedText()`, `formatSummaryContext()`.
- `features/workstream10/temporary-chat.ts`: `shouldPersistMemoryAndSummary(isTemporary)`.
- `features/collaboration/membership.ts`: `getConversationRole()`.
- `features/context/utils/context-monitoring.ts`: `evaluateContextStatus()`.
- `lib/share-idempotency.ts`: Redis Lua idempotency helpers (`RECORD_CREATED_LUA`, `COMPLETE_LUA`, `RELEASE_PENDING_LUA`).

## Gaps Identified
1. No `POST /api/conversations/[id]/continue` endpoint for automatic/user-triggered context continuation of an active or shared conversation.
2. `ContextStatusBanner` does not yet offer a "Continue in New Chat" action when context utilization is `high` or `exhausted`.
