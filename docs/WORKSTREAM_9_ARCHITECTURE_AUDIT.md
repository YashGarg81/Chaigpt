# Workstream 9: Tasks & Codex — Read-Only Architecture Audit

## Executive Summary
ChaiGPT already has a user-scoped `AgentTask` persistence model, `features/agents/core/task-engine.ts` (`createTaskWorkspace`, `cancelTaskWorkspace`, `createAgentTaskDb`, `listAgentTasksDb`, `cancelAgentTaskDb`, `requiresHumanApproval`), `/api/tasks` (`GET`, `POST`, `PATCH` with `cancel`, `checkpoint`, `retry`, `resume`, `complete`), `AutomationSchedule` (`/api/automations`), `IntegrationConnection` (`/api/integrations`), and `Workstream7Studio` Work Runs UI. However, **repository selection**, **branch/file inspection**, **structured execution logs**, **Codex-style diff/proposal review**, and **repo-scoped task persistence** are missing.

## Existing Architecture Inventory
- **Tasks & Lifecycle:** `prisma/schema.prisma` (`AgentTask`), `features/agents/core/task-engine.ts`, `app/api/tasks/route.ts` (Clerk auth via `getAuthenticatedUserId()`, rate limit via `enforceApiRateLimit(userId, "tasks")`, Zod validation).
- **Integrations:** `IntegrationConnection` (`github`, `notion`, `linear` with `scopes` and `revokedAt`), `app/api/integrations/route.ts`, `features/integrations/permissions/integration-registry.ts`.
- **UI:** `features/workstream7/components/workstream7-studio.tsx` (Work tab wired to `/api/tasks`).
- **Security:** `requiresHumanApproval()` flags consequential actions (`delete`, `publish`, `deploy`, etc.); no arbitrary shell/repo execution exists.
