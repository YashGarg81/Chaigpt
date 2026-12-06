# ChaiGPT — Stage 5 Implementation Plan

**Date:** 2026-12-04

1. Implement `POST /api/conversations/[id]/continue` (`app/api/conversations/[id]/continue/route.ts`) reusing `getConversationRole`, `shouldPersistMemoryAndSummary`, `generateRollingSummary`, `buildExtractiveFallbackSummary`, `sanitizeUntrustedText`, and Redis idempotency.
2. Add "Continue in New Chat" action to `ContextStatusBanner` (`features/context/components/context-status-banner.tsx`) for `high` / `exhausted` states with loading, error, and navigation handling.
3. Add focused tests in `__tests__/stage5-continuation.test.ts`.
4. Run full regression (`bun test`, `tsc --noEmit`, `lint`, `build`, `prisma validate`, `prisma migrate status`, `git diff --check`).
5. Write Stage 5 completion & gap reports.
