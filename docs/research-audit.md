# Deep Research Mode - Phase 0 Audit

Date: 2026-12-06

## Scope and verdict

This is a read-only Phase 0 audit. No implementation, schema, migration, dependency, or configuration changes were made by this audit. The repository already contains a small `deep_research` chat tool and PDF helper, but it does not yet contain the durable multi-step research product described in the request.

The requested Phase 1 design cannot be started without approval for the search provider, PDF approach/dependency, persistence migration, and step-trigger mechanism. Existing chat behavior should remain unchanged when the research tool is not selected.

## 1. Stack facts

- Next.js `16.4.6`, React `19.2.4`, TypeScript `^5`, Bun scripts, Prisma `7.8.0`, and PostgreSQL via `@prisma/adapter-pg` are declared in `package.json`.
- The application uses the App Router under `app/`; the authenticated shell is `app/(root)/layout.tsx` and conversation pages are under `app/(root)/c/[id]`.
- `lib/db.ts` creates a Prisma 7 `PrismaClient` with `PrismaPg` and caches one client on `globalThis` during development. `prisma.config.ts` separates pooled runtime and unpooled migration URLs.
- Clerk is the identity provider. Server routes use `auth()`/`auth.protect()` and database ownership is resolved through `features/auth/action/require-user.ts`.
- `app/api/chat/route.ts` is the primary streaming chat route. It validates the request, checks rate limits and conversation permissions, builds context, calls the AI SDK stream, and persists messages/events.
- `features/ai/utils/model.ts` is the current model adapter. It uses `@ai-sdk/openai` against OpenRouter and a Groq-compatible endpoint for the configured default model. Existing autonomous-agent code also provides an LLM router in `features/agents/llm/`.
- `features/realtime/providers/tavily.ts` is the existing server-side web-search adapter. `features/tools/utils/tool-registry.ts` is the sole registered chat-tool registry.
- `bun run lint`, `bunx tsc --noEmit`, `bun run build`, and `bun test __tests__` are the repository verification conventions. E2E tests use Playwright separately.
- `vercel.json` is present and the project has Vercel-oriented configuration. No persistent research worker or approved durable trigger is defined by this audit. Vercel/serverless wall-clock limits must be confirmed against the deployment plan before choosing execution architecture.

## 2. Chat system map

`Chat composer -> conversation client state -> POST /api/chat -> Clerk auth -> conversation role/ownership -> rate limit and Redis generation lock -> context assembly -> AI SDK stream with registered tools -> durable generation/message persistence -> streamed UI/tool cards`.

Relevant evidence:

- UI: `features/conversation/components/chat-composer.tsx`, `chat-shell.tsx`, `conversation-view.tsx`, and `rich-response-cards.tsx`.
- Route and streaming: `app/api/chat/route.ts`, using `streamText`, `createUIMessageStreamResponse`, and the existing cancellation/lock machinery.
- History/context: `features/ai/actions/chat-store.ts` and `features/context/services/context-assembler.ts`.
- Persistence: `prisma/schema.prisma` models `Conversation`, `Message`, branches, generations, events, and attachments.
- Existing web research: `features/realtime/providers/tavily.ts`, the registered `deep_research` tool, and `features/research/planning/deep-research.ts`.

The current `runDeepResearch()` performs one Tavily search, deduplicates the returned result set through the existing adapter, creates a lightweight summary/comparison object, and returns it to the tool-card path. It does not fetch and extract pages, persist a run/report, perform claim-level verification, or resume across invocations.

## 3. Existing LLM and reusable infrastructure

- Reuse `features/agents/llm/types.ts`, `router.ts`, `openrouter.ts`, `mock.ts`, and `features/agents/autonomous/llm-planner.ts` for provider routing, typed failures, mock tests, retries, and structured output. Do not create a second provider registry.
- Reuse PostgreSQL-backed `AgentTask`, `AgentStep`, `AgentApproval`, `AgentTaskEvent`, `AgentLLMCall`, and `AgentToolCall` plus `features/agents/autonomous/worker.ts` and persistence/fencing helpers if research is implemented as an agent workflow.
- Reuse existing cancellation, rate limiting, Redis coordination, storage abstraction, and authenticated route conventions.
- Existing PDF support includes `pdfkit`, `pdf-parse`, and `features/research/utils/research-pdf.ts`; the current helper is not yet a complete persisted-report export pipeline.

## 4. Requirement reuse versus new persistence

