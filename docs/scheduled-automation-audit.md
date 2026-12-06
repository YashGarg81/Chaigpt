# Scheduled Automation Audit

## Ten-Line Summary

1. The app is Next.js App Router + React 19 + TypeScript + Bun + Prisma 7/PostgreSQL/Neon.
2. `/scheduled` uses `features/automation/components/scheduled-view.tsx` and currently edits saved configurations only.
3. The existing API is `/api/automations`, not the requested `/api/schedules` contract.
4. `AutomationSchedule` and `AutomationRun` already exist, including durable occurrence uniqueness, leases, authorization revisions, and fencing.
5. `dispatchDueAutomationRuns()` already exists and creates/plans/claims/materializes autonomous-agent runs.
6. A protected cron route `/api/cron/dispatch-automation-runs` already calls that dispatcher.
7. There is no complete scheduler heartbeat, notification model, schedule run-history API, or run-now API in the inspected path.
8. Existing worker shutdown/runtime infrastructure belongs to autonomous agents, not schedule dispatch.
9. The current UI explicitly says scheduled records do not execute; this is now stale relative to the backend foundations.
10. Implementation must extend the existing E1/E2 fenced run architecture rather than create a second worker or task path.

## Existing Data And Execution

`AutomationSchedule` already contains user ownership, cron string, timezone, enabled/authorization state, objective, revision, and authorization revision. `AutomationRun` contains occurrence key/time, status, attempts, lease/claim owner, execution revision, authorization revision, task linkage, errors, and timestamps. The unique schedule/occurrence key is the primary duplicate-slot protection.

`features/automation/scheduler/automation-runs.ts` provides:

- `ensureAutomationRun()` for durable occurrence uniqueness.
- `claimAutomationRun()` for owner/revision/authorization/lease fencing.
- `materializeAutomationRun()` for fenced durable AgentTask linkage.
- Retry, terminal completion, recovery, reconciliation, and `dispatchDueAutomationRuns()`.

`app/api/cron/dispatch-automation-runs/route.ts` invokes the dispatcher with `buildScheduledPlan` and a generated worker ID. The route's authorization and deployment invocation policy need to be audited before production activation.

## Current Gaps

- Schedule records expose no `prompt`, model, output mode, target chat, next-run, last-run, lock, failure-count, start/end, or pause-after-five fields required by the new contract. The current `objective` can be the initial prompt candidate, but the semantics need approval.
- No schedule-run history endpoint or notification persistence was found for this feature.
- No scheduler heartbeat endpoint was found.
- Dispatcher currently scans enabled schedules and checks whether the current instant matches a cron occurrence; it does not yet implement the requested next-run calculation, bounded one-slot catch-up, or atomic schedule claiming contract.
- The UI has no prompt field, model/output selection, preview, run-now, health strip, run history, or notification bell.
- `croner`/`cron-parser` is not present in the inspected package dependencies. Adding one requires dependency approval under the brief; hand-rolled cron math is not acceptable.
- Existing autonomous worker execution is the canonical execution path. Creating a second LLM executor would violate the existing architecture.
- Notification preferences and delivery are not currently established for schedules.

## Security And Reliability Risks

- Any run-now route must be user-scoped, rate-limited, and idempotent.
- Schedule claims must be PostgreSQL-authoritative and fenced by schedule revision, authorization revision, execution revision, and lease owner.
- Missed occurrences must not create an unbounded backlog.
- Stale worker completion must never overwrite a reclaimed run.
- Error messages and prompts must not be written to logs or exposed unsafely.
- Cron invocation must remain protected by a secret or deployment-controlled authorization mechanism.
- Notifications must be scoped to `userId`; public or cross-user schedule reads are forbidden.

## Proposed Implementation Order

1. Approve the schema mapping: extend `AutomationSchedule`/`AutomationRun` or introduce the exact new schedule-run/notification models.
2. Add a timezone-aware cron dependency and pure schedule math with DST, minimum frequency, preview, pause/resume, and catch-up tests.
3. Add the migration and generate Prisma client; do not apply it until separately authorized if required by project policy.
4. Extend the dispatcher with atomic due claims, bounded recovery, next-run advancement, timeout/retry/auto-pause, and notifications while reusing canonical agent execution.
5. Add protected APIs: schedules, preview, run-now, history, health, notifications, and read-state updates.
6. Replace the stale `/scheduled` banner with health, prompt/model/output controls, previews, run history, and accessible states.
7. Add unit, database integration, concurrency, worker/cron, notification, and Playwright coverage.
8. Document local worker/cron operation and keep production activation separate.

## Approval Decisions Needed

- Is `AutomationSchedule.objective` the schedule prompt, or should a separate `prompt` field be added?
- Should scheduled work continue to materialize autonomous AgentTasks, or create direct chat responses for `new_chat`/`append_to_chat` output modes?
- Is adding a cron dependency approved?
- Is a schema migration approved for schedule fields, notifications, and heartbeat?
- Which execution mode is authorized in this environment: protected external cron or a separate long-running worker?
- What notification preference defaults and delivery channels are required?

**Verdict: BLOCKED FOR IMPLEMENTATION until the execution/output-mode and schema decisions are approved.**
