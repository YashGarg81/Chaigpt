# Per-User GitHub OAuth — Security Threat Model

| Threat | Mitigation |
| --- | --- |
| OAuth CSRF / Login CSRF | Cryptographically random `state` bound to authenticated `userId` in `HttpOnly; SameSite=Lax; Secure` cookie, validated one-time on callback. |
| Account-linking attack | Callback requires active Clerk session (`getAuthenticatedUserId()`) and verifies `state` belongs to the same `userId`. |
| Callback replay | `state` cookie cleared immediately on first use; `code` is single-use at GitHub. |
| Redirect manipulation | Exact `GITHUB_OAUTH_REDIRECT_URI` configured server-side; never accept `redirect_uri` from client. |
| Token leakage | Tokens encrypted with AES-256-GCM (`iv`, `authTag`, `keyVersion`); never returned in API responses, logs, or exceptions. |
| Cross-user access / IDOR | All queries scoped by server-derived `userId`; `IntegrationCredential` has `@@unique([userId, provider])`. |
| Revoked-token reuse | Every GitHub API call checks `revokedAt IS NULL` and `expiresAt`; disconnect sets `revokedAt` and deletes/clears encrypted tokens. |
| SSRF | Hardcoded `https://api.github.com` host only; `validateRepoFullName` rejects path traversal. |
| Prompt injection | Repository files/issues/diffs treated as untrusted data; read-only inspection only. |
