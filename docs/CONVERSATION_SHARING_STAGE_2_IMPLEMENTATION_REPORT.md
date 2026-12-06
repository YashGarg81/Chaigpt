# Stage 2 Live Collaboration Foundation & Permissions

**Implemented only non-migration work; applied; stopped before migration.** Stage 1 paused/not rejected; untouched; no Stage 3 realtime/shared AI; no schema/migration/DB; no providers/deps/keys; no production data exposure.

## Inspected
Read Stage 0/1 docs + share routes + `POST /api/chat` + Prisma + `requireUser` + `lib/{db,redis,rate-limit}`. No `ConversationMember`,`ConversationInvitation`,`senderUserId` in current schema. `Conversation` single `userId`; `Message` no sender. Existing `ConversationShare`, Stage1 `ConversationContinuation`, WS10, shared snapshot allowlist unchanged. No owner memory/project instructions/credentials/files shared. 

## Implemented (non-DB)
- `features/collaboration/roles.ts`: `OWNER`/`EDITOR`/`VIEWER`, invitation `EDITOR`/`VIEWER`, `effectiveRole` (active `removedAt`, owner), `canView`, `canSendMessage` (viewer denied), `canManageConversation/Members/Invitations`, `canChangeRole`, `canRemoveMember`, `canLeave`. Pure; **not wired to chat** until migration. 
- `features/collaboration/api-schemas.ts`: Zod strict schemas list/create invite/accept/revoke/list members/change role/remove/leave/send; `clientMessageId` only; **no client userId/owner/sender**; no private fields; `clientRequestId` Stage1 unaffected. 
- Existing `features/collaboration/workspaces` preserved. 

## Not implemented (migration-blocked)
Actual DB membership/invitation rows, endpoints querying missing models, `Message.senderUserId` writes, chat membership authorization for shared conversations, participant listing, role updates, removal, leave, invitation acceptance/revocation, shared message read/send, shared AI, realtime, presence/typing. No `POST /api/chat` change (remains owner-only safe). No Stage 1 change. 

## Proposed APIs (not added)
`GET /api/conversations/[id]/members`; `POST /api/conversations/[id]/invitations`; `POST /api/invitations/[token]/accept`; `DELETE /api/invitations/[id]`; `PATCH /api/conversations/[id]/members/[userId]`; `DELETE /api/conversations/[id]/members/[userId]`; `POST /api/conversations/[id]/leave`; shared `GET/POST` messages + `POST /api/chat` membership. All `auth.protect`+`requireUser`, server-resolved ids, no client ownership, `checkRateLimit`, consistent `{error}`. Owner-only manage; viewer read-only; editor participate; removed loses immediate; no cross-conversation; no owner memory/project instructions/credentials/private files. **No Stage3.** 

## Migration required
See `docs/CONVERSATION_SHARING_STAGE_2_MIGRATION_PROPOSAL.md` (+ append in collaboration proposal). `ConversationMember`,`ConversationInvitation`,`Message.senderUserId`; roles; uniques/indexes/FKs; backfill OWNER + USER sender; rollback; tests. **Separate explicit approval required; applied.** 

## Tests
Cannot DB-test missing tables. **Not claiming runtime membership.** `__tests__/collaboration-stage2.test.ts` **2 pass** pure; **not** real DB. Automated existing full regression run after pure additions. `bun test` **375/375**; `tsc`; `lint` 0 errors/1 pre-existing; `build`; `prisma validate`; `migrate status`; `git diff --check`. 
**Proposed migration tests:** owner/editor/viewer; invitation; expired/revoked/duplicate; unauthorized; cross-user; attribution; owner backfill; WS10; concurrency. 


## Applied Stage 2 migration
Approved 20261204010000_stage2_live_collaboration_foundation applied; **24 migrations; up to date**. Additive ConversationMember,ConversationInvitation,Message.senderUserId; roles; constraints; backfill. POST /api/chat still owner-only Stage3 not implemented. Message.senderUserId set server-side for new USER; no private sender. POST /api/conversations/[id]/members not used.
Endpoints added. un test 375/375; tsc; lint; build; prisma; diff.

## Stage 2 integration completion
Shared message retrieval GET /api/conversations/[id]/messages; loadChatMessages membership+canView, removed immediate, no private attachment/account exposure, metadata.senderUserId, owner-only attachments. saveChatMessages membership+canSend, viewer denied, server-derived senderUserId, ordered/idempotent existing, title where id, owner-only unrelated unchanged. POST /api/chat getConversationRole+canSendMessage, no client role/user/sender, no user-only conversation. isSharedConversation: no owner systemPrompt, no esolveProjectGuidance, no private assistant, no UserMemory (none), no owner project; acting-user tools/quota, owner-only attachments, ilterAllowedTools. Existing Redis lock + duplicate + prepareChatHistory + atomic persist + ordering + streaming + quota. Stage1 senderUserId=share.userId for copied USER historical; assistant null; no rewrite; no Stage1 security/idempotency change; snapshot strict allowlist. POST /api/chat shared no Stage3; no clientMessageId new.
No UI; no two-account QA; no Stage3.
375/375; tsc; lint; build; prisma; diff.

## Final security acceptance
transactional membership recheck + chat:lock for removal/role/leave; duplicate uses message.id not clientMessageId. No Stage3. 375/375; tsc; lint; build; prisma; diff. Two-account/concurrency blocked.
