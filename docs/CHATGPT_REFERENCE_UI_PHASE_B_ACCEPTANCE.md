# ChaiGPT Phase B final acceptance

**PHASE B IMPLEMENTATION COMPLETE — ACCEPTANCE BLOCKED**

## Environment and coverage

QA ran on Windows against the existing local Next.js 16.4.6 dev server at `http://localhost:3000`, with Node.js 26.12.1 and Bun 1.3.14. Chrome 158.0.8127.91 was installed. The browser-control inventory returned zero browser sessions. The repository had no Playwright, Puppeteer or Cypress configuration, and no local Playwright installation was found. No existing authorized signed-in session was available to the QA tools.

Exact browser viewports tested in CSS pixels: **none**. The requested widths of **1440, 1024, 768, 390 and 320 CSS px** were each blocked. Coverage consisted of anonymous HTTP requests, route and source inspection, and automated regression checks. No screenshots were captured.

## Acceptance matrix

| Requirement | Result | Evidence or missing check |
| --- | --- | --- |
| Shared signed-in shell | BLOCKED | The app route group mounts the shared shell in source. Authenticated rendering and shell continuity require browser evidence. |
| Desktop rail and collapsed state | BLOCKED | The desktop rail, CSS state and toggle are present in source. Rendered collapse and expansion were not observed. |
| Mobile drawer | BLOCKED | The mobile branch mounts a Sheet. Opening, dismissing and navigating from the drawer require a signed-in mobile viewport. |
| Sidebar preference and reload | BLOCKED | The provider writes the preference cookie and the server layout reads it. Reload persistence was not exercised. |
| Chat, Dashboard, Maps and Audio navigation | BLOCKED | Routes exist and retain their paths. Link transitions, history, drawer dismissal and active highlights need a signed-in shell. |
| More and account menus | BLOCKED | More links and Clerk account controls are present in source. Menu interaction requires a signed-in browser. |
| Keyboard navigation, search, focus and accessibility | BLOCKED | The source contains a skip link, keyboard shortcut, labels, current-page markers and drawer focus return. Tab order, search focus, Escape dismissal and focus restoration were not observed. |
| Dark, light and system themes | BLOCKED | Theme provider and preference/media-query handling are present. Rendered appearance, system changes and persistence require browser testing. |
| Responsive layout, long titles, zoom and reduced motion | BLOCKED | Source has truncation, a responsive drawer and reduced-motion styles. Overflow, wrapping and motion were not measured. |
| Existing routes and anonymous protection | PASS | The route files retain their original URL mappings. All six protected URL probes returned HTTP 307 with a sign-in redirect. Authorized rendering and record access remain blocked. |
| Sign-in and public share outside app shell | PASS, anonymous coverage | Both public routes returned HTTP 200 and lacked rendered app-shell markers. The share used a synthetic token. A populated share was not exercised. |
| Hydration and browser console | BLOCKED | No browser runtime or console was available. HTTP status does not establish hydration health. |

## Reproducible HTTP evidence

For each path below, issue an anonymous GET with `curl.exe -sS -i "http://localhost:3000<path>"`. For protected responses inspect the status and whether the redirect targets sign-in. For public responses inspect rendered HTML for absence of `id="app-sidebar-trigger"` and `data-slot="sidebar-wrapper"` on elements.

| Path | Status | Sign-in redirect | Signed-in shell markup |
| --- | --- | --- | --- |
| `/` | 307 | Yes | Absent |
| `/c/phase-b-acceptance-probe` | 307 | Yes | Absent |
| `/dashboard` | 307 | Yes | Absent |
| `/maps` | 307 | Yes | Absent |
| `/audio` | 307 | Yes | Absent |
| `/audio/phase-b-acceptance-probe` | 307 | Yes | Absent |
| `/sign-in` | 200 | No | Absent |
| `/share/phase-b-acceptance-probe` | 200 | No | Absent |

The synthetic IDs verify anonymous handling before record lookup. They do not establish access to a real conversation, recording or shared record.

## Regression checks and defects

