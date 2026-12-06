# ChaiGPT Phase C test report

Date: 2026-12-05

## Feature-focused checks

| Check | Result |
| --- | --- |
| `bun test __tests__/phasec-feature-scope.test.ts __tests__/phasec-pages.test.ts --reporter=dots` | Exit 0; 5 passed, 0 failed across 2 files. Covers owner-only attachment query construction, bounded results, attachment category/search filtering, GitHub OAuth credential labels and supported schedule lifecycle semantics. |
| Chat preservation set: conversation management, branching, tool calling, Deep Research, chat resilience/stream timeout and collaboration cancellation tests | Exit 0; 35 passed, 0 failed across 9 files. |
| Full regression suite | Exit 0; 399 passed, 0 failed, 1682 expectations across 81 files. |

The existing attachment regression's PDF extraction case initially exceeded the 5-second per-test limit when run together with other attachment cases; its isolated rerun passed. The complete suite subsequently passed, including the entire attachment and rate-limit test coverage. No timeout was increased.

## Static checks and build

| Command | Exit | Result |
| --- | ---: | --- |
| `node node_modules/typescript/bin/tsc --noEmit --incremental false` | 0 | TypeScript passed. |
| Focused `bunx eslint` over all 18 changed Phase C TypeScript files: the four pages, two API routes, shared header, attachment library/preview/query, scheduled and integration views, sidebar, workspace panel, Workstream 7/8 studios and two Phase C test files | 0 | No lint errors or warnings. |
| `node node_modules/next/dist/bin/next build --webpack` | 0 | Build completed outside the sandbox after its worker process was blocked inside the sandbox. Compilation and embedded TypeScript passed; Next generated all 48 static pages and reported the `/images`, `/library`, `/scheduled`, `/plugins` and attachment-scope API routes. |
| `bunx prisma migrate status` | 0 | Read-only. 26 migrations found; database schema reported up to date. The sandbox attempt first failed to spawn the Prisma schema engine; the approved unsandboxed retry succeeded. No migration was run. |

## Browser acceptance

No authenticated browser observation was made for Phase C. The automated build confirms route compilation, not signed-in rendering, interaction quality, responsive behavior, keyboard access, real data states or successful live mutations. Those acceptance checks remain pending an authenticated browser session.

## Test harness note

The first draft of the attachment-scope test used global `mock.module()` overrides. In the full concurrent run those overrides affected unrelated rate-limit and attachment tests. The test was changed to exercise pure owner-query/page helpers instead; no application behavior was weakened. The final full suite is clean at 399/399.
