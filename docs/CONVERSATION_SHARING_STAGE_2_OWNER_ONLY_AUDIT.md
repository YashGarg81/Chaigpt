# Stage 2 owner-only audit
- `POST /api/chat`: `userId`→`getConversationRole` + `canSendMessage`; OWNER+EDITOR; VIEWER/nonmember denied; no client role. Unrelated `prisma.assistant.*` **owner-only acting user**; `conversation.settings/share/export/trash` unchanged; `Conversation.userId` canonical owner.
- `loadChatMessages`/`saveChatMessages`: owner checks→membership `canView`/`canSendMessage`; removed immediate; no cross-user. `saveChatMessages` sender `user.id`; `message.id`/Redis lock/atomic dedup; title no `userId`. 
- `GET /api/conversations/[id]/messages` membership. 
- Attachments `ownerId=acting`; no owner files in shared; no token/private. 
- Context `assembleChatContext(userId=acting)`; shared `baseSystemPrompt=null`; no `resolveProjectGuidance`; no `UserMemory`; no owner `systemPrompt`; no private assistant; no owner memory/project. `ConversationSummary` conversation-not-private-memory; no external credentials; tools acting-user + `filterAllowedTools`; quota/rate `user.id`. 
- Stage1 `POST /api/share/[token]/continue` recipient `requireUser`, no change; sender attribution only; no credentials/metadata; no security/idempotency change. 
- Stage2 member/invitation routes membership; no client ownership; no Stage3. 

## Membership race + duplicate audit
getConversationRole accepts Prisma.TransactionClient; saveChatMessages rechecks canSendMessage inside $transaction; POST /api/chat precheck + recheck + existing chat:lock; member role/remove + leave use same chat:lock; lock release ownership Lua; no migration. conversationMember.updateMany removed. POST /api/chat message.id, prepareChatHistory, lreadySaved, supersededAt, atomic existing indUnique, Redis + senderUserId. **Not clientMessageId.** No real concurrency test; no schema change; no guarantee against unrelated message.id collision beyond existing.
