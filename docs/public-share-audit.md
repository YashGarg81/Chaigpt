# Public Share Links And Collaboration Audit

**Phase 0 status:** audit complete; no public-share or collaboration implementation changes were made in this task.

## Stack And Conventions

- Next.js App Router, React 19, strict TypeScript, Bun tests/scripts, Prisma 7 with PostgreSQL/Neon, Clerk authentication.
- Local shadcn-style UI primitives, Tailwind v4, Lucide icons, Sonner toasts, Streamdown rendering.
- Existing auth primitives: `auth.protect()` and `requireUser()`.
- Existing persistence: shared `prisma` client in `lib/db.ts`.
- Existing rate limiting: `lib/rate-limit.ts`.
- Existing tests: Bun unit/integration tests and Playwright authenticated E2E.

## Existing Share Data Model

The repository already has a `ConversationShare` model and related migrations. The current share record stores an opaque token hash, owner/conversation relation, title, snapshot JSON, password hash, expiration, revocation, and display-title settings. This is not the exact separate `shared_links`/`shared_snapshots` schema proposed in the brief.

The snapshot sanitizer in `features/share/utils/share-snapshot.ts` allowlists user/assistant roles, content, optional IDs/timestamps, and optional attachment metadata. It strips system/tool roles and rechecks source message roles. The brief requires only role, text, and timestamp; attachment metadata therefore needs an explicit decision before changing the contract.

Relevant message fields are persisted in Prisma and include content, role, timestamps, parts/tool metadata, branch/generation relationships, and attachment relations. Safe public fields are limited to role, visible text, and timestamp. Private fields include system prompts, tool calls/results, model settings, internal IDs where not needed, attachments/files, memory/project instructions, account identity, and generation metadata.

## Existing Routes And UI

- `/share/[token]`: public share page in `app/share/[token]/page.tsx` and `features/share/components/shared-conversation-view.tsx`.
- `GET/POST /api/share/[token]`: public snapshot read/password unlock.
- `POST /api/share/[token]/continue`: authenticated fork-on-continue with durable idempotency and Redis coordination.
- `DELETE /api/shares/[shareId]`: authenticated owner revocation.
- `ShareDialog`: existing authenticated share management/create UI used from the chat view.
- `/c/[id]`: normal authenticated conversation route with ownership/membership checks.
- `/join/[token]`: existing collaboration invitation acceptance page.
- Collaboration APIs/components already exist for invitations, membership, presence, generation, and workspace permissions.

## Existing Security Primitives

- Share tokens are hashed for lookup in `features/share/utils/tokens.ts`; token generation and password hashing helpers exist.
- Public read is rate-limited by sanitized client IP. Password attempts have a separate stricter limit.
- Fork requires Clerk authentication, rechecks source activity, expiration/revocation/password, and uses durable DB idempotency plus Redis retry coordination.
- Shared snapshots are sanitized and source roles are rechecked before serving.
- Queries are owner/member scoped in existing share and conversation paths.
- Existing provider/tool output is sanitized through Streamdown and existing rendering conventions.

## Confirmed Gaps Against The Brief

1. Public revoked/expired/deleted/unknown links currently return different status codes/messages (`404` versus `410`), while the brief requires byte-identical neutral `404` responses.
2. Public responses do not yet show the exact noindex/referrer/CSP header contract in the inspected route.
3. The public UI has a loading text state rather than the requested sidebar/chat skeleton system and does not show the requested memory-isolation notice/report flow.
4. The public page currently supports continue, but suggestion auto-send, safe login-return preservation, and full fork divider semantics require verification.
5. A manage-links screen/list endpoint is not fully inventoried as a dedicated route; the existing `ShareDialog` manages shares in context.
6. Share creation/refresh endpoint details must be audited against the exact requested `POST /api/share` contract and changed-snapshot confirmation flow.
7. Share reports, moderation notification, audit events, and admin disable flow were not found as a complete public-share path.
8. Locking is not a public-share feature in the current data model; adding it requires a separate contract decision.
9. Account deletion and chat deletion linkage to share revocation/snapshot retention require explicit tests and data-retention decisions.
10. CSRF protection for all new state-changing endpoints must follow the repository's existing mechanism; no separate generic CSRF middleware was established by this audit.

## Collaboration Findings

The repository already contains collaboration foundations: invitation acceptance, membership/role checks, presence hooks, durable generation, generation cancellation, Redis chat locks, and collaboration components. The existing implementation is not automatically proof of the Phase 6 product contract. Required verification remains for monotonic message sequencing, per-chat turn queueing/batching, participant attribution, reconnect replay, event authorization after removal, participant limits, and memory isolation.

The existing Redis lock is coordination only; PostgreSQL remains the durable authority for conversation/message state. Any new collaboration schema or message fields require separate migration approval.

## Open Questions

1. Should existing `ConversationShare` be extended, or should the exact separate link/snapshot/report models be introduced?
2. Are safe attachment metadata fields intentionally public, or must snapshots contain only role/content/timestamp?
3. Should current password/expiry behavior remain, and how should neutral 404 semantics interact with password-protected links?
4. What existing moderation/audit destination should receive reports?
5. Which exact login return mechanism is approved for logged-out fork continuation?
6. Is `Lock` a required share feature or only a visual reference-menu item?
7. Is live collaboration implementation authorized separately after its transport/data audit?

## Proposed Phases

1. Resolve the open data/security questions and approve the existing-model versus new-model choice.
2. Add focused unit tests for token generation, sanitizer allowlist, neutral error responses, and safe return URLs.
3. Implement API contract corrections and headers with owner/rate-limit/CSRF tests.
4. Implement manage-links, report, neutral public page states, notices, and accessibility behavior.
5. Implement fork suggestion/divider/memory isolation only after its persistence contract is approved.
6. Run integration/E2E/share security regression suites.
7. Perform a separate collaboration transport/data audit before any Phase 6 changes.

## Approval Gate

No implementation should begin until the open questions above are resolved, especially the snapshot schema/attachment policy, neutral 404 behavior, retention rules, and CSRF/reporting contract.
