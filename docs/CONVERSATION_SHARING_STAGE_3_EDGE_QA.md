# ChaiGPT — Stage 3 Microsoft Edge Acceptance QA

**Date:** 2026-12-04  
**Target:** Microsoft Edge — Account A (Conversation Owner)  
**Status:** **BLOCKED** (No Microsoft Edge automation session or second independent authenticated Clerk QA account is available in this environment).

## Checklist (Account A — Owner)
1. **Sign-in & Identity:** Verify Account A is distinct from Chrome Account B. — **BLOCKED**
2. **Create & Invite:** Create conversation, open Share, invite Account B as `EDITOR`. — **BLOCKED**
3. **Shared Messaging & AI Generation:** Send message from Edge, verify live delivery in Chrome, and verify both browsers receive the same streamed & persisted assistant response. — **BLOCKED**
4. **Presence & Typing:** Type in Edge, verify Chrome shows typing indicator; stop typing and verify expiry. — **BLOCKED**
5. **Cancellation & Reconnect:** Cancel running generation / disconnect & reconnect without duplicate messages. — **BLOCKED**
6. **375px Mobile Layout:** Verify responsive layout, participant list, share dialog, and keyboard accessibility. — **BLOCKED**
