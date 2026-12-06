# ChaiGPT — Stage 4 Implementation Plan

**Date:** 2026-12-04

1. Add `"openai/gpt-oss-120b"` to `MODEL_CONTEXT_REGISTRY` in `features/context/utils/token-budget.ts`.
2. Create `features/context/utils/context-monitoring.ts` with centralized thresholds and `evaluateContextStatus()`.
3. Create `GET /api/conversations/[id]/context` (`app/api/conversations/[id]/context/route.ts`) with `getConversationRole`, `checkRateLimit`, and `?model=` preview support.
4. Create `ContextStatusBanner` (`features/context/components/context-status-banner.tsx`) and wire it into `features/conversation/components/conversation-view.tsx`.
5. Add focused tests in `__tests__/stage4-context-monitoring.test.ts`.
6. Run full regression (`bun test`, `tsc --noEmit`, `lint`, `build`, `prisma validate`, `prisma migrate status`, `git diff --check`) and browser QA.
