# Workstream 10: Implementation Plan

1. **Account Data Export (`GET /api/account/export`):** Owner-scoped JSON export of user profile, conversations, memories, documents, pages, sites, and assistants (redacting all hashes/encrypted tokens).
2. **Account Deletion (`DELETE /api/account`):** Requires `{ confirm: "DELETE_MY_ACCOUNT" }`, deletes user-owned storage objects via `lib/storage.ts`, and deletes the `User` record (cascading all child tables).
3. **Temporary Chats (`isTemporary`):** Support `isTemporary` flag on chat requests so ephemeral conversations are excluded from `UserMemory` and `ConversationSummary` (can use `Conversation.isArchived` or an additive `isTemporary` column if migration is approved).
4. **Dashboard Privacy Panel:** Add **Privacy & Data** controls to `dashboard-view.tsx` (Export Account Data, Delete Account with confirmation, Active Share Links).
5. **Tests & Browser QA:** Unit/integration tests for export redaction, deletion confirmation, temporary chat memory exclusion, and authenticated browser QA.
