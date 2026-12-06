# Autonomous AI Agents implementation plan

## Phase A output / decisions

Phase A delivered audit + feature matrix + phased plan + additive migration proposal only. Shared engine, workspace, chat agent mode, runtime persistence, approvals, provider use, scheduling and UI are **not implemented**. Reuse current chat/tool/provider/lock/event/cancellation/ownership code. No new provider/API key/dependency. Phase B starts only after review.

## Phase B — shared engine foundations (tests first)

1. Confirm current schema + actual applied migration parity; review proposal; **separate explicit migration approval and safe isolated QA target**. No production target. Preserve data; additive; inspect SQL; backup; rollback; do not reset. Existing Stage 3 ledger must be reconciled, not duplicated.
2. Add shared `AutonomousAgentEngine` service + pure planner/graph/outcome validation; task intake schema; registered-tool adapter wrapping `getRegisteredChatTools` + `executeWithProviderGuard`; no UI-only path.
3. Implement durable task/step/approval/event/checkpoint store; transactional state + sequence; ownership; idempotency; active execution lease/fencing; Redis cancellation reuse; per-user caps; correct provider cancellation defect in `invokeTool`.
4. Bound max steps, total/per-step/per-tool duration, retries/backoff, `maxReplans`, tool set, output size; detect cycles; explicit blocked/failed/paused/cancelled/uncertain states.
5. Require durable approval for sensitive exact actions before execution; recheck membership/permissions/auth; stable canonical payload hash; no blanket approval; no non-idempotent retry after uncertainty.
6. Add APIs under `/api/agents` (or `/api/tasks` if reusing `AgentTask`, decide once) calling engine; list/get/create/plan approve/reject/pause/resume/cancel/events; no second task model.

## Phase C — real execution + events

- Implement planning -> ready -> approval -> execute -> validate -> checkpoint -> next -> replan/final.
- Safe pause/cancel/resume; transient recovery; stale lease; interrupted reconciliation; no false completion.
- Emit `task.created`, `plan.ready`, `step.started`, `tool.started`, `tool.completed`, `approval.required`, `approval.resolved`, `step.completed`, `step.failed`, `replanned`, `task.paused/resumed/cancelled/completed/failed`, `generation.*` as real existing events. Prefer current naming where compatible; no simulated progress.
- Reuse `ConversationEvent` for conversation visibility + existing `POST /api/chat` streaming; keep owner agent event store; reauth every read.
- Ensure `message.created` + assistant final event + agent terminal event ordering; dedup/replay; no duplicate assistant message.

## Phase D — conversation integration

- Add agent invocation to existing `chat-composer`/conversation flow; use original `conversationId`, no fork.
- Pass `taskId`, `conversationId`, `clientMessageId`, `initiatedByUserId` server-derived; sender attribution remains server `user.id`, assistant null.
- Reuse `POST /api/chat`, `GET messages`, SSE; propagate cancellation; show same engine plan/approvals/progress to current authorized members.
- VIEWER/nonmember cannot invoke, approve, pause, cancel or resume; current role rechecked. Shared participants never see owner-private context. Owner-only agent records remain owner-only.
- Conversation agent events do not expose system prompts/credentials/private memory/project/unrelated conversations.

## Phase E — dedicated workspace

Reuse app shell and design system. `/agents`: create; plan review; filters; subtasks; current step; timeline; tool results; approvals; pause/resume/cancel; safe retry; history; final report/errors. No copied branding/artwork. Conversation and workspace consume identical APIs/events. `Phase7WorkspacePanel` tasks tab either links/uses same engine, never separate engine. Existing Workstream 9 proposal UI remains proposal-only unless connected to same engine.

## Phase F — scheduling optional

Only after engine/real PostgreSQL tests: adapt existing `AutomationSchedule` to enqueue same engine; owner/permissions rechecked; idempotent schedule key; no automatic sensitive action; no parallel worker. Separate approval.

## Security and recovery invariants

- Clerk user + DB role/current membership every operation; `getRegisteredChatTools` actual authorization; no client role/owner/sender.
- No owner hidden prompts/memory/projects/credentials/private attachments/unrelated data in shared agent context; redact secrets; minimal events.
- Read-only vs reversible vs sensitive classification; exact approval binding; no sensitive call after approval parameter/auth change; explicit approval cannot be injected by content/tool output.
- PostgreSQL uniqueness/transactions are durable authority; Redis only coordinate; ownership-checked lock release; bounded TTL; stale writer rejected; no duplicate generation/message/event.
- Never blindly repeat non-idempotent action; uncertain result -> `BLOCKED` + reconciliation; partial history preserved; no stale overwrite; quota settlement/release on all terminal paths; no provider call after cancel.
- Persist checkpoint before side effect + attempt/result marker after; safe restart; no infinite retry/replanning; failure does not equal tool response.

## Test and browser acceptance

**Mocked:** planner validity; acyclic dependencies; output/success checks; tool allowlist/schema; auth/membership; no private context; approval exact binding/invalidation; state machine; idempotency P2002; retry classification; no non-idempotent retry; cancellation races; checkpoint; event ordering/dedup/replay; bounds; quota; secret redaction; no duplicate assistant. Separate mocked PostgreSQL from real tests.

**Real PostgreSQL + Redis:** concurrent intake/execution; event sequence under writers; reconnect; stale lease; restart; cancellation/completion race; quota; ownership; no duplicate message; no leaks. **Real provider + HTTP:** authenticated two-account OWNER/EDITOR/VIEWER/nonmember; real streaming abort; tool timeout; provider failure; approval; no production/live external action; use safe mock provider/tool. **Browser:** `/agents`, conversation, responsive/keyboard/accessibility; plan/filter/timeline/approvals/controls/history/report; live SSE reconnect; no placeholders; no private data; no duplicate UI events; no external actions. No production QA.

## Phase A restrictions / approvals

No app/schema/migration/db changes; no provider/credentials/dependency; no live actions; no commits/pushes/deploy. Decisions requiring approval are listed in audit + migration proposal: safe migration target + schema; engine/task API naming; roles/approver; provider use/tools; external actions; retention; production later. Next sequence: review audit + proposal, then Phase B mocked tests + schema approval. Do not start Phase B automatically.
