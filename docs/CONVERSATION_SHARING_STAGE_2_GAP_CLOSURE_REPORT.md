# Stage 2 gap-closure report
- UI `CollaborationPanel` + `ShareDialog`, participants/pending/roles/revoke/change/remove/leave, `ChatMessages`, responsive/a11y. **Not browser-tested.**
- Duplicate sending per participant+conversation+message.id; `message.id`, `parseClientChatMessage`, `prepareChatHistory`, `alreadySaved`, `supersededAt`, atomic `findUnique`, transaction, Redis, `senderUserId`, reject cross-participant/role, retry safe, independent. `updateMany` guard. **No separate `clientMessageId`; unused schema removed? no; not claimed. No exactly-once.**
- `P2002`, `message` existing. `existing` `role/sender`. 
- `message`. 
- Concurrency no real DB/HTTP; deterministic `saveChatMessages`, lock ownership; `chat:lock`, `withConversationLock`, ownership Lua, inside tx, invitation `acceptedAt`. No migration.
- Two-account blocked. 
- 375/375; tsc; lint; build; prisma; 24; diff. 
