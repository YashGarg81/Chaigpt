# ChaiGPT reference UI test report

## Phase B · 4 December 2026

| Check | Result |
| --- | --- |
| Bun regression suite | 393 passed, 0 failed across 79 files. |
| Focused ESLint | Passed for changed and relocated TypeScript files. |
| Next route type generation and TypeScript | Passed after regenerating route types. The first type check encountered obsolete generated imports for the old page locations. |
| Production build | Passed with `node node_modules/next/dist/bin/next build --webpack` outside the sandbox's child-process restriction. The build listed all eight existing app page routes with their original URLs. |
| Protected page smoke | Anonymous GET requests to `/`, `/c/phase-b-route-probe`, `/dashboard`, `/maps`, `/audio` and `/audio/phase-b-route-probe` each returned 307 from the existing local dev server. |
| Public page smoke | `/sign-in` returned 200. `/share/phase-b-route-probe` returned 200 on retry with a synthetic token. No live shared record was exercised. |
| API smoke | Anonymous GET requests to `/api/projects`, `/api/audio/recordings`, `/api/attachments`, `/api/automations`, `/api/integrations` and `/api/profile` returned 307. No authenticated API operations or data writes were performed. |
| Browser acceptance | Blocked. Browser-control inventory returned no available browser sessions, and the HTTP checks were anonymous. Signed-in rendering and interactions remain unverified. |

Remaining browser checks cover 1440, 1024, 768, 390 and 320 CSS px, navigation between chat and moved routes, rail persistence after reload, keyboard search and drawer, focus restoration, long-title overflow, account menu, zoom, reduced motion and browser console/hydration. Check ownership and persistence with an authorized test account during authenticated QA.

See the [changed file inventory](CHATGPT_REFERENCE_UI_IMPLEMENTATION_PROGRESS.md) and [security and database notes](CHATGPT_REFERENCE_UI_BACKEND_CHANGELOG.md).

## Phase B final acceptance pass

- Regression rerun passed all 393 tests across 79 files. TypeScript and focused ESLint passed again.
- All six protected URL probes returned HTTP 307 targeting sign-in. Sign-in and the synthetic public-share URL returned HTTP 200 without rendered signed-in shell markers.
- No authorized browser session was available. No browser viewports were tested, and signed-in interactions, accessibility and hydration remain blocked.
- No application code was changed. The production build result above is from implementation.

The [Phase B acceptance report](CHATGPT_REFERENCE_UI_PHASE_B_ACCEPTANCE.md) records the classification, route evidence and result for each requirement.

## Manual acceptance preflight

