# Workstream 8: Read-Only Architecture Audit

## 1. Existing Implementation & Reusable Components
- **Integrations:** `IntegrationConnection` (`prisma/schema.prisma:159`), `app/api/integrations/route.ts` (`GET`, `POST`, `DELETE` for `github`, `notion`, `linear` with `scopes` and `revokedAt`), `features/integrations/permissions/integration-registry.ts`, `features/integrations/mcp/mcp-client.ts` (live external MCP transport disabled).
- **Tools:** `getRegisteredChatTools(context)` in `features/tools/utils/tool-registry.ts` (single authoritative tool registry).
- **Chat Runtime & Persistence:** `app/api/chat/route.ts`, `Conversation`, `Message`, `getAuthenticatedUserId()`, `enforceApiRateLimit()`.
- **Dashboard UI:** `features/dashboard/components/dashboard-view.tsx` (tabbed dashboard + `Phase7WorkspacePanel` + `Workstream7Studio`).

## 2. Missing Functionality
- **Custom Assistants:** No `Assistant` or `AssistantVersion` model, CRUD APIs, draft vs immutable published version snapshots, version comparison, or restore-as-new-draft.
- **Permissions & Runtime:** No per-assistant `allowedTools` enforcement in `getRegisteredChatTools()` or `assistantId` selection in `app/api/chat/route.ts`.
- **Dashboard UI:** No Custom Assistants builder, version history, or unified Integration Management UI.

## 3. Database Requirements (Migration Approval Required)
- `Assistant` (owner-scoped `userId`, `name`, `description`, `instructions`, `modelId`, `responseStyle`, `startersJson`, `allowedTools`, `archivedAt`, `publishedVersionId`, `version`).
- `AssistantVersion` (immutable snapshots: `assistantId`, `userId`, `version`, `name`, `description`, `instructions`, `modelId`, `responseStyle`, `startersJson`, `allowedTools`, `createdAt`).

## 4. Security Risks & Mitigations
- Treat all assistant instructions as untrusted data; never execute instructions as code or allow them to override platform security or `allowedTools`.
- Enforce `allowedTools` server-side in `getRegisteredChatTools()` and validate against the registered tool allowlist.
- Enforce `userId` ownership on every assistant/version/integration route.
