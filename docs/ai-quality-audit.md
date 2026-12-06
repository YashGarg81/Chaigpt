# ChaiGPT AI Quality Audit

**Phase:** 0 audit and baseline only. No prompt, model, routing, API, schema, or behavior changes were made for this audit.

## Stack And Runtime

- Next.js `^16.4.6` App Router, React `19.2.4`, TypeScript `^5`, Bun scripts, Prisma `^7.8.0`, PostgreSQL/Neon, Clerk `^7.5.17`, and AI SDK `^7.0.181`.
- Provider layer: OpenRouter through the repository's AI/model utilities. Provider policy and model routing are centralized under `features/ai` and `features/tools`.
- Styling and UI are Tailwind v4 plus local shadcn-style primitives. This audit does not modify the active Monsoon Workshop UI work.
- Tests: Bun tests under `__tests__`; Playwright is configured under `e2e`.
- Rate limiting: `lib/rate-limit.ts` and API-specific checks. Chat currently applies a per-user rate limit in `app/api/chat/route.ts`.
- Deployment metadata includes `vercel.json`; deployment configuration was not changed.

## Request Path

1. `ChatComposer` collects text, attachments, location consent, Think/deep-research mode, and abort/stop state.
2. `ConversationView` sends the request through AI SDK transport to `/api/chat` and maintains streaming UI state.
3. `app/api/chat/route.ts` authenticates with Clerk, validates the conversation and role, checks request shape and rate limits, validates attachments, and acquires the Redis coordination lock.
4. The route loads the conversation branch and history, assembles project instructions, memory/retrieval context, summaries, attachments, and registered tools through `features/context/services/context-assembler.ts`.
5. Model context is resolved by `features/context/services/model-context.ts`; the route checks the input budget before calling the provider.
6. A system prompt is built in the route plus context assembler, then `streamText` is called with tools, output limits, an abort signal, and a 90-second request timeout.
7. AI SDK stream events are converted into UI messages. Completion callbacks persist user/assistant messages, usage, generation state, summaries, memory, title updates, and lock cleanup using bounded Prisma transactions.
8. `ChatMessages` and Streamdown-based components render markdown, code, math, Mermaid, tool cards, citations, attachments, and message actions.

## Current AI Behavior

### Prompt sources

- Base identity appears in `features/context/services/context-assembler.ts` and a fallback identity appears in `app/api/chat/route.ts`.
- The route adds project guidance, detected realtime intent guidance, location guidance, and an explicit untrusted-tool-output warning.
- Titles use a separate prompt in `features/ai/utils/title.ts` with an eight-second abort and deterministic fallback.
- Rolling summaries use `features/context/utils/summarization.ts`, structured JSON output, an eight-second abort, and extractive fallback.
- No single versioned prompt package currently owns all identity, tone, formatting, honesty, tool, safety, and context instructions.

### Context and memory

- `features/context/services/context-assembler.ts` uses explicit budgets for system text, recent turns, summary, retrieval, attachments, and current input.
- Older context can be summarized and stored; extractive fallback preserves operation when LLM summarization fails.
- Prompt-injection framing and sanitization helpers exist in `features/context/utils/security.ts`.
- Context overflow returns `CONTEXT_FULL` before provider execution; the UI supports continuing with a summarized conversation.

### Models, tools, and modes

- Supported chat models and defaults are defined in `features/conversation/utils/chat-controls.ts` and user preferences.
- Tools are provided by the sole `getRegisteredChatTools()` registry. Realtime intent routing selects relevant tools; tool output is framed as untrusted.
- Deep Research, autonomous agents, documents, memory, maps, attachments, voice, and coding/workstream features exist in separate feature modules and APIs.
- Think/deep-research mode is currently a UI toggle; the exact behavior and model/task routing should be measured before changing it.
- Date/time questions are not guaranteed to invoke a time-aware tool. The supplied screenshot demonstrates a concrete defect: the assistant gave a stale date and claimed no real-time clock. This must be fixed through an authorized routing/tool behavior change, not by hard-coding a date in the prompt.

