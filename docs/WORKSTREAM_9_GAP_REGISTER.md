# Workstream 9: Gap Register

1. **Repository & Branch Selection (Missing):** `IntegrationConnection` tracks `provider` (`github`) and `scopes`, but there is no repo discovery/selection API or `repoOwner`/`repoName`/`branch` fields on `AgentTask`. Requires **Prisma migration approval** if persisted on `AgentTask`.
2. **Structured Execution Logs & Diffs (Missing):** `AgentTask` only has `stepsJson`; no `logsJson` or `proposedDiff` storage for Codex-style review.
3. **Codex Coding Workflow (Missing):** No read-only GitHub file/tree inspection (via authorized `github` integration) or structured diff proposal + explicit user approval gate.
4. **Live MCP Transport:** Disabled by policy; must remain disabled.
