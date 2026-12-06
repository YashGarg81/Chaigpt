# ChaiGPT — Stage 3 Test Report

**Date:** 2026-12-04

- `bun test`: **385 pass, 0 fail** (1,637 `expect()` calls across 76 files, exit `0`)
  - `__tests__/stage3-live-collaboration.test.ts`: 3 pass, 0 fail (unit/mocked: `effectiveRole` OWNER/EDITOR/VIEWER/removed-member denial, `registerActiveGenerationAbort`/`abortActiveGeneration` exact-ID `AbortController` propagation, concurrent `checkRateLimit` presence checks)
  - `__tests__/collaboration-stage3-cancellation.test.ts`: 7 pass, 0 fail (mocked Redis/provider cancellation)
- `bunx tsc --noEmit`: exit `0`
- `bun run lint`: exit `0` (0 errors, 1 pre-existing warning in `__tests__/phase7-mcp-and-apis.test.ts`)
- `bun run build`: exit `0` (`next build --webpack`, 42/42 static pages)
- `bunx prisma validate`: exit `0`
- `bunx prisma migrate status`: exit `1` (`20261204020000_stage3_durable_generation_ledger` pending in `prisma/migrations`; not applied per restriction)
- `git diff --check`: exit `0`
