# Workstream 10: Security Threat Model

| Threat | Mitigation |
| --- | --- |
| Share-token guessing | High-entropy random tokens stored as SHA-256 `tokenHash` in `ConversationShare`. |
| Revoked/expired share replay | Enforce `revokedAt IS NULL` and `(expiresAt IS NULL OR expiresAt > NOW())` on every read. |
| Cross-user export / deletion (IDOR) | Derive `userId` strictly from `getAuthenticatedUserId()`; never accept `userId` from request body. |
| Accidental account deletion | Require explicit confirmation payload (`{ confirm: "DELETE_MY_ACCOUNT" }`) + rate limiting. |
| Temporary chat memory leakage | Skip `UserMemory` extraction and `ConversationSummary` generation when `isTemporary === true`. |
| Secret leakage in account export | Redact/omit `passwordHash`, `encryptedAccessToken`, `iv`, `authTag` from `GET /api/account/export`. |
