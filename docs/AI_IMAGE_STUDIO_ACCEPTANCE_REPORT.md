# ChaiGPT AI Image Studio — Final Gap-Closure Acceptance

Date: 2026-12-05

## Executive status

| Dimension | Status | Result |
|---|---|---|
| Implementation | PASS, with provider paused | Existing generation/edit/history APIs remain implemented. A fail-closed policy now prevents any image-provider request until pricing and billing limits are verified. |
| Automated verification | PASS WITH CAVEAT | Focused tests, a one-worker full suite, TypeScript, lint and production build pass. The default concurrent `bun test` run timed out two concurrency tests; both pass in isolation and in the one-worker full suite. |
| Authenticated browser acceptance | PARTIAL | Existing signed-in session tested at five viewport widths. History reopening and private output serving were verified. File-picker editing, browser deletion and an empty-history state were not tested. |
| Live provider execution | HISTORICAL PASS; NOT REPEATED | Previous work recorded successful Pollinations generation, editing and two variations. No paid request was made in this acceptance pass. Current account/model availability was not rechecked. |
| Production readiness | BLOCKED | No verified hard cost ceiling, account entitlement verification or end-to-end file-picker editing. |

Full acceptance is not declared.

## Capability results

| Capability | Result | Evidence / limit |
|---|---|---|
| Text-to-image | IMPLEMENTED / BLOCKED | Provider request and private output persistence remain in code. The current authenticated browser POST returned HTTP 503 with the configured pricing/billing safety message before provider execution. |
| Source-image editing | IMPLEMENTED / BLOCKED | Owned attachment and validated direct-upload flows exist. A real file-picker editing workflow was not run because no paid request is permitted while the budget gate is closed. |
| Prompt-based background editing | IMPLEMENTED / NOT LIVE-TESTED | UI now describes this as prompt-based editing, not deterministic segmentation. No live background replacement was attempted. |
| Exact background removal / alpha matte | NOT SUPPORTED | No segmentation service exists. Transparent output is model-dependent and not guaranteed. |
| Variations, maximum four | IMPLEMENTED / BLOCKED | Separate seed-varied requests support the provider's one-image-per-call response shape. No paid variation request was made in this pass. |
| Durable generation history | PASS | Applied Prisma models preserve owner, prompt, model/settings, timestamps, status, variation group and private output references. |
| History reopening | PASS | Signed-in browser reopened a saved history item and confirmed prompt/settings were restored to Create. |
| Individual output | PASS | Owner-scoped output endpoint returned HTTP 200, `image/jpeg`, 177,040 bytes. The browser decoded a saved image at 1024×1024. The browser's native download event was not independently captured. |
| Generation deletion | PARTIAL | Cross-user deletion denial and owner deletion/storage cleanup are covered by automated route tests. Browser deletion was not repeated to avoid deleting existing user-owned history. |
| Existing image-attachment gallery | PARTIAL | The Attachments tab remained mounted. The revised Images selector now filters to active image MIME types; the signed-in account returned no image-bearing conversations, so image preview/delete could not be exercised in the browser. Existing attachment regression tests passed. |
| Empty history | NOT TESTED | The signed-in account already contained two saved generation records; they were preserved. |

## Provider, safety and cost

- Provider: Pollinations.
- Server endpoints: `https://gen.pollinations.ai/v1/images/generations` and
  `https://gen.pollinations.ai/v1/images/edits`.
- Code fallback model pins: `tongyi-mai/z-image-turbo` for generation and
  `microsoft/mai-image-2.7-flash` for editing. Optional server environment
  variables are `POLLINATIONS_IMAGE_MODEL` and
  `POLLINATIONS_IMAGE_EDIT_MODEL`; the API key variable is
  `POLLINATIONS_API_KEY`. No secret values are included.
- Prior-session evidence reported successful generation, edit and two
  variations with the configured key. The current account's entitlement and
  model availability were not rechecked. The current request guard prevents
  live verification without prior budget authorization.
- Pollinations' official documentation says key budgets are checked against
  estimates and warns final charges can exceed the estimate:
  <https://gen.pollinations.ai/llms-full.txt> (retrieved 2026-12-05).
- A reliable maximum cost for the configured account/models/operations could
  not be established. No per-user dollar reservation or reconciliation is
  claimed. `pollinations-images` has `pricingStatus: UNVERIFIED`; execution is
  denied in development and production before provider transport. The route
  also rejects before reading/storing source bytes or creating a generation.
- No production activation, paid request, migration, deployment, commit or
  push was performed in this gap-closure pass.

## Browser acceptance

The existing legitimate signed-in browser session opened `/images`.

