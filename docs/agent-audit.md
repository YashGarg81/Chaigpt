# Autonomous Agent Phase 0 Audit

Date: 2026-12-06

## Scope and Stop Point

This is the mandatory Phase 0 audit for the requested autonomous-agent capability. No Phase 1 implementation, migration, dependency installation, deployment, cron activation, or production configuration change was performed. Existing worktree changes were preserved.

## 1. Stack Facts

- Framework: Next.js `^16.4.6` with the App Router (`app/`); React `19.2.4` (`package.json`).
- Runtime/tooling: Bun scripts are present, TypeScript `^5`, ESLint `^9`, Playwright, and Prisma CLI/client `^7.8.0` (`package.json`).
- Database: PostgreSQL through Prisma's generated client and `@prisma/adapter-pg`; `lib/db.ts:1-27` creates one application singleton, while `prisma.config.ts:3-13` selects `DATABASE_URL_UNPOOLED` for CLI operations when set, otherwise `DATABASE_URL`.
- Authentication: Clerk middleware protects app/API routes except explicitly public routes (`proxy.ts:3-20`). `requireUser()` calls Clerk `auth.protect()` and resolves/onboards the database `User` (`features/auth/action/require-user.ts:13-25`).
- LLM: `getChatModel()` uses `@ai-sdk/openai` with Groq for the default model when `GROQ_API_KEY` is configured, otherwise OpenRouter for supported alternate models (`features/ai/utils/model.ts:1-42`).
- Existing commands include `bun run lint`, `bun run build`, `bun run worker:agents`, database/provider verification scripts, and agent Playwright coverage (`package.json`).

## 2. Existing Chat Flow

The current flow is:

```text
Browser conversation UI
  -> POST /api/chat
  -> Clerk auth + requireUser + conversation role/ownership checks
  -> attachment/location/rate/quota validation
  -> Redis conversation lock and PostgreSQL durable generation/message transaction
  -> context assembly and model-message conversion
  -> streamText(getChatModel(), system prompt, getRegisteredChatTools())
  -> streamed assistant persistence, usage/quota settlement, durable generation events
```

Evidence: `app/api/chat/route.ts:1-43`, `app/api/chat/route.ts:145-180`, `app/api/chat/route.ts:386-486`, and `app/api/chat/route.ts:688-825`. `features/ai/actions/chat-store.ts:40-170` performs server-side conversation authorization and transactional message persistence.

## 3. Reusable Agent Infrastructure

| Requested capability | Existing evidence | Assessment |
|---|---|---|
| Structured plan and dependency validation | `features/agents/autonomous/planner.ts:1-86` | Reusable; plan validation, dependencies, limits, approval class, and tool allowlisting already exist. |
| Durable task/step state | `prisma/schema.prisma:109-184` and `features/agents/autonomous/persistence.ts` | Reusable; `AgentTask` and `AgentStep` provide claims, leases, revisions, idempotency, checkpoints, and status. |
| Durable approvals | `prisma/schema.prisma:186-213` and `features/agents/autonomous/approvals.ts` | Reusable; exact action hashing, expiry, ownership, scheduled authorization context, and fenced decisions exist. |
| Canonical worker | `features/agents/autonomous/worker.ts` and `scripts/agent-worker.ts:7-59` | Reusable; one worker path with bounded execution and signal-aware shutdown exists. |
| Tool registry | `features/tools/utils/tool-registry.ts:60-98,190-195` | Reusable and authoritative; do not add a second registry. |
| Scheduled execution | `prisma/schema.prisma:237-285`, `features/automation/scheduler/*`, and `app/api/cron/dispatch-automation-runs/route.ts` | Reusable for database-backed schedule/run claiming; production activation remains a separate gate. |
| Chat linkage and progress | `AgentTask.conversationId`, `AgentTaskEvent`, `ConversationEvent`, and existing agent APIs | Partial. Durable linkage/events exist, but the requested chat-native goal intake, plan-review card, progress UI, and resume UX are not established as a complete path. |
| LLM planning/step calls audit | Existing chat `streamText` path and `AgentTask`/event records | Gap. No dedicated `AgentRun`, `AgentLLMCall`, or `AgentToolCall` model is present in `prisma/schema.prisma`; exact requested per-call audit semantics need design approval. |
| Approval edits | Existing approval routes and exact approval records | Partial. Approve/reject exists; approve-with-edits and its hash/version semantics require confirmation before implementation. |

## 4. Data Model and Migration Impact

Existing models cover `User`, `Conversation`, `Message`, `ConversationGeneration`, `AgentTask`, `AgentStep`, `AgentApproval`, `AgentTaskEvent`, `AutomationSchedule`, and `AutomationRun` (`prisma/schema.prisma:15-64,109-285,382-585`). The requested named `AgentRun`, `AgentToolCall`, and `AgentLLMCall` entities do not exist. Reusing `AgentTask` is possible, but it would not by itself provide a separate per-run/per-call audit boundary.

