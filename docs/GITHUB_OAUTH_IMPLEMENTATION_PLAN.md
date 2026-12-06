# Per-User GitHub OAuth — Implementation Plan

1. **Migration (Requires Approval):** Add `IntegrationCredential` model to `prisma/schema.prisma` and apply via `bunx prisma migrate deploy`.
2. **Encryption Utility (`lib/crypto/integration-tokens.ts`):** AES-256-GCM encrypt/decrypt with random 12-byte IV, auth tag, and `keyVersion` rotation support.
3. **OAuth Routes:**
   - `GET /api/integrations/github/connect` (Clerk auth, rate limit, `state` + PKCE, redirect to GitHub).
   - `GET /api/integrations/github/callback` (verify `state` + `userId`, exchange `code`, encrypt & store token).
   - `POST /api/integrations/github/disconnect` (revoke & clear encrypted token).
4. **Update `GET /api/integrations/github/repos`:** Decrypt the authenticated user's `IntegrationCredential` (refreshing if expired), call `https://api.github.com` with `User-Agent: ChaiGPT-App`, and never use a global `GITHUB_TOKEN`.
5. **Dashboard UI & Tests:** Update `Workstream8Studio` `Integrations` tab with `Connect GitHub` / `Reconnect` / `Disconnect` and add unit/integration tests for encryption, state validation, replay, and revocation.
