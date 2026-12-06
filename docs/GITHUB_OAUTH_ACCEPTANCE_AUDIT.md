# Per-User GitHub OAuth — Acceptance Audit

| Area | Status | Evidence & Findings |
| --- | --- | --- |
| OAuth Protocol (`connect`, `callback`) | **PASS** | `state` (24-byte hex) + PKCE `S256` bound to `userId` in `HttpOnly; SameSite=Lax` cookie; one-time cookie deletion on callback; server-side `GITHUB_OAUTH_REDIRECT_URI`. |
| Encryption (`lib/crypto/integration-tokens.ts`) | **PASS** | AES-256-GCM with 12-byte IV & auth tag; versioned keyring (`INTEGRATION_ENCRYPTION_KEY_V<n>`), `reencryptIntegrationToken()`, and unknown-version rejection. |
| Credential Lifecycle (`disconnect`, `repos`) | **PARTIAL** | Local revocation (`revokedAt` + clearing `encryptedAccessToken`) & expiration check (`401`) **PASS**; no global `GITHUB_TOKEN` fallback. Refresh-token exchange and remote GitHub revocation are not yet implemented. |
| Multi-User Security | **PASS** | All queries scoped by server-derived `getAuthenticatedUserId()`, `@@unique([userId, provider])`, no plaintext token in responses/logs. |
| Repository Discovery (`repos/route.ts`) | **PASS** | Hardcoded `https://api.github.com`, `User-Agent: ChaiGPT-App`, `validateRepoFullName`, `clampPagination`, 10s timeout. |
| Dashboard Integration (`Workstream8Studio`) | **PASS** | Wired to `/api/integrations/github/connect`, `/api/integrations/github/disconnect`, and `githubOAuth` status (`connected`, `expired`, `scopes`) from `/api/integrations`. Live OAuth flow requires `GITHUB_OAUTH_CLIENT_ID` / `SECRET` in `.env`. |
