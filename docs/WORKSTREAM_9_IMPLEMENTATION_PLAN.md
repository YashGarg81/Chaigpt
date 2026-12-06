# Workstream 9: Proposed Implementation Plan

1. **Step 1 — Schema Proposal (Requires Separate Migration Approval):** Extend `AgentTask` with optional `repoFullName`, `branch`, `logsJson`, and `proposedDiff` (or a `CodexTaskLog` table).
2. **Step 2 — Authorized GitHub Repo Discovery:** Add `GET /api/integrations/github/repos` scoped to `userId` and active (non-revoked) `IntegrationConnection` with `repo:read`.
3. **Step 3 — Structured Logs & Diff Proposals:** Extend `/api/tasks` and `task-engine.ts` to record timestamped, secret-redacted logs and proposed diffs without server-side shell execution.
4. **Step 4 — Dashboard Codex & Tasks UI:** Add repository/branch selector, log viewer, and diff review/approval panel.
5. **Step 5 — Tests & Browser QA:** Unit/integration tests for repo authorization, revoked integration rejection, secret redaction, cancellation, and authenticated browser QA.