- `bun test --reporter=dots` passed all 393 tests across 79 files.
- `node node_modules/typescript/bin/tsc --noEmit --incremental false` passed.
- Focused ESLint passed for the shared layout, relocated page files, shell, sidebar, sheet, and conversation view.
- The production build passed during implementation and was not rerun in this acceptance pass because no source fix was made.
- No reproducible defect was found in the checks that ran. This pass changed only QA documentation.

The blocker is an accessible browser with an existing authorized test session. Phase C remains gated on the missing signed-in acceptance evidence. See the [test report](CHATGPT_REFERENCE_UI_TEST_REPORT.md) and [implementation progress](CHATGPT_REFERENCE_UI_IMPLEMENTATION_PROGRESS.md).

## Manual authenticated pass

Preflight confirmed that the existing server at `http://localhost:3000` responds with HTTP 307 for anonymous home and HTTP 200 for sign-in. The working tree already contains modifications, deletions and untracked files. No server restart or application change was needed. Browser observations are pending the tester's use of their existing Chrome account session.

| # | Check | Planned width or mode | Current result |
| --- | --- | --- | --- |
| 1 | Shared shell on Chat, Dashboard, Maps and Audio | 1440 CSS px | BLOCKED |
| 2 | Desktop sidebar expand and collapse | 1440, 1024, 768 CSS px | BLOCKED |
| 3 | Collapsed preference survives reload | 1440 CSS px | BLOCKED |
| 4 | Mobile drawer opens, navigates and dismisses | 390, 320 CSS px | BLOCKED |
| 5 | More and account menus open and close | 1440 CSS px | BLOCKED |
| 6 | Keyboard search using an existing chat | 1440 CSS px | BLOCKED |
| 7 | Escape dismisses menus and drawers | 1440 and 390 CSS px | BLOCKED |
| 8 | Drawer dismissal restores focus | 390 CSS px | BLOCKED |
| 9 | Active states follow the current destination | 1440 and 390 CSS px | BLOCKED |
| 10 | Long conversation titles fit within navigation | 320 CSS px, desktop as applicable | BLOCKED |
| 11 | Dark, light and System theme | 1440 CSS px | BLOCKED |
| 12 | Zoom remains usable | Desktop with responsive mode off, 200% | BLOCKED |
| 13 | Reduced-motion preference is respected | 1440 CSS px and 390 CSS px | BLOCKED |
| 14 | Console is clear of new hydration/runtime errors | Throughout reload and navigation | BLOCKED |

The widths in this table are planned. No actual signed-in observations, screenshots or console evidence have been received. Record each result with the observed width or zoom mode, a short description, and any available evidence with personal data removed.

### Direct verification retry

The existing server handled all eight HTTP probes with the same results above. The Bun suite passed 393 tests across 79 files. Chrome was running, but the Windows Computer Use connection failed because its native pipe was unavailable. The separate browser-control inventory returned no connected browsers. No authorized browser session could be reached, so there are no new viewport observations.

### Post-sign-in evidence

After the tester reported signing in, the running Next.js server log showed HTTP 200 for home and the protected conversation route. This establishes successful server-side route access after sign-in. Both browser-control paths remained unavailable, so shell rendering, navigation interactions, browser console and responsive acceptance remain blocked. Conversation identifiers were omitted from the report.

### Master acceptance retry

Chrome and the existing Next.js server were both running. Browser discovery returned no connected sessions. Windows Computer Use failed to connect to its native pipe. The existing Chrome-owned loopback listener on port 9222 returned HTTP 404 with an empty body for both DevTools discovery endpoints (`/json/version` and `/json/list`), so it did not expose an attachable tab through those endpoints. Chrome and Next.js were left running with their existing state.

All fourteen manual checks in the matrix remain BLOCKED. No viewport, screenshot, browser console or network trace was obtained. No reproducible Phase B defect was observed and no source fix was made. The post-browser regression sequence did not run on this retry. Prior results are recorded in the test report.

### Chrome remote debugging recovery

The original Chrome listener on port 9222 still returned HTTP 404, and inspection found no debugging or explicit profile flags on its owning Chrome process. The original browser and Next.js server were left running. A separate temporary Chrome 158.0.8127.91 profile was launched in a visible window. Its DevTools listener was verified on `127.0.0.1:19226`, both discovery endpoints returned valid JSON, and the local sign-in page was discovered as an attachable target. The target subsequently moved into the normal sign-in flow. Authenticated rendering has not yet been confirmed in the isolated profile. No viewport tests, screenshots or browser regression checks were recorded during connection setup.

