# ChaiGPT AI Image Studio - Phase A Audit

Date: 2026-12-05

> Historical Phase A snapshot. Provider approval and Phase B implementation
> happened afterward. Current implementation, migration and acceptance status
> are recorded in `AI_IMAGE_STUDIO_IMPLEMENTATION_PLAN.md` and
> `AI_IMAGE_STUDIO_ACCEPTANCE_REPORT.md`.

## Scope and stopping condition

This document is a read-only Phase A audit. No provider was activated, no Prisma model or migration was added, and no credential was requested or configured.

## 1. Existing `/images` route and attachment UI

- `app/(root)/images/page.tsx` is a thin wrapper around `features/attachments/components/attachment-library.tsx` with `imagesOnly`.
- The existing page is conversation-scoped. It lists conversations owned by the signed-in database user, requires one of those conversations to be selected, and filters all returned attachments to image MIME types.
- The UI supports grid/list views, filename/MIME search, preview, download and confirmed deletion.
- The page explicitly says image generation and generated-image history are unavailable.
- Library and Images share the attachment library and `components/ui/workspace-page-header.tsx`.
- Existing behavior must remain intact. The implementation should add a studio/history surface alongside it rather than replacing attachment browsing.

## 2. Attachment APIs

- `GET /api/attachments/conversations` uses Clerk protection, resolves the database user, rate limits the request and selects only owned, non-deleted conversations containing at least one active attachment.
- `GET /api/attachments` requires an owned, non-deleted conversation and owner-matching attachments.
- `GET /api/attachments/[id]?preview=1` returns inert preview metadata.
- `GET /api/attachments/[id]` serves private bytes from storage with `private, no-store`, `nosniff`, sanitized filenames and owner checks.
- `DELETE /api/attachments/[id]` verifies ownership, soft-deletes the database row and best-effort deletes object storage.
- Uploads enforce a 20 MB per-file limit, 5 files per message, 50 attachments and 200 MB per conversation, extension/MIME allowlists and magic-byte validation.
- Allowed image formats are PNG, JPEG and WebP.

## 3. Storage

- `lib/storage.ts` provides one `StorageProvider` interface with local private storage and S3-compatible storage implementations.
- Local storage is private under `.chai-storage` and rejects traversal keys. It is unsuitable for durable production use.
- Production serverless mode requires `STORAGE_BACKEND=s3` and `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`.
- S3 use signs requests, requires HTTPS, rejects credential-bearing endpoints and supports private put/get/delete operations.
- `createStorageKey(ownerId, conversationId, ext)` produces owner-scoped keys. Generated images should instead use an owner-scoped key prefix such as `image-generations/<userId>/<generationId>/...`.
- The existing cleanup route removes orphaned/soft-deleted attachment objects; a generation cleanup path may reuse the same storage provider but needs dedicated generation/output lifecycle handling.

Conclusion: the existing private storage architecture is reusable and adequate for durable output bytes if production uses S3. Existing storage records are not sufficient to describe standalone generation history.

## 4. Prisma assessment

Existing image-relevant models:

- `Attachment`: owner, conversation, storage key, MIME type, size, checksum, processing status and metadata.
- `ConversationGeneration`: chat generation ledger, tied to a conversation and chat message generation lifecycle.
- `ExternalApiUsage`: provider usage ledger with request id, provider, service, operation, status and cost fields.
- `UserQuota` / `QuotaReservation`: token quota, not image cost or image count quota.

Why no existing model is sufficient:

- `Attachment` is conversation-required and message-oriented; it cannot safely represent standalone studio prompts/settings, provider/model metadata or complete generation status.
- `ConversationGeneration` is tied to durable chat generation and is not an image-generation history model.
- `ExternalApiUsage` is an accounting ledger, not a history or output reference model.
- `UserQuota` is text-token-based and cannot prevent unbounded image-provider spend.

Database decision: a migration is required. The smallest design is a generation model plus an output model. This provides ownership, prompt/settings, provider/model metadata, variation grouping, partial success, timestamps and soft/hard deletion.

## 5. Authentication and authorization

- Clerk protects server routes and `requireUser()` resolves the database `User` from `clerkId`.
- Server-derived `user.id`, never a browser-provided user id, must be used for image history and downloads.
- Existing attachment routes verify both owner and conversation ownership.
- Generation routes should verify `userId` on list, detail, source, preview/download, reopen and delete operations.
- Public URLs, provider-returned URLs and provider file ids must not be exposed directly to browser code.

## 6. Rate limits, quotas and usage accounting

- `checkRateLimit` supports Upstash Redis distributed fixed windows and a memory fallback for development. Production fails closed if Redis is unavailable.
- `enforceApiRateLimit` applies route/user limits.
- `executeWithProviderGuard` provides activation checks, per-user/global provider limits, distributed concurrency, distributed circuit breaking, timeout, bounded retry, Retry-After handling and external usage accounting.
- `ExternalApiUsage` records provider calls and can hold estimated/actual cost status.
- Image requests need a dedicated generation-cost budget; the existing token quota does not measure provider images and must not be repurposed as if it did.
- For Phase B, add image-specific per-user daily/request/variation limits and a per-request maximum variation count, independent of text quota.

## 7. Provider guards and environment conventions

- Provider policies centralize provider id, service, required environment variables, limits, concurrency, timeout, retry count, activation and pricing status.
- Provider activation in development is limited to explicit dev-permitted policies. Production additionally requires verified pricing/commercial eligibility and entitlement.
- Environment variables are read only on the server and no key value is passed to the browser.
- Existing server-side key conventions include `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `OPENAI_API_KEY`, `TAVILY_API_KEY`, `OLA_MAPS_API_KEY`, `S3_*` and `CRON_SECRET`.

## 8. Existing image and UI capabilities

- Existing chat multimodal vision accepts PNG, JPEG and WebP, with a 10 MB vision size limit in `validateImageInput`.
- Existing attachment validation accepts PNG, JPEG and WebP and validates magic bytes.
- Existing UI primitives include Base UI dialogs, buttons, inputs, sheets and Tailwind semantic tokens.
- Existing responsive patterns use 320/390/768/1024/1440 breakpoints, grid/list modes, retry states and `role=alert`/`role=status`.
- `/images` can be expanded without changing attachment routes or introducing a second gallery framework.

## Phase A result

- Existing attachment browsing: reusable.
- Private storage: reusable.
- Provider guard/ledger/rate-limit primitives: reusable.
- Image generation, editing, background operations, variation output and durable standalone history: missing.
- Schema, provider configuration and provider execution are blocked until provider approval.
