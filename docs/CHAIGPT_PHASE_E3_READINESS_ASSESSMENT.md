# ChaiGPT Phase E3 — Deployment, Runtime and Production-Readiness Assessment

**Repository:** `D:\Personal projects\chai-gpt-build-master`  
**Assessment scope:** read-only deployment and operational-readiness audit  
**Production activation:** not performed

## Final Decision

**E3 READINESS PLAN COMPLETE** — the current architecture, operational risks, monitoring requirements, recovery behavior, capacity recommendations, and production activation gates are documented. Production readiness is not granted; the activation checklist remains a separate authorization decision.

## Evidence Reviewed

- `package.json`: Next.js/Bun commands, `worker:agents`, and no persistent-worker deployment command.
- `vercel.json`: Vercel deployment metadata and two existing cron jobs.
- `app/api/cron/dispatch-automation-runs/route.ts`: bearer-protected dispatcher endpoint, batch size 50.
- `features/automation/scheduler/automation-runs.ts`: occurrence uniqueness, claims, leases, retry/backoff, materialization recovery, and terminal repair.
- `features/agents/autonomous/worker.ts`: canonical task worker and polling loop.
- `scripts/agent-worker.ts`: worker process entrypoint, signal handling, and Prisma disconnect.
- `lib/db.ts` and `prisma.config.ts`: Prisma 7 PostgreSQL adapter and pooled/unpooled URL separation.
- `prisma/schema.prisma`: task, step, approval, event, schedule, and run leases/revisions.
- E1/E2 QA matrix: 63 tests passed, 0 failed, 211 assertions against QA PostgreSQL in the latest reported run.

## A. Current Architecture Map

```text
User / Clerk
    |
    v
Next.js App Router on Vercel
    |-- authenticated application/API routes
    |-- /api/cron/dispatch-automation-runs
    |       `-- CRON_SECRET bearer check
    |       `-- PostgreSQL schedule/run claim and task materialization
    |
    `-- PostgreSQL/Neon via PrismaPg
            |-- AutomationSchedule / AutomationRun
            |-- AgentTask / AgentStep / AgentApproval / AgentTaskEvent
            |-- leases, revisions, idempotency, fencing

Separate persistent runtime required:
Bun scripts/agent-worker.ts
    `-- canonical worker -> registered tools -> external providers
```

The dispatcher creates durable work but does not execute tools. The canonical worker is the only durable task execution authority. PostgreSQL is authoritative for claims, leases, revisions, idempotency, approvals, retries, recovery, and terminal state. Redis/provider services are coordination or dependency layers, not correctness authorities.

## B. Deployment Options

| Option | Fit | Benefits | Risks / limitation | Decision |
|---|---|---|---|---|
| Vercel web + Vercel Cron only | Web and dispatcher | Matches current `vercel.json`; simple deployment | Vercel functions are not a persistent Bun worker; active autonomous work cannot depend on a function staying alive | Web/cron only |
| Vercel web + separately hosted Bun worker | Best fit | Preserves canonical `scripts/agent-worker.ts`; restart-safe PostgreSQL leases; multiple workers are safe through claims/fencing | Requires an approved persistent runtime, secret delivery, health monitoring, and deployment drain procedure | Recommended, pending provider approval |
| Single VM/container for web and worker | Possible | One operational unit; persistent process available | Couples web and worker failure domains and scaling; not represented in current deployment files | Not selected |
| Serverless-only worker invocation | Not acceptable | No additional persistent service | Tool execution, lease renewal, graceful shutdown, and recovery cannot rely on serverless lifetime | Reject |

No new provider or paid service is selected by this assessment. A persistent runtime must be approved before production activation.

## C. Runtime Readiness Matrix

| Capability | Status | Evidence / gap |
|---|---|---|
| Next.js web deployment definition | PASS | `vercel.json`, Next.js scripts, App Router structure |
| Vercel cron definitions | PASS | Existing quota and attachment cron entries |
| Automation dispatcher endpoint | PASS | Protected by `CRON_SECRET`; bounded batch of 50 |
| Persistent canonical worker runtime | BLOCKED | `worker:agents` exists, but no hosting/service definition runs it persistently |
| Multiple-worker safety | PASS | PostgreSQL atomic claims, leases, revisions, and fencing; E1/E2 QA tests pass |
| Process restart recovery | PASS | Lease expiry and orphan materialization recovery are implemented and tested |
| Approval-waiting execution | PASS | Durable approval, lease release/resume, exact hash validation; QA test passes |
| Retry/backoff/max attempts | PARTIAL | Code is bounded and durable; production alerting and load evidence are absent |
| Worker health/heartbeat | MISSING | No persisted heartbeat or health endpoint/metric exists |
| Stuck-run monitoring | MISSING | No operational dashboard/query/alert implementation exists |
| Secret validation | PARTIAL | Cron and database requirements are guarded; complete worker startup validation is not centralized |
| Graceful process shutdown | PARTIAL | Signal cancellation and Prisma disconnect exist; actual hosting-process drain evidence is still required |
| Database migration status | PASS | Prisma reports schema up to date for the authorized QA target |
| Production readiness | BLOCKED | Persistent runtime, observability, load, backup/restore, and rollback evidence remain approval gates |