### Authenticated browser results

The user completed sign-in in the isolated Chrome profile. DevTools measured all five requested CSS widths using a 900 CSS px viewport height. The following results supersede the blocked rows recorded during setup. Some actions used DOM activation because DevTools pointer input intermittently timed out. This is sufficient evidence for the resulting application state, but does not establish keyboard usability.

| # | Result | Actual observation |
| --- | --- | --- |
| 1 | PASS | Shared shell rendered on Chat, Dashboard, Maps and Audio at 1440 px. Chat composer was present. |
| 2 | PASS | Expanded and collapsed states observed at 1440, 1024 and 768 px. Chat composer remained mounted and no page width overflow was measured in these states. |
| 3 | PASS | At 1440 px the toggle reported collapsed after a fresh reload. |
| 4 | PASS | Drawer opened at 390 and 320 px. At 320 px More → Maps navigated and the drawer closed. |
| 5 | PASS | At 1440 px More opened and displayed the three route links. The Clerk account popover opened and closed. |
| 6 | BLOCKED | Keyboard search through activation, typing and opening a result was not verified end to end. |
| 7 | BLOCKED | A DevTools Escape key dismissed the 390 px drawer. More dismissal by Escape was not verified reliably. |
| 8 | PASS | At 390 px the navigation trigger regained focus when Escape closed the drawer. |
| 9 | PASS | More was active on Maps, Audio and Dashboard. Active state in other navigation contexts was not exhaustively exercised. |
| 10 | BLOCKED | No existing long title suitable for the check was found in the narrow drawer. The 320 px drawer and page did not horizontally overflow with the available content. |
| 11 | BLOCKED | Theme control switched between Dark and Light. System theme behavior was not exercised. |
| 12 | BLOCKED | Actual Chrome 200% zoom was not exercised. The responsive width test was separate. |
| 13 | BLOCKED | Chrome matched the reduced-motion preference and reported a zero-second transition for the inspected control. Both transitions were not observed end to end. |
| 14 | PASS | The completed authenticated Chat and More route runs observed no uncaught runtime exceptions or failed local HTTP responses. There was a JavaScript console warning in a separate reload probe. This is sampled coverage only. |

The 1440 px screenshot shows the corrected collapsed rail and is cropped to exclude private content. [Desktop navigation evidence](CHATGPT_REFERENCE_UI_PHASE_B_DESKTOP_NAV.png)

One Phase B defect was reproduced. At desktop width, collapsing the sidebar clipped the ChaiGPT mark and left a fragment of the wordmark visible. Both were being packed into the icon-sized link. The link now centers a smaller mark, hides the visible wordmark when collapsed and retains an accessible name. The authenticated browser retest confirmed the mark fit inside the control, the visible wordmark was hidden and the link's name was ChaiGPT. No backend, database or provider code changed. Feature workflows such as generation, audio recording and data mutations have not been exhaustively tested.

## Final authenticated acceptance retry · 2026-12-04

The existing signed-in isolated Chrome 158 profile was reused through its loopback DevTools connection. Port 3000 had no listener at preflight, so a local Next.js development server was started. Testing began on an existing conversation. No conversations were created, renamed or deleted for QA. The rows below record the final retry and retain the earlier evidence above.