| Requirement | Existing reusable surface | Gap / likely new persistence |
|---|---|---|
| Research run lifecycle and resume | Agent task/step worker and PostgreSQL fencing | Research-specific run/step state or a clearly approved mapping |
| Sources and fetched content | Tavily result type, storage abstraction, SSRF-safe HTTP utilities | `ResearchSource` and content/cache metadata |
| Findings and claim groups | No durable equivalent found | `ResearchFinding`, `ResearchClaimGroup` |
| Report versions/citations | Existing message persistence and PDF helper | `ResearchReport` with structured citation links |
| LLM usage | `AgentLLMCall` | Research role/run linkage may require schema extension |
| User ownership/history | Clerk, `requireUser`, conversations | Research run/report ownership and history routes |
| PDF export | `pdfkit` and existing export route pattern | Owner-scoped persisted-report export route and link annotations |
| Progress/cancel | Agent events, polling/UI patterns, cancellation keys | Research-specific progress projection and cancel endpoint |

Any new Prisma model or relation requires separate migration approval under the supplied request.

## 5. Conflicts and risks

- The existing `deep_research` tool is synchronous and single-pass; using it as the final product would violate the resumability, multi-source fetch, citation-verification, and budget requirements.
- Serverless request limits make a minutes-long pipeline unsafe in one route invocation. A durable step trigger must be selected and authorized before implementation.
- Search result snippets are not fetched evidence. Reports must not cite a URL unless the source was actually returned/fetched and its excerpt was retained.
- SSRF protection must cover redirects and DNS rebinding, not only the initial URL. Web content must be treated as untrusted evidence to prevent prompt injection.
- New PDF behavior must preserve current chat bundles and deployment compatibility. `pdfkit` is already installed, but clickable annotations, pagination, tables, and non-Latin font handling need explicit tests.
- New routes and pages must enforce Clerk identity and owner-scoped Prisma predicates. Shared conversation roles do not automatically grant access to a private research run.
- Existing tool registration must remain centralized in `getRegisteredChatTools()`.

## 6. Decisions needed before Phase 1

1. Approve a search provider strategy: wrap the existing Tavily adapter first, or authorize additional adapters and their keys. Tavily is the least disruptive default, but its current API/limits should be verified before coding.
2. Approve a durable trigger: extend the existing agent worker/step mechanism, or authorize a separate cron/queue trigger. No approved research-specific trigger is currently present.
3. Approve the required Prisma schema/migration for research runs, sources, findings, claims, reports, steps, and usage linkage.
4. Approve the PDF approach. The existing `pdfkit` dependency is the lowest-change option; no new library is necessary unless the required layout/link behavior cannot be met with it.
5. Confirm whether uploaded documents and user-provided URLs are in the first release or a later scope.

## 7. Proposed implementation plan (awaiting approval)

1. Define typed research config, depth budgets, ownership contracts, and Zod schemas without changing the off-path chat flow.
2. Add approved persistence models/migration and a workflow adapter over the existing PostgreSQL-backed task/step worker.
3. Wrap Tavily behind a `SearchProvider`, then add URL normalization, SSRF-safe fetch/extraction, cache, source-quality scoring, and prompt-injection boundaries.
4. Implement bounded search/fetch/analyze/compare/synthesize/verify steps with retries, cancellation, partial completion, and durable progress.
5. Add owner-scoped API routes, history/detail/cancel/report endpoints, chat toggle/depth UI, progress/report viewer, and Markdown/PDF export.
6. Add mocked unit, pipeline, security, auth, PDF, cancellation, resume, and chat-regression tests; then run typecheck, lint, build, and the full test suite.

Phase 1 must not begin until the user approves the provider, trigger, migration, and PDF decisions above.

## Files inspected

- `package.json`, `bun.lock`, `prisma/schema.prisma`, `prisma.config.ts`, `.env.example`, `vercel.json`
- `app/api/chat/route.ts`, `app/api/research/export/pdf/route.ts`, `app/(root)/layout.tsx`, `app/(root)/c/[id]/page.tsx`
- `features/ai/actions/chat-store.ts`, `features/ai/utils/model.ts`, `features/context/services/context-assembler.ts`
- `features/realtime/providers/tavily.ts`, `features/realtime/types.ts`, `features/tools/utils/tool-registry.ts`
- `features/research/planning/deep-research.ts`, `features/research/utils/research-pdf.ts`
- `features/agents/llm/*`, `features/agents/autonomous/*`, `features/agents/api.ts`
- `features/auth/action/require-user.ts`, `lib/db.ts`, `lib/env.ts`, `lib/rate-limit.ts`, `lib/storage.ts`
- `README.md`, `docs/CHAIGPT_PHASE_E3_FINAL_CLOSURE_REPORT.md`, and related phase/audit documentation

## Final audit status

**SPECIFICATION FOUND; PHASE 1 BLOCKED PENDING EXPLICIT DESIGN APPROVALS.**

