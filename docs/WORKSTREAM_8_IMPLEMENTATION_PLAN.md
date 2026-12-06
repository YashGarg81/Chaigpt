# Workstream 8: Implementation Plan

1. **Stage 0 (Complete):** Read-only architecture audit (`docs/WORKSTREAM_8_ARCHITECTURE_AUDIT.md`).
2. **Schema & Migration (Pending Approval):** Add `Assistant` and `AssistantVersion` to `prisma/schema.prisma` and apply `workstream8_custom_assistants` via `bunx prisma migrate deploy`.
3. **Stage 1–2 (APIs & Versioning):** `app/api/assistants/route.ts`, `app/api/assistants/[id]/route.ts`, `app/api/assistants/[id]/versions/route.ts` (Zod validation, rate limiting, draft vs immutable published snapshots, duplicate, archive/restore, delete, compare, restore-as-draft).
4. **Stage 3–4 (Permissions & Runtime):** Extend `getRegisteredChatTools()` with `allowedTools` allowlist filtering; integrate optional `assistantId` into `app/api/chat/route.ts` using published snapshot instructions/model/tools.
5. **Stage 5–6 (Integrations & Dashboard UI):** `Workstream8Studio` in `features/workstream8/components/workstream8-studio.tsx` integrated into `dashboard-view.tsx` (My Assistants, Create/Editor, Preview, Tool Permissions, Version History, Published/Archived, Integration Management).
6. **Stage 8–10 (Tests, Browser QA & Gates):** `__tests__/workstream8-assistants-integrations.test.ts`, authenticated browser QA, full regression gates, and final documentation.
