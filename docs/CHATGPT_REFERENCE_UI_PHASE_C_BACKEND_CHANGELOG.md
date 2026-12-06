# ChaiGPT Phase C backend changelog

Date: 2026-12-05

## Changes

### Owner-scoped attachment conversation selector

Added `GET /api/attachments/conversations` for Images and Library. It calls Clerk `auth.protect()` and `requireUser()`, applies the existing rate limiter at 60 requests per minute, and queries only non-deleted conversations where `userId` is the authenticated database user and at least one non-deleted attachment exists. The query returns only `id`, `title` and `lastMessageAt`, requests 501 rows to detect truncation, and returns at most 500. Responses use `Cache-Control: private, no-store`. No caller-supplied identity or attachment metadata is accepted.

The conversation query and bounded-page behavior are isolated in `features/attachments/utils/attachment-library-query.ts` for direct tests. Existing `GET /api/attachments?conversationId=...` and `/api/attachments/[id]` continue to enforce owner checks for list, preview, download and delete.

### GitHub OAuth configuration status

`GET /api/integrations` now returns `githubOAuthAvailable`, a boolean derived on the server from the presence of the existing GitHub OAuth client ID, secret and redirect URI. No secret or credential is returned to browser code. OAuth connect, callback, disconnect, token encryption and scope records retain their existing server-side flows.

## Unchanged backend behavior

- Automations continue to use the existing `/api/automations` operations and `AutomationSchedule` records. No dispatcher, worker, notification pipeline, execution status, schedule edit operation or cron validator was introduced.
- Notion and Linear remain catalog/scope-record entries without OAuth. Scope records are not treated as authorization.
- The existing registered chat tool registry remains the source of chat tools; no second registry was added.
- No Prisma schema or migration was changed by this Phase C work. The starting worktree already contained unrelated schema/migration changes; those were preserved.
- No new database, attachment store, provider, dependency, required API key, external activation or live MCP transport was introduced.

## Read-only migration check

`bunx prisma migrate status` exited 0 after running outside the sandbox. Prisma reported 26 migrations and `Database schema is up to date!`. The initial sandbox attempt was blocked by `spawn EPERM`; the successful retry was read-only and applied no migrations.
