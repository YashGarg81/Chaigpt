# Workstream 9: Feature Matrix

| Capability | Existing Files | Status | Notes |
| --- | --- | --- | --- |
| Task & Job Lifecycle | `AgentTask`, `app/api/tasks/route.ts`, `task-engine.ts` | **Implemented but verification pending** | `pending`, `in_progress`, `awaiting_approval`, `completed`, `cancelled`, `failed` |
| Repository Selection | `IntegrationConnection`, `app/api/integrations/route.ts` | **Missing** | GitHub integration exists, but no repo/branch metadata or selection UI |
| Execution Logs & Progress | `AgentTask.stepsJson` | **Partially implemented** | Ordered steps exist; no structured `logsJson` or error/retry history |
| Codex-Like Coding Workflow | `analyze_code` tool (`tool-registry.ts`) | **Missing** | No repo context, coding plan, diff presentation, or approval-to-apply flow |
| Cancellation & Resource Controls | `cancelAgentTaskDb`, `enforceApiRateLimit` | **Partially implemented** | Task cancel exists; no `AbortSignal` / timeout / concurrency lock for long coding jobs |
| Dashboard Experience | `Workstream7Studio` (Work tab) | **Partially implemented** | Basic Work Runs UI exists; no repo selector, diff viewer, or log drawer |
