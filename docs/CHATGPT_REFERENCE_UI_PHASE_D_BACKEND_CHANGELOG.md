# ChaiGPT Phase D backend changelog

Date: 2026-12-05

## Backend changes

No backend route, schema, model, migration, provider, credential, or persistence contract was added or changed for Phase D. The existing conversation creation actions now initialize new conversations with the user's saved supported default model, with the existing `openrouter/free` fallback when the preference is unset or stale. The implementation reuses the existing `/api/profile`, `/api/memory`, `/api/account/export` and `/api/account` handlers and owner-scoped archive server actions.

The existing profile API uses Clerk protection, resolves the current database user on the server, validates supported profile values, rate-limits writes, and updates only submitted fields. Memory list/create/update/delete operations remain authenticated and user-scoped. Archive restore verifies ownership. Export and deletion retain existing authentication/rate limiting; deletion requires the exact confirmation, removes the external Clerk identity before deleting database rows, and reports incomplete object cleanup separately.

The privacy control component now prevents duplicate in-flight requests, catches network and HTTP errors, displays pending/success/failure states and offers a sign-in link after the existing API confirms deletion. No destructive action is sent without the user entering `DELETE_MY_ACCOUNT`.

## Theme provider consolidation

`features/dashboard/components/dashboard-view.tsx` previously imported `useTheme` from `next-themes`, while `app/layout.tsx` mounts only `components/providers/theme-provider.tsx`. Dashboard now uses that mounted provider. Settings Appearance uses the same provider and its existing local-storage/system preference behavior, and saves the existing profile theme preference through the existing profile API. No parallel provider or storage key was introduced.

## Unchanged boundaries

- No Prisma schema edits, migration creation or migration execution.
- No database schema, migration or API contract changes; the existing conversation creation write now includes the resolved default model.
- No new mandatory keys, paid provider, dependency or production activation.
- No changes to Clerk authorization rules, account deletion order, ownership checks, Ola Maps provider policy, MCP transport, ASR or TTS provider policy.

Read-only `bunx prisma migrate status` is part of verification only; see the test report for its result.