## D. Scheduling and Dispatcher Assessment

- `dispatch-automation-runs` requires `Authorization: Bearer $CRON_SECRET`; missing or mismatched credentials return `401`.
- Existing `vercel.json` does not schedule the automation dispatcher. This is safe and must remain unchanged until activation approval.
- Dispatcher enumeration is bounded to 50 schedules per invocation.
- Occurrence uniqueness uses `(scheduleId, occurrenceKey)` and concurrent claims are PostgreSQL-atomic.
- Disabled schedules and schedule revision changes are fenced.
- Retry eligibility is bounded by `nextAttemptAt`, maximum attempts, maximum delay, and lease conditions.
- Approval-waiting tasks release their worker lease and resume only after exact approval.
- IANA timezone conversion and occurrence keys are implemented, but DST/missed-occurrence load coverage should be added before activation.

Production scheduling must be activated only after the dispatcher cadence, persistent worker availability, alerting, and rollback procedure are approved together. Do not add the automation cron entry yet.

## E. Observability Specification

The current code does not provide a complete operational metrics pipeline. The following are required before activation; implementation may use the existing logging/usage infrastructure or an approved monitoring backend.

| Signal | Collection | Healthy behavior | Warning | Critical | Operator action |
|---|---|---|---|---|---|
| Worker heartbeat | Process heartbeat with worker ID and timestamp | Fresh heartbeat per poll interval | >2 poll intervals stale | > lease duration stale | Restart worker; inspect database connectivity |
| Active workers | Heartbeat registry/process metric | Within approved worker count | > planned count | runaway or duplicate fleet | Stop excess instances and inspect deployment |
| Expired task leases | PostgreSQL query/metric | Near zero transiently | sustained >5 minutes | any growing backlog | Inspect crashed/stuck workers; allow fenced recovery |
| Stuck `RUNNING` tasks | PostgreSQL query using lease and age | none beyond bounded tool time | > tool timeout | > lease duration | inspect tool/provider and reclaim safely |
| Stuck `AutomationRun` rows | PostgreSQL query | none beyond lease | > lease duration | growing backlog | inspect dispatcher/worker and recovery scan |
| Retry backlog | `PENDING` rows with future `nextAttemptAt` | bounded and draining | sustained growth | oldest due run beyond one cadence | inspect dependency/provider failures |
| Exhausted retries | terminal failures by schedule | low and explainable | any unexpected increase | repeated same schedule | disable schedule and investigate |
| Approval backlog | pending approvals by age | bounded user-driven queue | oldest > SLA | oldest > expiry window | notify owner; inspect approval UI/API |
| Dispatcher failures | endpoint status/error counter | successful authenticated calls | one failed cadence | repeated failed cadences | verify CRON_SECRET, deployment, DB |
| Fencing failures | structured count of stale-worker rejects | rare during reclaim | repeated | spike | inspect worker duplication/deployment |
| Database health | connection/error/transaction latency | within Neon plan limits | pool pressure or contention | connection failures | stop activation; inspect pool and Neon health |
| Unexpected worker exit | process supervisor exit/restart count | zero unexpected exits | one | repeated crash loop | rollback worker release |

Logs must contain IDs, status, error class, duration, and worker identity only. Never log database URLs, tokens, raw action arguments, private tool output, or approval payloads.

## F. Failure and Recovery Matrix

| Failure | Durable effect | Expected recovery | Remaining operational requirement |
|---|---|---|---|
| Dispatcher crashes before task linkage | Run remains claimed; task may exist by idempotency key | Expired-lease orphan scan links the existing task; no duplicate | Schedule the recovery scan with dispatcher cadence |
| Worker crashes during tool execution | Task lease expires; outcome may be uncertain | Fencing prevents stale completion; non-idempotent uncertainty remains blocked | Operator reconciliation procedure and alert |
| Worker restart | New worker claims eligible tasks | PostgreSQL lease/revision fencing | Persistent supervisor and restart policy |
| Two workers claim same task | One atomic claim wins | Losing worker receives no valid fence | Worker count and lease metrics |
| Database outage | Claims/persistence fail | Process retries only through bounded outer operation; no false success | DB outage alert and recovery runbook |
| Approval expires | Approval cannot be consumed | Durable rejection/expiry state; task does not execute | Approval backlog alert |
| Schedule disabled/revised | Claim predicate fails | Existing run is fenced from stale schedule revision | Admin/operator visibility |
| Retryable failure | Run returns to `PENDING` with due time | Dispatcher claims only after `nextAttemptAt` | Retry backlog alert |
| Retry exhaustion | Run becomes terminal failed | No infinite retry | Alert and schedule-specific remediation |
| Deployment during active work | Old worker may receive shutdown | Abort, settle cooperatively, disconnect after work; leases protect state | Hosting drain test required |

## G. Capacity Recommendations

These are conservative starting limits derived from current code, not benchmark results:

