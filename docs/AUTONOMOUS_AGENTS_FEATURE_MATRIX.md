# Autonomous AI Agents feature matrix (Phase A)

Status vocabulary: **REUSABLE** inspected existing; **PARTIAL** existing but insufficient; **MISSING** no verified implementation; **PROPOSE** Phase B+.

| Feature | Current | Reuse | Required work |
|---|---|---|---|
| Ordered subtasks | REUSABLE+PARTIAL | `createReasoningPlan`, `createTaskWorkspace`, `AgentTask.stepsJson`, `appendStructuredLog` | Persist plan; goal/constraints/output/tools/approval/success; stable IDs; no manual-only completion |
| Dependency tracking | PARTIAL | linear `dependsOn`, failed-dep skipping | Arbitrary DAG; cycle check; readiness; `BLOCKED`; dependency outputs |
| Multi-step workflow | PARTIAL | `executeReasoningPlan`, `streamText.stopWhen`, existing chat streaming | Durable scheduler; checkpoints; one shared engine |
| Registered authorized tools | REUSABLE | `getRegisteredChatTools`, `REGISTERED_TOOL_NAMES`, `filterAllowedTools`, schemas/auth/ownership/rate/provider guards | Agent allowlist; exact output validation; current permission recheck; no second registry |
| Progress tracking | PARTIAL | UI streams, `ConversationGeneration`, `ConversationEvent`, ordered `stepsJson` | `AgentStep`, `AgentTaskEvent`, current step/timeline/tool output; no fake progress |
| Explicit sensitive approval | PARTIAL | `requiresHumanApproval`, `awaiting_approval`, Codex `requiresHumanApproval`, `ConversationEvent` proposal tools | Durable `AgentApproval`; exact canonical parameters hash; approver; expiry; reject/resume; recheck |
| Pause | PROPOSE | cancellation locks/checkpoint concepts | Durable `PAUSED`, no new steps, safe resume |
| Resume | PARTIAL (status reset only) | `prepareChatHistory`, `alreadySaved`, `supersededAt`, task retry/resume PATCH, `ConversationEvent` cursor | Atomic checkpoint resume; stale worker fence; no duplicate side effect |
| Cancel | PARTIAL | shared `AbortController`, provider cancellation, Redis owned lock, `ConversationGeneration CANCELLING/CANCELLED`, `POST generation/cancel` | Agent task cancellation; safe onEnd; cancel approvals; corrected reasoning tool abort; no blind retry |
| Transient retry | REUSABLE+PARTIAL | `executeWithProviderGuard`, `isTransientProviderError`, bounded backoff/Retry-After, one reasoning retry | Step-level bounded retry; classify; idempotency; persisted attempts |
| Tool unavailable | PARTIAL | registered check, global disable, provider activation, failed step | Explicit blocked/failed; no silent substitute/sensitive action |
| Invalid tool output | PARTIAL | `validateToolResult`, schema validation, no-fabricate conventions | Required output schema + success-criteria check; bounded recovery |
| Dependency failure | PARTIAL | skipped dependency + failed state | Transitive blocking; no false completion |
| Approval rejection | PARTIAL | no execution on `requiredClarification`; Codex no auto write | Reject approval -> step/task `BLOCKED`, safe replan, no side effect |
| Cancellation | PARTIAL | AbortSignal/provider cancellation + persistence/quota | Durable cancellation race/fencing |
| Timeout | REUSABLE+PARTIAL | per-provider timeout, overall deadline, chat 90s, reasoning 30s + provider guard | Task + step + total deadlines; persisted timeout; no stale overwrite |
| Interrupted execution | PARTIAL | Redis TTL, release-once, `onEnd`, stale `ConversationGeneration`, events | Restart recovery, lease, checkpoint, safe pause/reconciliation |
| Safe resume | PARTIAL | `alreadySaved`, history snapshot, `supersededAt`, `ConversationEvent` replay, `lastSequence` | Checkpoint + atomic claim + side-effect reconciliation |
| Bounded replanning | PARTIAL | max steps; no replan in current Phase 7.1 | `maxReplans`, total step/time cap, loop detection |
| Cycle detection | MISSING | linear currently acyclic | Validate DAG before execute |
| Per-user concurrency | PARTIAL | per-provider user slots + rate limits + conversation lock | Per-user active-task cap + per-tool existing caps |
| Per-tool timeout | REUSABLE+PARTIAL | provider timeout; disconnected reasoning timeout defect | Correct signal + step timeout + global deadline |
| Final report | PARTIAL | assistant output, `ReasoningResult`, `CodexProposal`, tasks | Validated report/evidence + explicit partial/blocked/failed |
| Execution history | PARTIAL | `Message`, `AgentTask.logsJson`, `ConversationEvent`, `TokenUsage`, `ExternalApiUsage`, `logsJson` | Durable `AgentTaskEvent`, safe checkpoints/results, retention |
| Workspace UI | PARTIAL | Phase 7 tasks tab + dashboard | Dedicated `/agents`, plans/approvals/timeline/controls/history |
| Conversation UI | PARTIAL | `reasoningDepth`, SSE, rich cards, active generation | Agent invocation + agent progress/approvals/results on same conversation |
| Persistence | PARTIAL | `AgentTask`, `ConversationGeneration`, `ConversationEvent`, messages | Additive proposal in separate doc; verify applied migration/parity |
| Owner scope | REUSABLE+PARTIAL | `AgentTask.userId`, `ConversationMember`, `getConversationRole`, auth | Agent owner + live conversation membership; no owner private data leaks |
| Idempotency | PARTIAL | `Message.id`, `clientMessageId`, `ConversationGeneration`, `chat:lock`, `ConversationEvent` | Task key + unique DB + stable side-effect key + P2002 recovery |
| Event replay | PARTIAL | `ConversationEvent.sequence`, SSE cursor, dedup | Agent events + reconnect tested on real service |
| Scheduling | PARTIAL no execution | `AutomationSchedule`, cron validation | Later adapter calls shared engine; no parallel worker |

Phase A verified `tsc` after restoring intact existing changes; runtime/DB/UI acceptance is not claimed. No new provider, dependency, credential, application feature, schema or migration.
