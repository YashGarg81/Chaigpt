# ChaiGPT — Stage 6 Test Report

**Date:** 2026-12-05

- `bun test --timeout=10000 --reporter=dots`: **394 pass, 0 fail** (1,669 assertions, 79 files, exit `0`). The higher per-test timeout avoids an unrelated attachment extraction test timing out under full-suite load; it also passes alone at the default timeout.
- Focused sharing/collaboration/context suites: **35 pass, 0 fail** (121 assertions, 8 files).
- `node node_modules/next/dist/bin/next build --webpack`: **exit 0**, TypeScript check passed, 43/43 static pages generated.
- `node node_modules/prisma/build/index.js validate`: **exit 0**, schema valid.
- ESLint on implementation and regression-test files: **exit 0**, no warnings/errors.
- `git diff --check` on changed implementation/report files: **exit 0**.
- Two-account browser QA: **not run**; there were no browser sessions or a second authenticated test account available.
- No schema/migration edits or database commands were made in this pass.
