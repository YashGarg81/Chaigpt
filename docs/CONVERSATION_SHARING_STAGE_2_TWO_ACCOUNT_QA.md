# Stage 2 two-account QA (not executed; no accounts created)
Prereq: non-prod Clerk + two pre-existing separate QA accounts + QA conversation; don't expose tokens/credentials; no production. A owner; B invited. 
1. A creates shared conversation. 
2. A `POST /api/conversations/[id]/invitations` role EDITOR returns raw token once; B `POST /api/invitations/[token]/accept`; `GET /api/conversations/[id]/members`. 
3. B `POST /api/chat` conversationId original, message; A `GET .../messages` same + `metadata.senderUserId=B`; ordering/streaming/persistence/refresh; B not owner. 
4. A invites VIEWER B; B read `GET messages`, `POST /api/chat` **404**; A role change; removal `DELETE members/[userId]`; B immediate no access `GET/POST`; B leave; no tokenHash/private. 
5. Expired/revoked invite can't reuse; duplicate accept safe; nonmember. 
6. Owner-only unaffected. Stage1 continuation. 
7. Concurrency: send concurrent B message same `message.id`, same key; check one; concurrent removal; **no real test**. 
**BLOCKED** no two accounts.

UI CollaborationPanel; no browser QA; no clientMessageId.
