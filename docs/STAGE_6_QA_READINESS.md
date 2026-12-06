# ChaiGPT — Stage 6 QA Readiness & Prerequisites

**Date:** 2026-12-04  
**Classification:** `STAGE 6 IMPLEMENTATION COMPLETE — ACCEPTANCE PENDING`

## 1. Available Prerequisites
- **Database:** Dev/QA Neon PostgreSQL (`neondb`), **26/26 migrations applied**, schema up to date.
- **Redis:** Upstash Redis configured for distributed locks, rate limiting, and optional idempotency fast-path.
- **App Server:** Next.js dev server (`http://localhost:3000`).
- **Browser Automation:** Chrome DevTools browser subagent (desktop + 375px mobile).
- **Automated Suite:** `bun test` **394 pass, 0 fail** (1,670 expectations across 79 files).

## 2. Missing Prerequisites
1. **Authenticated Browser Session:** `http://localhost:3000` redirects to `/sign-in` (no active Clerk session).
2. **Second Independent Clerk QA Account:** Required for two-account collaboration (Item 6.6) and multi-client HTTP concurrency (Item 6.5).

## 3. Reproducible Execution Procedure (Once Sessions Are Available)
1. Sign in as QA Account A (Owner) in Chrome/Edge and QA Account B (Editor) in a separate browser/incognito profile.
2. Execute `POST /api/conversations/[id]/continue` concurrently with identical `(sourceConversationId, recipientUserId, clientRequestKey)` and verify 1 `ConversationContinuation` row and 1 destination `Conversation`.
3. Verify Share-to-view, Invite/Revoke/Leave, `OWNER`/`EDITOR`/`VIEWER` roles, live SSE `/events`, `/presence`, `/cancel`, `ContextStatusBanner` (manual on `high`, auto on `exhausted`), Deep Research PDF export, and 375px mobile layout.