| CSS viewport | Create | History | Attachments | Horizontal overflow |
|---:|---|---|---|---|
| 320 px | PASS | PASS: two existing cards, two download links | PASS: tab and filtered empty state | None |
| 390 px | PASS | PASS: two existing cards, two download links | PASS: tab and filtered empty state | None |
| 768 px | PASS | PASS: two existing cards, two download links | PASS: tab and filtered empty state | None |
| 1024 px | PASS | PASS: two existing cards, two download links | PASS: tab and filtered empty state | None |
| 1440 px | PASS | PASS: two existing cards, two download links | PASS: tab and filtered empty state | None |

Additional checks:

- Prompt, operation and settings controls rendered. Source input declared
  `image/png,image/jpeg,image/webp`.
- Background operation explains that it is not deterministic segmentation.
- Tab buttons were increased to a 44 px minimum height after measuring the
  original controls at 32 px.
- Keyboard focus was observed and mobile navigation opened in the existing
  browser session.
- The signed-in history image decoded at 1024×1024; a same-origin fetch of its
  output returned HTTP 200 and image bytes.
- Submitting a harmless text prompt reached the authenticated API and returned
  HTTP 503 with the expected unavailable-provider message. No Pollinations
  request was sent.
- An unauthenticated `GET /api/images/generations` using browser fetch with
  credentials omitted returned an opaque redirect, consistent with auth
  protection.
- The account had no active image-bearing conversations after applying the
  new image-only selector, so attachment previews/actions were unavailable
  for browser acceptance.
- After browser checks, the Images empty-state copy was clarified to say
  "image attachments"; that copy-only update was not separately rechecked in
  the browser.
- The first hot-reload session briefly showed a Next.js development overlay
  involving an existing inline theme script in `app/layout.tsx`; a fresh
  development-server restart restored `/images`. That unrelated root-layout
  file was not changed. Expected Clerk preload warnings and HMR-aborted
  requests were also observed.
- Five screenshots were captured in session artifacts:
  `ai-image-studio-{320,390,768,1024,1440}.png`.
- File-picker source selection/editing, browser deletion, light-theme
  appearance, background replacement and a second-account browser test remain
  unverified. No second account was created or impersonated.

## Security review and automated ownership evidence

The independent security review reported no actionable vulnerabilities in
ownership enforcement, upload validation, storage/download access, provider URL
handling, budgets/rate limits/concurrency or deletion lifecycle.

Focused automated API tests verify that:

- another user's history is not listed, even when a caller-supplied owner ID is
  present;
- another user's generation metadata and deletion return 404;
- another user's output is not served from storage;
- an owner can soft-delete their generation and its private output is removed.

Two-account browser testing remains unavailable. Source URLs are not accepted
from clients; source attachment lookups use the server-derived owner. Provider
credentials remain server-side, output bytes are signature-checked and stored
privately, and temporary provider URLs are not returned to browser clients.

Verification caveat: the focused concurrency tests pass alone (6/6) and the
complete suite passes with `--max-concurrency=1` (412/412). The default
concurrent `bun test` command timed out the same two 5-second concurrency
tests on two runs; see the test report for exact output. This is recorded as
timing-sensitive rather than treated as a clean default-suite pass.

## Database verification

Verified models: `ImageGeneration` and `ImageGenerationOutput`.
The applied migration is `20261205105600_ai_image_studio`.

- `ImageGeneration.userId` references `User.id` with cascade deletion.
- `ImageGeneration.parentId` is a self-reference with `SET NULL`.
- Outputs reference both generation and owner with cascade deletion.
- History/owner/output/group/status indexes and unique storage-key index exist.
- Both generation and output records support soft deletion.
- Object storage cleanup is attempted after deletion and failed generation.

Read-only command:

```text
bunx prisma migrate status
```

Final successful output:

```text
27 migrations found in prisma/migrations
Database schema is up to date!
```

One retry briefly returned `P1001` because the configured database host was
unreachable; the subsequent retry succeeded. No migration was created or run.

## Remaining blockers

1. Verify model-specific pricing, account balance/permissions, entitlement and
   worst-case charges from authoritative account data.
2. Design a hard server-side daily/monthly money budget, atomic reservations,
   partial/failure/timeout accounting and retry reconciliation; do not treat a
   provider key's estimated budget as a hard cap.
3. Keep image generation disabled until item 2 is implemented and tested.
4. Perform real browser file-picker editing, background behavior, deletion and
   attachment preview/actions only when the safety gate allows it.
5. If a second legitimate Clerk account becomes available, perform browser
   cross-account acceptance without creating or impersonating one.