| Outstanding check | Result | Browser evidence |
| --- | --- | --- |
| A. Keyboard chat search | PASS for the documented keyboard flow; direct shortcut requirement needs matrix clarification | At 1440 � 900 CSS px, Enter on the focused Search chats button moved focus to Search conversations. Typing part of an existing title narrowed the list to one result. Tab reached the result and Enter opened that conversation. Escape from the field cleared the query and restored focus to Search chats. The implementation plan requires keyboard-only flow, and this flow passed. The plan does not specify a direct search shortcut; Ctrl+K did not move focus into search.
| B1. Mobile drawer Escape | PASS | At 390 × 900 CSS px, Escape closed the drawer and returned focus to Open navigation. |
| B2. More menu Escape | PASS | At 1440 × 900 CSS px, Escape closed the menu and returned focus to More. |
| B3. Account menu Escape | PASS | At 1440 × 900 CSS px, Escape closed the Clerk Account panel and returned focus to Open user menu. |
| C. Long conversation title | PASS | An existing 48-character title rendered with an ellipsis at 1440 × 900 and 320 × 900 CSS px. The title box left 8 CSS px before the row action at both widths. The document widths matched their viewports and the mobile drawer's client and scroll widths both measured 239 CSS px. |
| D. Theme behavior | PASS | Light and Dark were selected with the theme toggle and each persisted over reload. The existing System preference was seeded in local storage for this check. It rendered Light, responded to a live Chrome color-scheme media change by rendering Dark, and rendered Dark again on reload with System still selected. The original preference was restored. |
| E. Actual 200% Chrome zoom | PASS | Chrome Settings showed 200% and the un-emulated viewport changed from 1280 × 665 to 640 × 332 CSS px. The device pixel ratio doubled from 1.5 to 3. The shell used its drawer layout at that width. The composer, drawer navigation, More menu and account panel were visible and fit within the viewport. The expanded desktop breakpoint was outside the available zoomed viewport. Chrome zoom was restored to 100%. |
| F. Reduced motion | PASS | The desktop rail emitted width transition events with normal motion and none with reduced motion. On the 390 × 900 drawer, normal motion emitted opacity and slide transition events. Reduced motion rendered the drawer and backdrop with transition-property set to none and emitted no open or close transition events. |
| G. Console and hydration | PASS | After clearing the DevTools log, reloading and exercising Chat, Dashboard, Maps, Audio and the shell controls, the captured diagnostics included no hydration warnings, uncaught exceptions or failed local requests. The console was not clean. Entries included repeated Clerk development warnings and one JavaScript warning whose text was not retained. Server output separately included the existing Clerk route matcher deprecation. Dashboard rendered, but its account trigger was not observed during that route sample. The account menu was verified on Chat. |

No application code changed for this retry. The project plan requires keyboard-only navigation and lists the sidebar and composer shortcuts, but does not define a direct search shortcut. The documented sidebar toggle shortcut is separate, and keyboard activation through the Search chats button was verified. Keep the button-driven keyboard flow as the acceptance requirement unless the owner explicitly adds a direct shortcut to the matrix. Ctrl+K remains unspecified. The historical collapsed-brand fix and its browser retest remain recorded above.

See the [test report](CHATGPT_REFERENCE_UI_TEST_REPORT.md) for the final retry's regression results.


**Classification at the 2026-12-04 retry: PHASE B IMPLEMENTATION COMPLETE � ACCEPTANCE BLOCKED.** At that time the search-shortcut checklist wording was unresolved and the required Bun suite exited 1 on both runs. The blocker resolution below supersedes this historical status.

## Phase B blocker resolution � 2026-12-05

The implementation plan and keyboard settings inventory were checked for a direct search shortcut requirement. Neither specifies one. The Search chats button supports keyboard activation and the complete focus, filter, open-result and Escape-return flow passed in the authenticated browser run above. The checklist should distinguish that verified keyboard flow from an optional direct shortcut. Proposed clarification: �Keyboard-only users can open Search chats, find an existing conversation, open it and return focus with Escape.� A direct search hotkey should be a separate requirement only if the owner explicitly adds it. No search shortcut was invented.

The required regression suite now passes all 394 tests across 79 files. The earlier five Tavily-related timeouts came from test paths that reached the real external usage ledger through the provider guard; the failing tests now stub that ledger per test and restore it in `afterEach`. The realtime cache is also isolated in the affected suites. All four original timeout patterns pass when run separately, the three complete affected files pass together, and no timeout setting was increased. See the updated [test report](CHATGPT_REFERENCE_UI_TEST_REPORT.md).

**Final classification: PHASE B IMPLEMENTATION COMPLETE.** The documented keyboard-only search flow is accepted as verified; the matrix clarification above is proposed for owner review. If a direct search hotkey is intended as a separate acceptance requirement, it remains unimplemented pending that requirement. No application or backend code changed in this resolution; only test isolation and acceptance records changed.