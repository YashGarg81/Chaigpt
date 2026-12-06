# Workstream 10: Feature Matrix

| Feature | Status | Evidence / Notes |
| --- | --- | --- |
| 1. Conversation sharing | **PASS** | `ConversationShare`, `/api/conversations/[id]/shares` |
| 2. Revocable & expiring share links | **PASS** | `expiresAt`, `revokedAt`, `/api/shares/[shareId]` |
| 3. Shared conversation access permissions | **PASS** | `tokenHash` lookup, `passwordHash`, `revokedAt`/`expiresAt` checks |
| 4. Temporary chats | **MISSING** | No `isTemporary` flag or ephemeral chat mode |
| 5. Temporary chat exclusion from memory | **MISSING** | Needs `isTemporary` check in memory/summarization |
| 6. Conversation export | **PASS** | `/api/conversations/[id]/export` |
| 7. Account data export | **MISSING** | No `/api/account/export` |
| 8. Conversation deletion | **PASS** | Soft-delete `deletedAt` on `Conversation` |
| 9. Account deletion | **MISSING** | No `/api/account` `DELETE` |
| 10. Attachment & storage cleanup | **PASS** | `/api/cron/cleanup-attachments`, `lib/storage.ts` |
| 11. User data retention | **PARTIAL** | Attachment cleanup exists; no user-facing retention setting |
| 12. Privacy controls & consent | **MISSING** | No Privacy tab/panel in `/dashboard` |
| 13. Shared-resource revocation | **PASS** | `/api/shares/[shareId]`, `/api/maps/share` |
| 14. Audit events & security history | **PARTIAL** | `ExternalApiUsage` / `AgentTask` logs exist; no unified privacy audit log |
| 15. Dashboard privacy settings | **MISSING** | Needs UI in `dashboard-view.tsx` |
| 16. Cross-user isolation & authorization | **PASS** | `getAuthenticatedUserId()` + `userId` scoping |
