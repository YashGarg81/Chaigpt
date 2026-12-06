# Stage 2 gap-closure audit
- UI none -> `CollaborationPanel` integrated `ShareDialog`; APIs reused; no client business logic beyond calls; no duplicated chat; `ChatMessages` sender; responsive/a11y labels.
- `clientMessageId` unused -> existing `message.id`, `parseClientChatMessage`, `prepareChatHistory`, `alreadySaved`, `supersededAt`, `supersededIds`, atomic `message.findUnique`, `P2002`, Redis `chat:lock`, `senderUserId`.
- Race locks `chat:lock`, `saveChatMessages` inside tx; membership removal/role/leave lock; invitation `updateMany acceptedAt null`; no schema.
- Privacy no owner private; no client role/id; no production.
