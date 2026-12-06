# Stage 1 Acceptance QA Prerequisites Audit

Read-only; no app/schema/migration/DB/Redis changes; no account creation/deletion; no secrets shown; no blocked tests run; no Stage 2. 

## Environment / auth (Clerk)
- `proxy.ts` `clerkMiddleware`; public `/sign-in`, `/share(.*)`, `/api/share(.*)`; API route itself `await auth.protect()`; `requireUser()` Clerk `userId`→`prisma.user` `clerkId`, onboard; `POST /api/share/[token]/continue` recipient `requireUser`, **not** public token alone. `/c/[id]`. `NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in`; `app/(auth)/sign-in`. 
- Config present (names only, values not shown): `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `NEXT_PUBLIC_CLERK_SIGN_IN_URL`; Clerk **test key prefixes** `pk_test_`/`sk_test_`. `NEXT_PUBLIC_APP_URL` not set. `NODE_ENV` unset in shell; local `next dev` `http://localhost:3000`. **Development vs staging/production not verified; no production assumed.**
- `@clerk/nextjs`,`@clerk/backend`,`@clerk/react`. `__tests__` `phase3-3-1-two-user-security`,`phase3-3-1-redis-concurrency`,`phase3-3-1-xss`,`workstream10-*`. No checked-in browser E2E/Clerk test harness in repo `__tests__`.
- **Two separate QA accounts already existing: not verifiable; none created.** No `CLERK` user-list inspection via API performed. **Not simulated with one session.** 

### Safe exact procedure (requires prerequisites already available; no credentials requested)
1. Use a **non-production** Clerk test instance + **non-production** QA Postgres/Neon + **isolated QA Redis** + QA app origin; never real users. Two genuinely separate, pre-existing, QA-authorized Clerk users **A**/**B** (no account creation/deletion by this audit). 
2. Start app `bun run dev` (`http://localhost:3000`) or QA staging. Sign A and B in **separately** at `/sign-in` in two isolated browser contexts/profiles (separate cookies/storage). No sharing cookies. 
3. A (authenticated) creates disposable QA conversation + messages + share via existing UI/`POST /api/conversations/[id]/shares`, captures returned `token` + `id` (shareId) once. 
4. B separate session calls `POST {origin}/api/share/{token}/continue` `Content-Type: application/json`, valid `Cookie` for B only; body `{"password":...if any,"clientRequestId":"qa-fixed-key"}`; no `userId`/`recipientUserId`. 
5. Cleanup only QA-owned rows/keys afterwards; no global flush. 

## Real HTTP concurrency test prerequisites
- One QA A + at least QA B authenticated independently (same recipient B for N=8). Actual app + actual `POST /api/share/[token]/continue`, not direct `buildSharedContinuationCopy`, no mocked Clerk/Prisma/Redis. `auth.protect`. 
- QA share active + valid pw/expiry/not revoked + source `deletedAt null`; share `snapshotJson`; `tokenHash`. `clientRequestId` `"qa-http-8"`. `NODE_ENV` non-prod. `checkRateLimit('share:continue:'+user.id,10,60s)` — **N=8 plus creation/retry attempts can exceed 10/min**; use fresh QA scope and isolated rate-limit namespace; no claim bypass. 
- Record all statuses/bodies; `Retry-After` on `pending` 409; `503` fail-closed; `409 pending` retryable. Successful/retry `conversationId` eventual same. `duplicate/reused/recovered`. 
- Post Neon queries `ConversationContinuation where scopeKey`, `Conversation`, `Message`; exactly one scope row + conversation + intended message set; source unchanged. Different recipient + `clientRequestKey`. 
- **Status: BLOCKED.** No safe two+ separate Clerk-auth sessions; no run; prior real-DB helper N=8 not substituted. 

## Redis QA isolation
- `lib/redis.ts` `Redis.fromEnv()` `@upstash/redis` **Upstash Redis REST**; env `UPSTASH_REDIS_REST_URL`,`UPSTASH_REDIS_REST_TOKEN`; `redis.set(...{nx,ex})`, `get`, `eval` Lua; `lib/rate-limit.ts` separate `/pipeline` `INCR`+`PEXPIRE`, `share:continue...`,`share:get`,`share:pw`,`share:create`. `RELEASE_PENDING_LUA`,`RECORD_CREATED_LUA`,`COMPLETE_LUA`,`RELEASE...`; **Lua supported**. 
- `idKey=share:{shareId}:recipient:{userId}:request:{clientRequestKey}`; values `pending:{uuid}`,`created:{owner}:{conv}`,`done:{conv}`; pending `ex=60`; done `ex=86400`. 
- Configured Redis **present** (not tested, secrets not shown). No **dedicated test database, separate QA instance, or app-enforced QA namespace**; shared production cannot be used. No global flush. 
- Isolated keys can be `qa:...` / derived share id; cleanup only owned `share:{qaShareId}*`,`share:continue...`,`qa...` keys; no `FLUSHDB/FLUSHALL`, no deleting `share:*` globally. 
- **Failure injection cannot be done on shared/production Redis; no app hooks; no app changes in this task.** Requires **separate QA Redis** + QA app env; `RECORD_CREATED_LUA`/`COMPLETE_LUA` failure can't be injected without app/test adapter; Redis-unavailable use QA process env/endpoint restart, not disabling shared. 
- **Live Redis scenarios A/B/C/D:** **BLOCKED.** Normal completion/retry + code inspection + DB-only crash evidence not counted as live Redis. 

## Required fixtures / cleanup
QA-only Neon user(s), conversation, message(s), `ConversationShare`, derived `ConversationContinuation`, QA share token, QA Redis keys; no real user data; no production account deletion. Cleanup only QA-owned DB rows (cascade) + owned Redis keys; verify zero QA + no active QA share; preserve migration history. 

## Two-account browser acceptance test status
**BLOCKED.** No two genuinely separate Clerk-authenticated accounts available; no two-account browser run; not simulated. Wrong pw/expired/revoked/soft-deleted + no private/system/tool/credential exposure not browser-verified here. 

## Missing prerequisites
Two pre-existing QA Clerk accounts + safe independent sessions; verified non-prod Clerk/Neon/QA app; **isolated QA Redis + QA namespace + no-shared-production + failure-injection mechanism**; safe authenticated HTTP fixtures; separate safe QA cleanup. No creation/requesting of credentials here. 

## Real HTTP concurrency verification status
**BLOCKED** (not run). 
## Live Redis failure/recovery verification status
**BLOCKED** (not run; no app changes). 
## Two-account browser acceptance verification status
**BLOCKED** (not run; no two accounts). 

**Stop.** No DB/Redis writes, no app/schema changes, no tests against production. 
