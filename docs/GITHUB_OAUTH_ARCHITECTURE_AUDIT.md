# Per-User GitHub OAuth — Architecture & Security Audit

## 1. Existing Implementation Inventory
- **Database (`prisma/schema.prisma`):** `IntegrationConnection` (`id`, `userId`, `provider`, `scopes`, `revokedAt`, `createdAt`) stores metadata only—no encrypted OAuth tokens, key version, or expiration fields.
- **API Routes:** `app/api/integrations/route.ts` (`GET`, `POST`, `DELETE`) creates/lists/revokes metadata records; `app/api/integrations/github/repos/route.ts` (`GET`) checks `IntegrationConnection` and `repo:read` scope, currently using a server-side `GITHUB_TOKEN` env var.
- **UI:** `features/workstream8/components/workstream8-studio.tsx` (`Integrations` tab) provides Authorize/Revoke controls.

## 2. Confirmed Gaps
1. No OAuth Authorization Code + PKCE + `state` initiation/callback routes (`/api/integrations/github/connect`, `/api/integrations/github/callback`).
2. No per-user encrypted token storage (`AES-256-GCM` with per-record IV, auth tag, and `keyVersion`).
3. No token refresh/revocation lifecycle or GitHub App/OAuth App credential configuration (`GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`, `INTEGRATION_ENCRYPTION_KEY`).

## 3. Recommended GitHub Application Type
- **GitHub App (with user-to-server OAuth)** is preferred over a classic OAuth App because it supports fine-grained repository permissions, short-lived user access tokens (8h), and refresh tokens (6m), whereas classic OAuth Apps issue non-expiring tokens without refresh.

## 4. OAuth Flow
```
User -> GET /api/integrations/github/connect (authenticated, generates state + PKCE verifier, stores HttpOnly cookie/DB state)
     -> Redirect to https://github.com/login/oauth/authorize
     -> GitHub redirects to GET /api/integrations/github/callback?code=...&state=...
     -> Verify authenticated userId + one-time state + PKCE -> Exchange code for token -> Encrypt AES-256-GCM -> Upsert IntegrationCredential -> Redirect /dashboard
```

## 5. Required Environment Variables (Names Only)
- `GITHUB_OAUTH_CLIENT_ID`
- `GITHUB_OAUTH_CLIENT_SECRET`
- `GITHUB_OAUTH_REDIRECT_URI`
- `INTEGRATION_ENCRYPTION_KEY` (32-byte base64/hex key for AES-256-GCM)
