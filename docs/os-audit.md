# ChaiGPT Personal AI OS — Phase 0 Audit

Date: 2026-12-06
Status: **Audit complete; Milestone 1 pending approval**

This is a read-only audit. No feature implementation, migration, extension, dependency, auth, or deployment change was made for this milestone.

## 1. Stack Facts

- `package.json` declares Next.js `16.4.6`, React `19.2.4`, TypeScript `^5`, Bun scripts, Prisma `7.8.0`, `@prisma/adapter-pg` `7.8.0`, PostgreSQL, Clerk `7.5.17`, AI SDK `7.0.181`, OpenRouter-compatible AI SDK support, Upstash Redis, local/S3-compatible storage, and `pdfkit`.
- The application uses Next App Router under `app/`. The authenticated shell is `app/(root)/layout.tsx`; conversations are `app/(root)/c/[id]`.
- `lib/db.ts` creates a Prisma 7 client with `PrismaPg` and caches the singleton on `globalThis`. `prisma.config.ts` uses pooled runtime and direct/unpooled migration URLs.
- Neon is configured through `DATABASE_URL` and `DATABASE_URL_UNPOOLED`. `prisma/schema.prisma` has no `Unsupported("vector")` field, vector index, or extension migration. `pgvector` is therefore not enabled by this repository. Enabling it on Neon and adding raw SQL/vector storage requires explicit approval.
- Clerk identity is enforced with `auth.protect()`, `auth()`, and `features/auth/action/require-user.ts`. New routes must follow the same owner-scoped query pattern.
- Verification commands are `bun run lint`, `bunx tsc --noEmit`, `bun run build`, and `bun run test`. E2E uses Playwright separately. The existing test suite is Bun-based and currently excludes Playwright files through the package test script.
- `vercel.json` is the deployment target configuration. Existing Vercel cron routes include quota reconciliation, attachment cleanup, and research processing. Serverless wall-clock limits are not declared in one shared config; route-specific limits must be bounded and verified against the deployed plan.
- File storage uses `lib/storage.ts`, with local and S3-compatible backends. Attachments are stored by non-guessable storage keys and extracted through `features/attachments/utils/extract.ts`.

## 2. Chat System Map

`ChatComposer -> ConversationView/useChat -> POST /api/chat -> Clerk auth -> user/conversation role checks -> rate limit and Redis generation lock -> attachment validation and context assembly -> AI SDK stream -> registered tools -> durable message/event persistence -> streamed UI cards`.

Evidence:

- UI: `features/conversation/components/chat-composer.tsx`, `chat-shell.tsx`, `conversation-view.tsx`, and `chat-messages.tsx`.
- Route and streaming: `app/api/chat/route.ts`, using AI SDK streaming, cancellation, Redis coordination, quota reservation, and durable generation events.
- History and persistence: `features/ai/actions/chat-store.ts`, `features/collaboration/durable-generation.ts`, and `prisma/schema.prisma` models `Conversation`, `Message`, `ConversationBranch`, `ConversationGeneration`, and `ConversationEvent`.
- Context: `features/context/services/context-assembler.ts`, token budgeting helpers, summaries, project instructions, and attachment context.
- System prompt assembly occurs in `app/api/chat/route.ts` from conversation settings, project guidance, intent guidance, location guidance, and assistant instructions.

## 3. Existing Intelligence to Reuse

- Memory: `UserMemory`, `features/context/utils/project-instructions.ts`, context assembly, and account export. There is no typed proposal/confirmation workflow or full memory manager yet.
- Documents: `Document`, `DocumentRevision`, attachment upload/extraction, local/S3 storage, and document APIs. There is no document chunk/embedding/vector retrieval model yet.
- Tools/search: the sole registry is `getRegisteredChatTools()` in `features/tools/utils/tool-registry.ts`; it includes web search and `deep_research`, Tavily, file analysis, maps, finance, and other tools. Do not create another registry.
- Agents: planner, worker, approvals, task/step persistence, leases, fencing, audit calls, and progress UI exist under `features/agents/`. Reuse this infrastructure for OS jobs and approval-gated writes.
- Deep Research: `features/research/` and `/api/research/runs` provide durable runs, source fetching, citation checks, reports, cancellation, PDF export, and cron resume. This is the closest existing workflow substrate.
- LLM abstraction: `features/agents/llm/` provides typed providers, OpenRouter-compatible routing, mocks, retries, and fallback. New roles should extend the existing contract instead of creating a second provider layer.

## 4. Background Work

The repository has three viable mechanisms: persistent agent worker execution through `scripts/agent-worker.ts`, Vercel cron routes, and Next `after()` for short post-response work (`app/api/audio/transcribe/route.ts` is an example). PostgreSQL is the durable authority for resumable state. Redis is coordination only. Long ingestion, embedding, sync, and summarization work should use a persisted job table and bounded cron/worker claims; do not rely on in-memory state or unbounded `after()` work.

## 5. Reuse Versus New Tables

