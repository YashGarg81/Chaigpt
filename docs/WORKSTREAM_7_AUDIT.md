# Workstream 7: Read-Only Architecture Audit

## 1. Existing Reusable Components and APIs
- **Auth & Rate Limiting:** `getAuthenticatedUserId()` (`lib/api-auth.ts`), `enforceApiRateLimit()` (`lib/api-rate-limit.ts`).
- **Database:** `prisma` (`lib/db.ts`).
- **Storage:** `lib/storage.ts` (owner-scoped key generation, path traversal guards, local/object storage).
- **Work / Tasks:** `app/api/tasks/route.ts` and `features/agents/core/task-engine.ts` (`createAgentTaskDb`, `listAgentTasksDb`, `cancelAgentTaskDb`, `AgentTask` model with `agent`, `objective`, `status`, `stepsJson`).
- **Dashboard:** `features/dashboard/components/dashboard-view.tsx` (existing tabbed workspace/memory/projects/tasks UI).
- **Export:** `app/api/conversations/[id]/export/route.ts` (Markdown/JSON/HTML export patterns).

## 2. Existing Persistence Models and Limitations
- `prisma/schema.prisma` contains `User`, `AgentTask`, `Attachment`, `Conversation`, `Message`, `Workspace`, `ConversationFolder`, etc.
- **Missing models:** There is no `Document`, `DocumentRevision`, `Page`, or `Site` model in `prisma/schema.prisma`.

## 3. Missing Document / Editor Capabilities
- No document CRUD API, Markdown/rich-text editor UI, autosave with conflict/version check, or document search/browse UI.

## 4. Missing Revision History
- No `DocumentRevision` snapshot storage, timestamped history list, read-only revision viewer, diff/comparison view, or non-destructive restore-as-new-revision flow.

## 5. Existing Agent / Task Infrastructure Suitable for Work Runs
- `AgentTask` (`prisma/schema.prisma:92`) and `/api/tasks` (`GET`, `POST`, `PATCH` with `cancel`, `checkpoint`, `retry`, `resume`, `complete`) already provide a user-scoped, rate-limited task lifecycle without requiring a new migration.

## 6. Missing Work Run Lifecycle and Progress UI
- No unified Work Runs panel wired to `/api/tasks` showing objective, queued/running/completed/failed/cancelled states, step-by-step progress/logs, deliverables, cancellation, and retry.

## 7. Missing Pages and Sites Capabilities
- No `Page` or `Site` CRUD APIs, section editors, navigation management, or local preview UI.

## 8. Safe Local Preview Architecture
- User-created Page/Site content must be treated as untrusted: sanitize HTML / render structured Markdown/sections without `<script>`, inline `on*` event handlers, or `javascript:`/`data:` URLs, and isolate preview rendering (e.g. sandboxed `iframe` with `sandbox=""` or strict React/Markdown rendering) so it cannot access authenticated cookies/APIs.

## 9. Security and Ownership Requirements
- All routes must authenticate via `getAuthenticatedUserId()`, scope all queries by `userId`, validate payloads with `zod`, enforce `enforceApiRateLimit()`, and prevent optimistic-concurrency overwrites.

## 10. Features Requiring Separate Migration Approval
- Persistent **Documents**, **Document Revisions**, **Pages**, and **Sites** require new Prisma models (`Document`, `DocumentRevision`, `Page`, `Site`) and a Neon PostgreSQL migration.
- **Work Runs** can reuse the existing `AgentTask` model and `/api/tasks` route without a migration.
