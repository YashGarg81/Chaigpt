# Workstream 8: Feature Matrix

| Feature | Implementation | Automated Tests | Browser QA | Security |
| --- | --- | --- | --- | --- |
| Assistant CRUD & Drafts | `app/api/assistants/**` | `workstream8-assistants-integrations.test.ts` | Pending sign-in | Owner-scoped `userId`, Zod, rate-limited |
| Version Management | `app/api/assistants/[id]/versions` | `workstream8-assistants-integrations.test.ts` | Pending sign-in | Immutable snapshots, owner-scoped |
| Tool Permissions | `filterAllowedTools`, `assistant-validation.ts` | `workstream8-assistants-integrations.test.ts` | Pending sign-in | Server-side allowlist |
| Chat Runtime | `app/api/chat/route.ts` (`assistantId`) | `tsc --noEmit`, `build` | Pending sign-in | Published snapshot only, cannot override platform security |
| Integrations | `app/api/integrations`, `Workstream8Studio` | `workstream8-assistants-integrations.test.ts` | Pending sign-in | Approved providers only, live MCP disabled |
