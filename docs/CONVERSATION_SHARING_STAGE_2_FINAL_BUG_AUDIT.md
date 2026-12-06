# Stage 2 final bug audit
- **Functional/UI fixed:** Accept invitation UI added. 
- **Idempotency fixed:** `POST /api/chat` `clientMessageId` accepted ≤100, trimmed, maps `message.id`; `message.id` still accepted; per conversation+sender+message; no client user/role; `saveChatMessages`. 
- **Not new schema** `Message.id` @id. `sendMessageSchema` `clientMessageId` + separate send not wired? `POST /api/chat`. `sendMessageSchema`. **Not exactly-once.** 
- No confirmed security defects in this static review. Membership/role/removal/leave locks, inside tx, invitation atomic, `removedAt`, no private. `POST /api/chat` viewer/no. no `clientMessageId` `sender`. 
- **External:** no browser mobile; no real PG/HTTP concurrency; no two accounts. **Accepted design limitations** no Stage3/shared realtime, no shared attachments, no private. 