A schema decision is therefore required before Phase 1: either explicitly map the requested concepts onto existing task/event records, or approve an additive migration. No migration was created or applied in this audit.

## 5. Security and Architectural Risks

- Server identity must remain derived from Clerk and the database user; client-supplied owner, role, approval, or sender fields must not be trusted. Existing controls are in `proxy.ts`, `require-user.ts`, agent routes, persistence, and approval code.
- Tool execution must continue through `getRegisteredChatTools()` and current provider/ownership guards. Sensitive tools must remain approval-gated and never be enabled merely because a model requested them.
- PostgreSQL is the correctness authority for task state, leases, fencing, approvals, and idempotency. Redis is coordination only.
- Agent work can be long-running; Vercel request/cron lifetimes and worker availability must be treated separately. Existing E3 documentation records production worker/cron activation as an explicit gate.
- LLM and tool payloads can contain private user data. Logs/events must remain bounded and sanitized; raw prompts, credentials, lease tokens, and provider responses must not be exposed by new APIs.
- Retry, cancellation, approval expiry, schedule authorization changes, and worker crash recovery require adversarial concurrency tests against PostgreSQL.

## 6. Confirmed Requirements vs Decisions Needed

Confirmed from the supplied task and repository constraints:

- Integrate with the existing chat and agent engine; do not create a parallel chat tool registry.
- Preserve Clerk authorization and server-derived ownership.
- Use the existing registered tools and Ola Maps policy.
- Preserve PostgreSQL authority, fencing, leases, idempotency, approvals, and bounded execution.
- Provide plan validation, durable progress, failure/cancellation handling, and test evidence before acceptance.

Decisions required before Phase 1:

- Whether to reuse `AgentTask`/`AgentStep`/`AgentTaskEvent` or approve new run/call audit models and a migration.
- How a chat request starts an agent: explicit UI mode, command/intention detection, or a dedicated API action.
- Step trigger: existing DB-backed worker polling/dispatcher versus another mechanism. Production cron and worker activation must remain separately authorized.
- Whether schedule-management UI is in scope; engine integration alone is the safer default.
- Whether approve-with-edits is required and the exact semantics for rehashing, revalidation, and audit history.
- Whether a new provider/model or API key is needed. Existing Groq/OpenRouter configuration should be reused unless separately approved.
- Whether a plan is auto-executed after creation or always requires user review for multi-step/sensitive work.

## 7. Proposed Implementation Sequence (Not Started)

1. Approve the data-model mapping and any migration boundary.
2. Define the chat intake contract and authenticated API boundary, reusing `AgentTask` unless a new model is explicitly approved.
3. Connect planner output to the existing validated plan/persistence path and existing sole tool registry.
4. Add chat plan-review/progress/error states using existing conversation/task event linkage, without duplicating message ownership logic.
5. Add or refine approval-with-edits only after its exact action-hash contract is approved.
6. Add focused PostgreSQL concurrency, authorization, retry, cancellation, and provider-failure tests; then run existing regressions.
7. Review deployment, worker, cron, observability, and rollback gates separately. Do not activate them as part of implementation.

## 8. Implementation Progress After Audit Approval

The existing agent API now accepts a goal without a client-supplied step list. The server generates a structured plan through `features/agents/autonomous/llm-planner.ts`, validates it with the existing planner, and persists it through the existing durable-task path. A small provider boundary was added under `features/agents/llm/`, with an OpenAI-compatible adapter backed by the repository's existing model configuration and a deterministic mock for tests. No new package or migration was required.

This does not by itself satisfy the full product definition: dedicated per-call audit tables, complete in-chat live execution cards, approve-with-edits, and full end-to-end provider failure tests remain outstanding.

## 9. Phase 0 Verdict

**PHASE 1 STARTED — FULL PRODUCT ACCEPTANCE REMAINS INCOMPLETE.**

The repository already contains substantial autonomous-agent infrastructure and a durable scheduled execution path. The requested chat-native orchestration and per-call audit boundary are not yet an unambiguous contract. Phase 1 should not begin until the decision items above are answered.

## Evidence Files Inspected

- `package.json`
- `proxy.ts`
- `lib/db.ts`
- `prisma.config.ts`
- `features/auth/action/require-user.ts`
- `app/api/chat/route.ts`
- `features/ai/actions/chat-store.ts`
- `features/ai/utils/model.ts`
- `features/tools/utils/tool-registry.ts`
- `features/agents/autonomous/planner.ts`
- `features/agents/autonomous/persistence.ts`
- `features/agents/autonomous/worker.ts`
- `features/agents/autonomous/approvals.ts`
- `scripts/agent-worker.ts`
- `features/automation/scheduler/automation-manager.ts`
- `features/automation/scheduler/automation-runs.ts`
- `app/api/cron/dispatch-automation-runs/route.ts`
- `prisma/schema.prisma`
- Existing Phase E/F closure reports and autonomous-agent feature/implementation documents under `docs/`
