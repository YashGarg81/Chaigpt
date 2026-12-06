# ChaiGPT Phase C implementation

Date: 2026-12-05

## Status

Phase C implementation is complete for the requested UI and supported server operations. Automated verification passed. Authenticated browser acceptance was not performed, so Phase C is not declared accepted.

| Area | Status | Implemented scope and limits |
| --- | --- | --- |
| Chat | PASS | Existing new-chat and conversation routes, streaming, retry/stop, edit/branch, citations, attachments, tools, Deep Research, voice, temporary mode, project context, sharing and collaboration remain on the existing engine. No chat engine changes were needed. The related regression tests passed. |
| Images | PASS | `/images` displays image attachments in a user-selected conversation owned by the signed-in user. Grid/list, filename and MIME search, authorized preview/download, loading/error/retry (including a retryable preview error) and confirmed deletion use the existing attachment API. No image generation or generated-image history is claimed. |
| Library | PASS | `/library` provides grid/list, category and text filters, authorized preview/download, retryable load errors and confirmed deletion for the selected owned conversation. It links to the existing document studio on `/dashboard`. There is no global attachment index or standalone Library upload. |
| Scheduled | PARTIAL | `/scheduled` lists, creates, enables, pauses and confirms deletion of the existing automation records. The page states that records are configuration only: there is no due-run dispatcher, notification path, run history, cron syntax validation or edit API. The same view is embedded in the existing workspace panel. |
| Plugins | PARTIAL | `/plugins` uses the existing integrations catalog/API and GitHub OAuth routes. It shows the stored credential's presence/expiry, scopes, server OAuth configuration availability, and saved permission records. Notion/Linear have catalog and scope-record management only; no OAuth or live connector. Saved scopes are explicitly not represented as authorization. Live external MCP remains disabled. The same view is embedded in the assistant studio and workspace panel. |

## Current-state inspection and baseline

Before editing, the listed Phase A/B audit, plan, component matrix, progress, backend and test reports, and Phase B acceptance report were inspected along with the routes, attachment APIs and preview component, automation manager/API, integration registry/API/OAuth routes, assistant and workspace studios, chat routes/components and existing tests. The installed Next.js project-structure, page/layout and route-handler guides were read before adding routes.

The starting worktree already contained many modified and untracked files, including Phase B chat/shell changes, attachment and integration APIs, conversation-sharing/collaboration work, Prisma schema changes and migrations. That status was left intact. No existing changes were reset, stashed or discarded. This Phase C work did not edit `prisma/schema.prisma` or add/change a migration.

## Routes and reuse

- `/images` and `/library` share `features/attachments/components/attachment-library.tsx` and `components/ui/workspace-page-header.tsx`.
- `/scheduled` uses `features/automation/components/scheduled-view.tsx`, backed by `/api/automations` and the existing automation manager.
- `/plugins` uses `features/integrations/components/integrations-view.tsx`, backed by `/api/integrations` and existing GitHub OAuth connect/callback/disconnect routes.
- The sidebar now links to all four routes and marks the active route. Dashboard automations/integrations and the Workstream 8 integration section mount the same shared views.
- Chat continues to use the existing conversation engine, registered tool registry and shell. No chat persistence or generation behavior was reimplemented.

## Backend and security

A new `GET /api/attachments/conversations` returns only conversation choices owned by the authenticated user, not deleted, and containing at least one non-deleted attachment. Identity comes from the Clerk-protected server session via `requireUser`; the query never accepts a client user ID. The endpoint uses the existing rate limiter, selects only ID/title/last-message time, returns private no-store responses and caps output at 500 entries with a truncation flag. Attachment listing, preview, download and deletion continue through the existing owner-scoped endpoints.

`GET /api/integrations` now includes a boolean indicating whether the server has all GitHub OAuth configuration values. It exposes no credential values. Stored GitHub credentials and their expiration remain the source of displayed status; GitHub can revoke a credential externally, so the UI does not claim every later API request will succeed. No schema, migration, provider, storage system, dependency, mandatory key, production activation or MCP transport change was made.

## Remaining limits and acceptance

- Images and Library scope one user-selected owned conversation at a time; the selector is capped at 500 recent conversations with attachments.
- Images are existing conversation attachments only. General image generation and generated-image history do not exist here.
- Library does not provide a global attachment index or standalone upload flow.
- Scheduled records do not execute automatically; there are no fabricated run results, notifications or edit controls.
- GitHub is the only integration with OAuth. Notion and Linear OAuth are unavailable; permission records only describe requested scopes.
- No authenticated browser run was performed for these Phase C pages. Visual, responsive, keyboard and live mutation acceptance remains pending a real authorized browser session.
- Phase D and Phase E work was not started.

See [Phase C backend changelog](CHATGPT_REFERENCE_UI_PHASE_C_BACKEND_CHANGELOG.md) and [Phase C test report](CHATGPT_REFERENCE_UI_PHASE_C_TEST_REPORT.md) for security and command results.
