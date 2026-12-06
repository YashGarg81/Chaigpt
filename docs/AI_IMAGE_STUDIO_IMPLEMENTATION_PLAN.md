# ChaiGPT AI Image Studio — As-Built Plan and Remaining Gates

Date: 2026-12-05

## Current implementation

The approved provider is Pollinations. The existing `/images` route mounts the
studio and retains the conversation attachment gallery in its Attachments tab.
Generation, editing, variation, history, output download and deletion routes are
implemented. The database migration `20261205105600_ai_image_studio` is applied.

The provider integration uses:

- `POLLINATIONS_API_KEY` (server-only)
- `POLLINATIONS_IMAGE_MODEL` (optional text-to-image pin; code fallback:
  `tongyi-mai/z-image-turbo`)
- `POLLINATIONS_IMAGE_EDIT_MODEL` (optional edit pin; code fallback:
  `microsoft/mai-image-2.7-flash`)

No key values belong in this document, client bundles, logs or browser responses.

## Safety gate and spending

Pricing and billing semantics for the configured account/models have not been
verified sufficiently to calculate a conservative maximum per generation.
Pollinations' official documentation describes key budgets, but also warns
that a final charge can exceed the budget estimate. The existing
`ExternalApiUsage` ledger records provider calls; it is not an atomic monetary
reservation system and must not be presented as one.

Accordingly, `pollinations-images` has `pricingStatus: UNVERIFIED`, and the
provider execution guard rejects unknown pricing in every environment before
calling the provider. The generation API returns HTTP 503 before reading or
storing a source image, creating history rows, or making provider requests.
No monetary budget reservation is implemented. Paid generation remains
disabled until pricing/billing can be verified and a hard reservation design is
approved and tested. No schema change or migration is needed for this
fail-closed gate.

Official billing reference:
<https://gen.pollinations.ai/llms-full.txt> (authentication section; retrieved
2026-12-05). Public model catalog:
<https://gen.pollinations.ai/models>. Neither source verifies account-specific
entitlement, current model availability for the configured key, or a hard
maximum charge for this integration.

## Data and security design

- `ImageGeneration` stores owner, operation, prompt, provider/model, settings,
  variation group, status, timestamps and soft-deletion state.
- `ImageGenerationOutput` stores owner-scoped private object keys, MIME type,
  size, checksum, position, status and soft-deletion state.
- Migration: `20261205105600_ai_image_studio`; no additional migration is
  planned or created for this gap-closure work.
- The provider uses the official OpenAI-compatible endpoints:
  `/v1/images/generations` and `/v1/images/edits`.
- Source inputs are direct multipart uploads or server-loaded owned
  attachments; arbitrary client image URLs are not accepted.
- Source and output byte signatures, supported image formats and size ceilings
  are validated. Provider results are stored privately; temporary provider
  URLs are not returned to the browser.
- History, detail, delete and output routes derive identity through Clerk and
  `requireUser()`, and constrain both generation and output ownership.
- The maximum variation count is four. Pollinations responses provide at most
  one image per request, so the implementation makes separate seed-varied
  calls when enabled.

## Capability limits

- Background operations are prompt-based image edits. They do not provide
  deterministic foreground segmentation or guaranteed transparent mattes.
- Transparent output depends on the selected model and format; it is not
  guaranteed by the application.
- Existing generation records remain readable/downloadable while new provider
  calls are paused.
- The Images attachment selector filters to conversations containing image
  attachments; the Library selector remains conversation-scoped and includes
  other attachment types.
- No global attachment index, new storage provider, separate tool registry,
  provider or dependency was added.

## Acceptance sequence and gates

1. Keep all provider calls blocked while model pricing/account entitlement is
   unknown. Do not retry paid calls or treat the variation cap as a cost cap.
2. Verify model-specific prices, account permissions, key budget behavior and
   commercial eligibility from authoritative account/provider sources.
3. Design and test per-user daily/monthly atomic reservations, reconciliation,
   failure handling and retry accounting before enabling paid execution.
4. Re-run automated tests, TypeScript, lint, production build and read-only
   migration status.
5. Use an existing legitimate signed-in browser session for responsive and
   non-billing UI checks. Do not impersonate users or make paid requests
   without the preceding budget gate.

## Environment variables

- Required when provider execution is approved: `POLLINATIONS_API_KEY`
- Optional model pins: `POLLINATIONS_IMAGE_MODEL`,
  `POLLINATIONS_IMAGE_EDIT_MODEL`
- Existing storage and limiter configuration remains unchanged:
  `STORAGE_BACKEND`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`,
  `S3_SECRET_ACCESS_KEY`, `UPSTASH_REDIS_REST_URL`,
  `UPSTASH_REDIS_REST_TOKEN`

No production activation, deployment, commit, push or additional migration is
authorized by this plan.
