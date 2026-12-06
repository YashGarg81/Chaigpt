# Stage 2 final bug-fix report
- Added `clientMessageId` `POST /api/chat`, trim, max100, `message.id`; per conversation+sender; no client user/sender/role; no schema. `message.id` fallback. `saveChatMessages` `existing` `role/sender`, `updateMany`, `senderUserId`, no cross-participant/role replay, retry; `superseded`, ordering, `sender`, `existing`. `sendMessageSchema` not used. **No exactly-once.**
- Accept invitation UI + responsive a11y. 
- No confirmed static security defects. 
- 375/375 etc.
