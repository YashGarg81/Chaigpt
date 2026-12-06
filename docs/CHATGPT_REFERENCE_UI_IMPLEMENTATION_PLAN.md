# ChaiGPT reference UI implementation plan

## Phase A review gate

Review the [audit](CHATGPT_REFERENCE_UI_AUDIT.md) and [component matrix](CHATGPT_REFERENCE_UI_COMPONENT_MATRIX.md) before implementation. Confirm the first release scope for conversation-scoped media, schedule management without a verified runner, and capability-based settings. The proposal keeps the existing ChaiGPT product and a visually distinct design.

## Phase B · Shared application shell

1. Extend the Tailwind v4 semantic mappings in `app/globals.css`. Retain the existing root layout and provider stack.
2. Reuse the `ChatShell` provider and mobile Sheet. Move dashboard, audio and maps entry files beneath `app/(root)` without changing URLs. Keep sign-in, public shares and settings outside the main shell.
3. Use one responsive navigation component for desktop and drawer. Preserve chat search scope, conversation mutations and folder selection. Provide New Chat, Images, Scheduled, Library, Plugins, More, Projects, Recents and an account menu. Use `aria-current` on matching links, including nested routes. Use ChaiGPT account data and display plan only when the app has an authoritative value.
4. Place the sidebar trigger in shared chrome and remove the duplicate conversation trigger. Preserve page title, share and temporary chat controls. Close the drawer after route navigation and restore keyboard focus on dismissal.
5. Check direct URLs, route transitions, shell state and theme at 1440, 1024, 768, 390 and 320 CSS px. Check wide map/audio content and narrow settings navigation before advancing.

### Proposed tokens

| Role | Proposal |
| --- | --- |
| Dark surfaces | Canvas `#101113`, sidebar `#15171A`, card/composer `#1D2025`, popover `#242830` |
| Text and borders | Foreground `#F1F3F5`, muted `#A6ADB8`, separator `#30343B`, stronger interactive outline `#66717E` |
| Interaction | Hover `#262B32`, selected surface `#22334A`, primary `#82B4FF` with dark ink `#101D32`, focus `#9EC7FF` |
| Semantics | Success `#83D7A4`, warning `#F0C878`, destructive `#FFA0A7`. Pair status colors with text |
| Typography | Existing sans and mono stack, 12 px metadata, 14 px controls, 16 px chat body, 24–28 px headings |
| Dimensions | 4 px spacing unit, steps of 4/8/12/16/24/32 px. 248 px desktop sidebar, 56 px rail, 44 px touch controls, 16–18 px icons. 48 rem chat, 52 rem settings content, 76 rem gallery maximum |
| Corners and elevation | 8 px controls, 12 px cards, 18 px dialogs, 24 px composer. Low overlay shadow for menus/dialogs |
| Motion and states | 140–180 ms opacity/transform transitions with reduced-motion fallback. Visible focus ring, text labels for icon controls, explicit pending/disabled styling |

Map these values to the existing `background`, `sidebar`, `card`, `popover`, `accent`, `primary`, `foreground`, `border` and `ring` names. Validate rendered contrast, including hover and selected text, in dark and light modes. Preserve saved theme preferences.

## Phase C · Main pages

- Chat uses the current create-and-redirect path, composer and message tree. Present existing tools and suggestions in a centered empty state. Preserve the sticky composer, scroll anchoring, collaborative permissions, message mutations and all provider-backed cards.
- Images and Library share one query and presentation flow over the selected owned conversation. Search returned metadata, show any truncation, use authenticated preview/download, and invalidate the same query after supported deletion. Preserve the existing workspace document studio and route to it from Library. Distinguish no conversation selected, no files, no search matches, and failed loading.
- Scheduled extracts the automation controls from the workspace panel into a reusable view. Filter by enabled/paused state. Open a form from supported examples and require an explicit submit. Use confirmation for deletion and surface the API error or retry. Keep agent-task controls in the dashboard.
- Plugins extracts the integration surface from the assistant studio and uses existing provider metadata. Show GitHub OAuth connected, disconnected and expired states using the credential response. Preserve callback behavior and scope-record management. Make provider authorization availability explicit.

## Phase D · Profile and settings

Use a sibling settings layout under `app/settings`, with existing Clerk protection also applied at the layout. Use a validated section key and native links, a searchable section list, a mobile navigation drawer and an in-app return link. Carry the previous internal destination when available and use a stable fallback that does not create a chat. Reuse profile and settings forms between entry points.

| Group | Sections and supported scope |
| --- | --- |
| Profile | `profile` shows and edits first name, last name and bio. Avatar/email reflect the existing identity source. Public visibility and showcase unavailable |
| Account | `security` links to Clerk’s existing account UI using capabilities enabled for this app. `account` displays identity and existing account actions. `usage` uses existing counters and activity. `billing`, `parental-controls` and `trusted-contact` explain unavailability |
| App | `general` exposes saved default model. `appearance` uses the mounted theme provider and saved system/light/dark preference. `notifications` explains unavailability. `voice` links to existing voice/audio workflows. `personalization` uses existing memory actions. `keyboard` lists working sidebar and composer shortcuts |
| Data & Privacy | `archived-chats` reuses current archive and restore hooks. `data-controls` exposes existing export/account actions, explains current temporary-chat behavior and links to conversation-level controls. Leave model-training, bulk deletion/archive and unrelated controls unavailable where no capability exists |

Use retryable loading and error states and server-confirmed saves for profile and appearance. Preserve entered values after failure. Use existing confirmation and authorization for irreversible account actions. Reference-only storage management, pets, password management and code review controls remain outside the proposed settings scope. Keep existing coding, workspace and admin features on the dashboard.

## Phase E · Acceptance

- Run `bun test`, `bun run lint`, `bunx tsc --noEmit --incremental false` and `bun run build`. Compare failures with a baseline from the current working tree. Do not reset existing edits to obtain a baseline.
- Verify every existing and new UI route by direct load and navigation with a real authorized account. Include Settings deep links and back behavior, GitHub callback destination, sign-in and public share, and mobile drawer dismissal/focus.
- Exercise stream, stop, retry, regenerate, edit, branch, citations, files, voice, tools, Deep Research, project guidance, temporary-mode semantics, permissions and persistence. Include Ola map cards and the existing map explorer without changing provider policy.
- Check each new page with real empty and populated records, loading, retry, denied access as applicable, rate-limit/failure display and successful mutations. Verify expired GitHub status and partial Library listings. Use disposable records for authorized delete exercises, and exercise account deletion confirmation without submitting against a real account.
- Verify keyboard-only flow, visible focus, screen-reader landmarks and control labels, Escape/focus restoration in dialogs, text zoom, reduced motion and no horizontal scrolling. Inspect browser console for hydration/client errors on reload and navigation.
- Record route coverage, commands, failures and checks blocked by credentials or environment. Stop before any commit, push, deployment, migration or authentication change.