### Reliability

- Chat uses Redis locks with bounded lease behavior, generation records, abort handling, a 90-second upstream timeout, and bounded Prisma transaction options.
- Context resolution and title/summary generation have bounded network timeouts and fallbacks.
- Provider error classification, retries, fallback routing, and cost-aware model selection are incomplete or not centrally measurable.
- Streaming persistence is performed in completion callbacks; the route contains recovery and lock-release handling, but a full interrupted-stream evaluation is not yet documented.

## Defects And Risks

1. **High — basic date/time accuracy:** a current-date/time request can receive a stale date and an incorrect “no clock” disclaimer. Evidence: supplied UI screenshot; routing/tool inventory should be covered by a regression case before fixing.
2. **High — prompt fragmentation:** base identity and behavior rules are duplicated between the route and context assembler. This creates version drift and makes evaluation attribution difficult.
3. **High — no quality baseline:** no 150-case versioned eval dataset, judge reliability report, latency/cost report, or CI quality gate was found.
4. **Medium — routing evidence gap:** model routing exists, but task-category quality/cost/latency tradeoffs are not measured in a repeatable report.
5. **Medium — structured-output coverage:** titles and summaries have structured/fallback behavior, but all parsed AI outputs and tool decisions need an inventory and schema-validation audit.
6. **Medium — observability gap:** request IDs, hashed user IDs, model, token, latency, cost, and outcome need a documented redacted event schema and summary tool.
7. **Medium — feedback gap:** message actions exist, but a complete persisted thumbs-up/down feedback loop tied to prompt/model version was not established by this audit.
8. **Medium — interruption evidence:** cancellation and timeout tests exist, but partial persistence, reconnect, and duplicate-chunk evidence should be expanded.
9. **Low — UI message quality:** screenshot evidence shows the response correctly communicates uncertainty poorly for a time-sensitive question; the issue is behavior/routing, not only copy.

## Baseline Status

The required AI baseline harness and 150-case dataset were not created because this phase explicitly forbids behavior changes and the brief requires approval after the audit. Existing repository tests are regression tests, not a quality baseline: they do not provide category scores, TTFT, total latency, cost per conversation, judge agreement, or provider error rate.

Required baseline artifacts after approval:

- `evals/ai-quality.jsonl` with at least 150 cases.
- `scripts/ai-eval/` with smoke/full/subset/model selection and deterministic checks.
- `docs/ai-quality-baseline.md` with scores, latency, usage, cost, and errors.

## Improvement Plan

1. Evaluation harness: build the smoke/full dataset and safe mock/provider adapters; prove baseline before behavior changes.
2. Prompt contract: centralize and version system prompts, preserving untrusted-data boundaries and current tool registry.
3. Basic factual routing: add a measured date/time intent path using an existing safe time source or tool; add current-date/time regression cases.
4. Task routing and fallback: classify simple, factual, coding, creative, research, and high-stakes requests; validate quality/cost/latency before enabling.
5. Streaming/reliability: expand cancellation, partial persistence, retry, fallback, context overflow, and duplicate-chunk tests.
6. Observability and feedback: add redacted metrics and versioned feedback signals without storing raw content by default.
7. Product polish: improve grounded answers, citations, basic-question handling, error copy, and accessibility only after behavior metrics are available.

## Approval Gates And Constraints

- No behavior, prompt, model, provider, default model, auth, deployment, schema, or dependency changes were made in Phase 0.
- No paid moderation or observability service is assumed.
- PostgreSQL remains authoritative for durable state; existing tool registry remains sole registry.
- Any migration requires separate approval.
- The date/time defect must be fixed through a measured, safe capability path; do not claim the model can know wall-clock time without a verified source.
- Full eval execution may require authorized provider credentials and a budget cap; credentials must not be committed or printed.

## Next Approval Required

Approve creation of the evaluation harness and baseline dataset, and confirm whether an existing time source/tool may be used for current date/time requests. After that approval, behavior changes can be implemented behind a measurable, reversible configuration.