| Limit | Initial value | Basis / validation needed |
|---|---:|---|
| Worker task concurrency | 1 task per worker process | Current worker loop is sequential; scale horizontally only after load test |
| Active steps per task | 1 | `MAX_ACTIVE_STEPS = 1` |
| Dispatcher batch | 50 | Current route and dispatcher bound |
| Poll interval | 2 seconds | Current worker default; tune after DB/provider load test |
| Task lease | 30 seconds | Current worker default; must exceed claim/persistence latency |
| Automation lease | 60 seconds | Current dispatcher default, bounded to 5–300 seconds |
| Tool timeout | 30 seconds default, 600 seconds cap | Current adapter bounds; review by tool class |
| Shutdown grace | 30 seconds recommended | Must exceed cooperative tool settlement; test with worst approved tool |
| Automation attempts | 3 | Current `MAX_AUTOMATION_RUN_ATTEMPTS` |
| Retry delay cap | 5 minutes | Current `MAX_AUTOMATION_RETRY_DELAY_MS` |
| Dispatcher cadence | Not activated | Choose only after missed-occurrence and backlog load testing |
| PostgreSQL pool | Provider/default dependent | Must be sized against web instances + worker instances; verify with Neon metrics |

Required before activation: concurrency/load test with multiple workers, provider timeout distribution, Neon connection pressure, dispatcher backlog, and shutdown during active tools. No benchmark result is claimed here.

## H. Production Activation Checklist

1. **Hosting approval:** Select and approve a persistent Bun-capable worker runtime. Acceptance: documented owner, region, restart policy, and cost/security review.
2. **Worker deployment:** Run exactly `bun run worker:agents` as the canonical worker. Acceptance: process starts, claims QA tasks, and exits cleanly on SIGTERM.
3. **Environment configuration:** Supply only approved secrets and pooled/unpooled database URLs. Acceptance: startup validation rejects missing required values without printing secrets.
4. **Database readiness:** Confirm migrations and connection pool capacity. Acceptance: `prisma migrate status` is current and a two-worker contention test passes.
5. **Dispatcher authentication:** Configure `CRON_SECRET` in the hosting platform. Acceptance: missing, wrong, and correct bearer requests produce expected 401/200 behavior.
6. **Worker health:** Add/verify heartbeat and stale-worker alerts. Acceptance: an intentionally stopped worker generates an alert within the agreed SLA.
7. **Recovery:** Run crash-before-linkage, lease expiry, stale fencing, retry exhaustion, and approval expiry tests. Acceptance: no duplicate task/tool execution and no false success.
8. **Shutdown/deploy drain:** Perform a deployment while a cooperative tool is active. Acceptance: no detached writes, exactly-once disconnect, and no new claim after shutdown begins.
9. **Observability:** Configure the signals in section E. Acceptance: each warning/critical alert has an owner and runbook.
10. **Security review:** Review worker credentials, cron authentication, ownership, approval authorization, and log redaction. Acceptance: no secret/private payload leakage in captured logs.
11. **Load test:** Exercise the approved worker count and dispatcher cadence. Acceptance: connection, lease, retry, and latency limits remain within thresholds.
12. **Backup/restore:** Verify Neon backup/restore or approved recovery procedure. Acceptance: documented RPO/RTO and a restore rehearsal.
13. **Rollback:** Prepare a worker/web rollback and schedule-disable procedure. Acceptance: rollback prevents new claims and preserves durable recovery.
14. **Activation authorization:** Explicitly approve adding the automation cron and starting production workers. Acceptance: written approval from the system owner; no implicit activation.

## I. Implementation Roadmap

### Required code changes

- Add worker startup validation for required runtime variables without secret output.
- Add a heartbeat/health signal and structured operational counters.
- Add DST/missed-occurrence tests and a production-safe recovery-scan invocation policy.
- Add an actual subprocess SIGTERM/SIGINT harness with persistence-drain assertions.

### Infrastructure configuration

- Approve a persistent Bun process host and supervisor.
- Configure secret storage, restart policy, connection limits, logs, alerts, and deployment drain.
- Keep the automation cron disabled until all checklist gates pass.

### External dependencies

- Hosting provider support for persistent Bun runtime.
- Neon connection/pool limits and backup/restore evidence.
- Monitoring/alerting destination approved by the operator.

### Operational procedures

- Worker restart and rollback runbooks.
- Stuck lease and uncertain side-effect reconciliation runbook.
- Approval backlog and exhausted-retry runbook.
- Database outage and migration freeze procedure.

### Production activation tasks

- Add the automation cron only after explicit authorization.
- Start one worker in observe-only/QA mode first.
- Verify heartbeat, claim, completion, recovery, and alert paths.
- Scale worker count only after contention/load evidence.

## Remaining Blockers

- No persistent worker hosting configuration exists in the repository.
- No production worker heartbeat or operational metrics implementation exists.
- Actual hosted-process shutdown/drain behavior is not independently verified.
- No load, backup/restore, or production rollback rehearsal evidence exists.
- Production scheduling has intentionally not been activated.

These blockers prevent a claim of production readiness, but they do not prevent completion of the E3 readiness plan.