The existing localhost server responded to anonymous home (307) and sign-in (200) checks. No restart or second server was needed. Authenticated Chrome observations and evidence remain pending. The [manual acceptance matrix](CHATGPT_REFERENCE_UI_PHASE_B_ACCEPTANCE.md#manual-authenticated-pass) lists the fourteen checks and planned viewports.

The direct verification retry reused the running server. All six protected routes redirected to sign-in, and both public probes returned 200 without app-shell markup. All 393 regression tests passed again. Authenticated browser checks remain blocked because the Windows control connection could not initialize and no browser was connected.

After the tester signed in, the development server logged HTTP 200 for home and a protected conversation route. This adds authenticated server-side route coverage. Chrome was still inaccessible to both browser-control paths, so no rendered UI result was recorded.

The master acceptance retry also checked the existing Chrome-owned loopback listener. Both DevTools discovery endpoints returned HTTP 404. Browser acceptance did not run, so the requested post-browser regression sequence was deferred. Earlier Bun, TypeScript, lint and build results remain listed above.

Chrome recovery opened an isolated profile with a verified loopback-only DevTools listener and a discoverable local sign-in target. Browser tests and the subsequent regression sequence remain pending confirmation of normal authentication in that profile.

## Authenticated run and post-fix verification

After normal sign-in, authenticated Chrome testing covered the shared shell and the five requested widths. The collapsed brand fix was reproduced and rechecked in the browser. The [acceptance report](CHATGPT_REFERENCE_UI_PHASE_B_ACCEPTANCE.md) lists the observed and blocked outcomes.

| Command | Final result |
| --- | --- |
| `bun test --reporter=dots` | Exit 0. 393 passed, 0 failed across 79 files. |
| `node node_modules/typescript/bin/tsc --noEmit --incremental false` | Exit 0 on rerun. The first attempt overlapped with regeneration of `.next/types` by the build and reported missing generated files. |
| Focused ESLint for the shared shell, sidebar, sheet and routed pages | Exit 0. |
| `node node_modules/next/dist/bin/next build --webpack` | Exit 0. Webpack compilation, embedded TypeScript, static page generation and route reporting completed. |

## Final authenticated acceptance retry · 2026-12-04

The [acceptance matrix](CHATGPT_REFERENCE_UI_PHASE_B_ACCEPTANCE.md#final-authenticated-acceptance-retry--2026-12-04) records the observed browser results and limitations. This section records commands run after that browser work.

| Command | Exit | Result |
| --- | ---: | --- |
| `bun test --reporter=dots` | 1 | 388 passed, 5 timed out at 5 seconds, across 79 files. Failures were in Phase 2 Tavily keyless, Phase 5 Tavily keyless and cricket, and Phase 7 deep research. |
| `node node_modules/typescript/bin/tsc --noEmit --incremental false` | 0 | Passed before starting the production build. |
| Focused ESLint | 0 | No lint errors in the Phase B TypeScript targets. The CSS file and four Markdown files were reported as ignored because the current config does not cover them. |
| `bun test --reporter=dots` with subprocess-only loopback Redis settings | 1 | Diagnostic rerun repeated the same five timeouts. No repository or real service settings were changed. |
| `node node_modules/next/dist/bin/next build --webpack` | 0 | Webpack compiled successfully, embedded TypeScript passed, all 43 static pages generated, and build traces and route reporting completed. |

The timed-out tests exercised Tavily provider paths whose provider transport and policy Redis were mocked, but whose external usage ledger still called the real Prisma client. Stubbing only the realtime cache did not fix the multi-call cricket test, which narrowed the remaining dependency. Stubbing `prisma.externalApiUsage.upsert` per test, with `afterEach` restoration, reduced the isolated keyless-search, cricket and deep-research tests to about 9 ms each. This confirms the real usage-ledger dependency was the source of the five-second timeout pressure. The affected suites now also use an isolated realtime-cache stub so they cannot depend on Redis availability.

## Phase B blocker resolution � 2026-12-05

| Check | Command | Result |
| --- | --- | --- |
| Affected suites | `bun test __tests__/phase2-tavily-search.test.ts __tests__/phase5-finance-sports.test.ts __tests__/phase7-research-knowledge.test.ts --reporter=dots` | Exit 0; 12 passed, 0 failed across 3 files. |
| Full Bun suite | `bun test --reporter=dots` | Exit 0; 394 passed, 0 failed across 79 files. |
| TypeScript | `node node_modules/typescript/bin/tsc --noEmit --incremental false` | Exit 0. |
| Focused ESLint | `bunx eslint __tests__/phase2-tavily-search.test.ts __tests__/phase5-finance-sports.test.ts __tests__/phase7-research-knowledge.test.ts` | Exit 0. |
| Production build | `node node_modules/next/dist/bin/next build --webpack` | The sandbox run was blocked by `spawn EPERM`. The tracked unsandboxed rerun exited 0: webpack compilation, embedded TypeScript, all 43 static pages and build trace collection completed. |

The search matrix requirement was also checked against the Phase B plan and settings inventory. Both call for keyboard navigation and document sidebar/composer shortcuts; neither defines a direct chat-search hotkey. The existing button-driven keyboard flow passed in authenticated browser acceptance. The acceptance report proposes wording that preserves this verified requirement and leaves any future direct hotkey to explicit owner direction.