# ChaiGPT reference UI backend changelog

## Phase B Â· Shared shell

| Area | Effect |
| --- | --- |
| Server layout | `app/(root)/layout.tsx` reads the existing `sidebar_state` cookie. Only the exact value `false` requests a collapsed initial desktop layout. |
| Authentication | Moved UI pages now inherit the existing layout's Clerk protection and onboarding path. The proxy policy, route-specific auth checks and API authorization are unchanged. Public share and sign-in continue using their existing layouts. |
| Existing database access | Entering the shared layout directly through Dashboard, Maps or Audio can now invoke the existing `onBoard()` user synchronization. No query logic, models, schema, indexes or migrations were changed. |
| APIs and services | No route handler, server action, provider, rate limit, ownership check or persistence implementation changed. |
| Security | Sidebar cookie controls presentation only. Server session identity remains authoritative. |

The [progress report](CHATGPT_REFERENCE_UI_IMPLEMENTATION_PROGRESS.md) lists changed files and UI work. The [test report](CHATGPT_REFERENCE_UI_TEST_REPORT.md) lists command results and unverified access paths.

## Final authenticated acceptance retry Â· 2026-12-04

The retry exercised the existing authenticated chat, Dashboard, Maps and Audio routes. No backend, Clerk authorization, provider, schema or migration changes were made. Ola Maps remains the sole maps provider and live MCP transport remained disabled. No user conversations were created, renamed or deleted for testing. The development server emitted the existing Clerk route matcher deprecation. Details are in the [acceptance report](CHATGPT_REFERENCE_UI_PHASE_B_ACCEPTANCE.md) and [test report](CHATGPT_REFERENCE_UI_TEST_REPORT.md).


## Phase B blocker resolution · 2026-12-05

No backend or database behavior changed. The test suites mock the existing Prisma external-usage ledger and realtime cache within their setup and restore the original adapters after each test. No schema, migration, provider, API or production service changes were made. The test diagnosis and verification results are recorded in the [test report](CHATGPT_REFERENCE_UI_TEST_REPORT.md).

## Phase C - 2026-12-05

Phase C added only the owner-scoped attachment conversation selector and a non-secret GitHub OAuth configuration availability field. Existing attachment, automation, integration credential and tool-registry contracts were reused. No schema or migration was changed by Phase C. See [Phase C backend changelog](CHATGPT_REFERENCE_UI_PHASE_C_BACKEND_CHANGELOG.md) and [Phase C implementation](CHATGPT_REFERENCE_UI_PHASE_C_IMPLEMENTATION.md).

## Phase D - 2026-12-05

No backend or database contract changed. Profile, memory, archive, account export and account deletion continue through the existing authenticated owner-scoped APIs/server actions. Dashboard was consolidated onto the already mounted custom theme provider; appearance also saves through the existing profile API. See [Phase D backend changelog](CHATGPT_REFERENCE_UI_PHASE_D_BACKEND_CHANGELOG.md).
