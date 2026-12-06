# ChaiGPT AI Image Studio — Final Gap-Closure Report

Date: 2026-12-05

## Outcome

The final gap-closure work is implemented, but full acceptance remains
incomplete. The provider execution guard is fail-closed while Pollinations
pricing and a reliable hard cost ceiling remain unverified. The application
does not make provider requests while this guard is closed.

The complete 412-test suite passes with one test worker. The default
concurrent `bun test` command timed out two concurrency tests on two runs;
those tests pass individually and as part of the one-worker full suite.
Authenticated browser acceptance remains partial, and live provider execution
was intentionally not attempted in this pass.

## Changes completed

- Provider policy now denies providers with `pricingStatus: UNVERIFIED` in all
  environments. The image-generation route checks that policy before parsing
  or storing source data, creating history, or contacting the provider.
- Added a regression test proving the provider callback is not invoked when
  pricing remains unverified.
- Added owner-isolation coverage for history listing, generation detail and
  deletion, output retrieval, and owner deletion/storage cleanup.
- The Images attachment selector now returns conversations with active
  `image/*` attachments only. Its empty state distinguishes missing image
  attachments from missing attachments generally.
- Updated Studio wording so prompt-based background editing is not presented
  as deterministic segmentation. Studio tab targets have a 44px minimum.
- Resolved the two reported `prefer-const` lint findings and removed the
  unused test import.
- Updated the implementation plan, feature matrix, historical audit status,
  and acceptance report to reflect current implementation and remaining
  blockers.

## Verification

| Check | Result |
|---|---|
| Focused Image Studio, ownership, attachment and provider-policy tests | 38 pass, 0 fail, 109 expectations across 6 files |
| Full `bun test` with default concurrency | 410 pass, 2 fail; both failures were 5-second timeouts in concurrency tests |
| `bun test --max-concurrency=1` | 412 pass, 0 fail, 1,721 expectations across 84 files |
| Isolated timed-out tests | 6 pass, 0 fail, 33 expectations across 2 files |
| `bun run lint` | Exit code 0 |
| `bunx tsc --noEmit --incremental false` | Exit code 0 |
| `bun run build` | Exit code 0; Next.js 16.4.6 generated all 49 static pages |
| `bunx prisma migrate status` | 27 migrations found; database schema is up to date |

The default-concurrency timeout results repeated when the full test suite was
run without other checks running. The same six concurrency tests passed when
isolated, and the full suite passed with one test worker. This points to
timing sensitivity under the default run; it is not reported as a clean
default-suite pass.

The first final migration-status attempt returned `P1001` because the
configured database host was unreachable. A subsequent read-only retry
succeeded. No migration was created or run.

## Browser and provider evidence

The existing legitimate signed-in browser session was tested at 320, 390,
768, 1024 and 1440 CSS pixels. No horizontal overflow was observed. Create,
History and Attachments views rendered; the account had two existing
generation records, which were preserved. Reopening restored the prompt and
settings. A stored output decoded at 1024×1024, and its same-origin output
request returned HTTP 200 with `image/jpeg` bytes.

A harmless authenticated submission returned HTTP 503 with the intended
provider-unavailable safety message. No Pollinations request was sent. The
account had no conversations with active image attachments, so image
preview/download/deletion could not be exercised through the Attachments tab.
The empty-history state, real file-picker editing, browser deletion, live
background replacement, second-account browser testing, and light-theme
appearance remain unverified. Five viewport screenshots are retained in the
session artifacts, not in the repository.

The source-image picker accepts PNG, JPEG and WebP. Browser tests did not
perform a paid generation/edit. Current model availability and account
entitlement were not rechecked.

## Remaining blockers

1. Establish authoritative model-specific pricing, account entitlements and
   worst-case charges.
2. Implement and test a hard server-side money budget with atomic reservation
   and failure, timeout, partial-variation and retry reconciliation.
3. Keep provider execution disabled until the cost controls are established.
4. Complete browser acceptance for file-picker editing, background behavior,
   deletion and image-attachment actions when safely testable.
5. Test cross-account browser isolation only with a second legitimate account.

The provider key previously shared in chat should be rotated before any future
provider use. No key value is included here.

## Scope guarantees

No Prisma schema or migration was changed in this gap-closure pass. No
production activation, paid request, deployment, commit or push was
performed. Existing unrelated worktree changes were preserved.

