# Phase 9 Security Audit

- **Admin Endpoints:** `/api/admin/providers` and `/api/admin/tools` enforce `getAuthenticatedUserId()`, `enforceApiRateLimit()`, and `user.role === "admin"` (`401`/`403`).
- **Tool & Prompt Injection:** `filterAllowedTools` and `CreateAssistantSchema` reject unknown/disabled tools; `sanitizeExternalUrl`, `sanitizePreviewHtml`, and `redactSecrets` sanitize untrusted inputs.
- **Automated Suite:** `__tests__/phase9-security-prompt-injection.test.ts` (**3 pass, 0 fail**, 11 `expect()` calls, exit `0`).
