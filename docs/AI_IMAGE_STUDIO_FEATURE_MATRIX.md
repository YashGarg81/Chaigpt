# ChaiGPT AI Image Studio — Current Feature Matrix

Date: 2026-12-05

| Capability | Classification | Current evidence and limit |
|---|---|---|
| Existing conversation attachment gallery | PASS / Existing | Still mounted in the Images Attachments tab; authenticated conversation choices and owner-scoped attachment routes are reused. The Images selector now filters to conversations containing active image MIME types. |
| Private image storage | PASS / Reusable | Generation sources and outputs use the existing private `lib/storage.ts` provider and owner-scoped object keys. Production storage remains subject to existing S3 configuration requirements. |
| Clerk identity and ownership | PASS | Server identity is resolved with `auth.protect()` and `requireUser()`. List/detail/delete/output routes constrain data to the signed-in user. Automated owner-isolation API tests cover history, metadata, deletion and output serving. |
| Text-to-image | IMPLEMENTED / BLOCKED | Pollinations generation request, output validation, private storage and history exist. Provider calls now fail closed with HTTP 503 because pricing/billing is unverified. |
| Source-image editing | IMPLEMENTED / BLOCKED | Pollinations edit endpoint accepts a validated direct upload or owned attachment. Paid provider execution is disabled; browser file-picker end-to-end editing was not completed. |
| Variations | IMPLEMENTED / BLOCKED | Server maximum is four; separate seed-varied calls are used because provider API returns at most one output per request. No request is sent while pricing is unverified. |
| Background replacement | PROVIDER-DEPENDENT / BLOCKED | Prompt-based background editing is available in the implementation when enabled. It is not a deterministic segmentation operation and was not live-tested in this acceptance pass. |
| Exact background removal/alpha matte | MISSING | No segmentation provider or deterministic matte workflow exists. Transparent output is model-dependent and not guaranteed. |
| Durable generation history | PASS | `ImageGeneration` and `ImageGenerationOutput` use the applied migration `20261205105600_ai_image_studio`. |
| History reopening | PASS | Reopen restores saved prompt and settings in the studio; existing browser test confirmed the form was populated. |
| Individual output download | PASS | Same-origin, owner-scoped output endpoint served private image bytes; authenticated browser image element decoded the stored result. |
| Generation deletion | IMPLEMENTED / NOT TESTED IN THIS PASS | Confirmed soft-delete and storage cleanup route exists. Existing user history was preserved during acceptance; destructive browser deletion was not repeated. |
| Monetary budget reservation | BLOCKED / Fail closed | Public billing documentation warns the final charge can exceed the estimate. No reliable maximum per operation/account was established. The provider guard blocks all environments before provider requests; no dollar reservations are claimed. |
| Responsive UI / no horizontal overflow | PASS for checked layout | Authenticated existing browser checked at 320, 390, 768, 1024 and 1440 CSS pixels; body scroll width matched client width at each width. |
| Authenticated browser file-picker edit | BLOCKED | No paid request was made because the monetary guard remains closed. |
| Two-account browser ownership acceptance | BLOCKED | No second legitimate signed-in account was available. Automated owner-isolation API tests passed. |
| Production readiness | BLOCKED | Pricing, account entitlement, paid budget reservation, and full file-picker/edit acceptance remain outstanding. |

## Provider and configuration

Primary provider: Pollinations. The server-side variable is
`POLLINATIONS_API_KEY`; optional model pins are `POLLINATIONS_IMAGE_MODEL` and
`POLLINATIONS_IMAGE_EDIT_MODEL`. Code fallbacks are `tongyi-mai/z-image-turbo`
for text-to-image and `microsoft/mai-image-2.7-flash` for editing. These source
pins do not establish availability for the configured account.

## Migration

The only AI Image Studio migration is `20261205105600_ai_image_studio`.
Read-only Prisma status reported that all 27 migrations are applied and the
database schema is up to date. No migration was added for this gap-closure pass.