| Capability | Reuse | Likely new persistence |
|---|---|---|
| Projects/workspaces | `ConversationFolder`, `Workspace`, owner/membership helpers | `Project` or an approved extension of folders with explicit migration |
| Project summaries/activity | Conversation events and agent events | `ProjectSummary`, append-only `ActivityEvent` |
| Typed memory | `UserMemory` and source conversations | `MemoryItem` history, confidence, provenance, expiry, supersession |
| Session summaries | Conversation summaries/context assembler | `SessionSummary` linked to project and source events |
| Documents | `Document`, `DocumentRevision`, attachments, storage | `DocumentChunk`, embedding metadata, ingestion jobs |
| Vector retrieval | No current pgvector model/extension | pgvector extension plus raw SQL/`Unsupported` column and indexes |
| Tasks | Existing `AgentTask`/`AgentStep` for agent work | User-facing `Task` or carefully separated task contract |
| Connectors | Existing GitHub OAuth/integration and encrypted credential models; MCP client | Generic `Connector`, resources, sync runs, or adapter relations |
| Background work | Agent leases and cron | Generic idempotent `Job` table if not mapped to agent steps |
| Context trace | Existing generation/tool audit | `ContextTrace` for used memory/document/task sources |
| Approvals | Existing `AgentApproval` exact-hash flow | Reuse or generalize only after compatibility audit |

## 6. Conflicts and Risks

- Adding a second project, task, tool registry, LLM router, or job runner would fragment existing authority. The existing registries and worker must remain canonical.
- A `Project` model has semantic overlap with `ConversationFolder`; the first milestone must choose whether to migrate folders or introduce a separate project entity.
- Vector search cannot be added safely by Prisma schema text alone; Neon extension availability and raw SQL/index migration need explicit approval.
- Document and connector contents are untrusted data. Prompt injection must be blocked in code, and memory/task writes must require confirmation.
- Connector OAuth tokens must remain encrypted server-side, with PKCE/state, minimal scopes, refresh/revoke, and no client/log exposure.
- Serverless limits make ingestion, embeddings, and connector sync unsuitable for one request. Job claims need leases, idempotency, retries, cancellation, and bounded cron/worker execution.
- Existing chat has shared-conversation, attachment, quota, cancellation, and branch semantics. New context must be feature-flagged and absent when OS mode is unused.
- Existing account export/delete paths must be extended atomically for new project, memory, document, task, connector, job, and trace records.

## 7. Decisions Needed

1. Project model: reuse/upgrade `ConversationFolder`, or add a separate `Project` table.
2. Background mechanism for OS jobs: extend the existing agent worker, use the already configured cron route, or authorize a dedicated queue.
3. Vector retrieval: approve enabling Neon `pgvector`, and select an embedding provider/model and dimension.
4. First connector shortlist: recommended first pair is GitHub plus Google Drive/Docs; OAuth credentials and scopes are required.
5. Document storage policy: keep extracted text/chunks in PostgreSQL, or use existing object storage for large content.
6. Notification policy: use in-app reminders only initially, or approve email/push infrastructure.

## Milestone Plan (Pending Approval)

1. **Foundation:** settle project model, add feature flags/config, implement project APIs/UI shell, activity events, context-builder contracts, and architecture documentation.
2. **Memory:** typed memory proposals, secret detection, confirmation UI, dedupe/supersession, manager, export/delete, and used-context trace.
3. **Documents:** ingestion jobs, parser/chunker, approved embedding/vector strategy, hybrid retrieval, citations, and source viewer.
4. **Tasks:** user task model/views, natural-language commands, suggestions with confirmation, due-date timezone handling, and in-app reminders.
5. **Resume:** incremental project/session summaries, resume digest, project disambiguation, Today view, and source links/actions.
6. **Connectors:** generic connector contract, OAuth security, approved connectors, sync jobs, untrusted-data boundaries, and approval-gated writes.
7. **Hardening:** security/evaluation suite, performance, deletion/export verification, documentation, and regression validation.

Each milestone should be implemented in small changes and gated by typecheck, lint, focused tests, and review before the next milestone. Existing chat remains unchanged when the OS feature flag is off.

## Files Inspected

- `package.json`, `bun.lock`, `.env.example`, `vercel.json`
- `prisma/schema.prisma`, `prisma.config.ts`, `lib/db.ts`, `lib/storage.ts`
- `proxy.ts`, `features/auth/action/require-user.ts`
- `app/api/chat/route.ts`, `features/conversation/components/*`, `features/ai/actions/chat-store.ts`
- `features/context/services/context-assembler.ts`, `features/context/utils/*`
- `features/attachments/*`, `features/realtime/providers/tavily.ts`, `features/search/*`
- `features/agents/*`, `scripts/agent-worker.ts`, `scripts/agent/resume.ts`
- `features/research/*`, `app/api/research/*`, `app/api/cron/research/route.ts`
- `app/api/integrations/*`, `features/integrations/*`, `app/api/account/export/route.ts`
- `README.md`, `docs/research-audit.md`, and prior phase closure/readiness reports

## Verdict

**SPECIFICATION FOUND — MILESTONE 1 BLOCKED PENDING THE SIX DESIGN APPROVALS ABOVE.**

