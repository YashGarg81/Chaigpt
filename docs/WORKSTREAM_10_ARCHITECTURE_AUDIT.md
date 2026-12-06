# Workstream 10: Sharing & Privacy — Read-Only Architecture Audit

## 1. Existing Architecture Inventory
- **Conversation Sharing:** `ConversationShare` (`prisma/schema.prisma`), `app/api/conversations/[id]/shares/route.ts`, `app/api/share/[token]/route.ts`, `app/api/shares/[shareId]/route.ts` (uses `tokenHash`, `expiresAt`, `revokedAt`, `passwordHash`).
- **Location Sharing:** `SharedLocation`, `app/api/maps/share/route.ts`.
- **Conversation Export:** `app/api/conversations/[id]/export/route.ts`.
- **Retention & Cleanup:** `app/api/cron/cleanup-attachments/route.ts`, soft-delete `deletedAt` on `Conversation` and `Attachment`.
- **Auth & Rate Limiting:** `getAuthenticatedUserId()`, `enforceApiRateLimit()`.

## 2. Confirmed Gaps
1. **Temporary Chats:** No `isTemporary` mode on `Conversation` or chat pipeline to exclude ephemeral chats from `UserMemory` / `ConversationSummary`.
2. **Account Data Export:** No `GET /api/account/export` endpoint to export all user-owned data.
3. **Account Deletion:** No `DELETE /api/account` endpoint for confirmed user-initiated account & storage deletion.
4. **Dashboard Privacy Controls:** No unified Privacy & Data Controls panel in `/dashboard` for account export, account deletion, and share-link management.
