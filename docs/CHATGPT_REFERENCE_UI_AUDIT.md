# ChaiGPT reference UI audit

Phase A · 4 December 2026 · Repository inspection and recording analysis

## Reference evidence

Reviewed the 6:03 desktop recording from start to finish using successive three-second frame samples. Times below are approximate. The video supplies visual evidence. The written request defines scope. Account information and third-party artwork in the recording are excluded from the redesign.

| Time | Observed | ChaiGPT design direction |
| --- | --- | --- |
| 0:00–0:34 | Persistent navigation, centered chat greeting and composer, image grids with progressive loading, template and personal-image tabs | ChaiGPT wordmark, compact rail, dedicated chat composer and a conversation-scoped image gallery |
| 0:34–0:43 | Scheduled page with header search/filter, add action and two-column ideas | Schedule list, status filter and examples tied to the fields ChaiGPT can save |
| 0:43–1:00 | Library toolbar, view modes, category tabs, skeletons and contextual empty states | Shared file toolbar with responsive grid/list and MIME filters |
| 1:00–1:32 | Searchable grouped plugin rows, add affordances, More flyout, bottom account menu | Compact integration rows and detail dialog, overflow navigation and account actions |
| 1:32–2:09 | Personalization navigation, profile header and skeletons, settings rows | Distinct account area, profile facts from ChaiGPT and reusable settings rows |
| 2:09–3:44 | Security, account, family/contact, usage, language and appearance selectors, notification settings | Grouped settings with concise names, descriptions and controls backed by existing capabilities |
| 3:44–5:24 | Voice, personalization, pets, keyboard, archive error, storage, data controls, passwords and code review | Voice entry points, supported memory actions, real shortcut help, retry states and privacy actions |
| 5:24–6:03 | Return to plugins and Library, account menu, settings search focus, return to chat and temporary-chat affordance | Preserve app context when leaving settings and keep the existing per-chat privacy control visible |

The desktop recording shows empty chat and transient loading states. Populated chat actions, completed schedule runs, integration connection and mobile behavior require verification against ChaiGPT. Use the recording for general UX patterns and create a visually distinct ChaiGPT interface through its own branding, surfaces, spacing, page headers and layout proportions.

## Repository findings

- **Layouts.** The document root declares Clerk, query and theme providers. `app/(root)/layout.tsx` protects/onboards the user and mounts the only app sidebar through `ChatShell`. Only `/` and `/c/[id]` are descendants today. Dashboard, maps and audio have their own page chrome outside that shell. Public share and Clerk sign-in have separate entry points.
- **Navigation.** The current sidebar has collapse, mobile Sheet, chat search, date buckets, folders, archived/deleted views, conversation actions and a Clerk footer. Keep these behaviors. Conversation folders and workspace project settings are linked through the existing project/folder model. Keep folder chats and expose project settings through the existing project surface.
- **Chat.** `/` creates a conversation and redirects. `/c/[id]` owns the empty and populated states. Composer and conversation components already cover attachment lifecycle, retry/stop, voice, model and tools, temporary mode, message actions and collaboration. Temporary mode affects memory/summary behavior and still has a conversation ID. Keep its documented semantics.
- **Images and Library.** There is owner-scoped attachment listing, preview, download and deletion. The list requires a conversation ID and caps results. No general image generation, generated-image history or global attachment index was found. Existing workspace documents are managed by the Workstream 7 studio. Proposed first scope is user-selected owned conversations, with Images filtered to image attachments. Favorites, global attachment search and standalone Library upload have no equivalent in those routes.
- **Scheduled.** Automation records support list, create, enabled-state changes and delete. Editing schedule fields has no endpoint. No due-run dispatcher was found in repository call sites or in `vercel.json`, which lists quota reconciliation and attachment cleanup. Present saved rules and enabled/paused state without promising execution or notifications. Agent tasks have a distinct lifecycle and stay available in the workspace panel.
- **Plugins.** The integrations API lists GitHub, Notion and Linear and can create/revoke scope records. GitHub has separate OAuth credentials, expiry and connect/disconnect routes. GitHub’s callback lands on `/dashboard`. Scope records do not establish provider authorization. No OAuth flow for Notion or Linear and no popularity/ranking feed were found.
- **Profile and settings.** The dashboard bundles profile editing, usage/activity, privacy, workspace, studios and admin controls. Profile PATCH accepts name, bio, default model and theme. Email, avatar and creation date are readable. No public profile or profile visibility switch was found. The dashboard imports `useTheme` from `next-themes` while the root mounts the repository’s custom provider. Consolidating appearance should use the mounted provider and verify saved values survive a reload.
- **Visual system.** Tailwind v4 already maps semantic tokens via `app/globals.css`. Local shadcn/Base UI primitives and Lucide cover the controls. Reuse the current light/system preference and test contrast in both palettes.
- **Working tree.** The audit used the current working tree including existing modified and untracked work. Phase A used static repository inspection and video frames. Authenticated browser behavior and backend availability were not exercised.

## Page implementation matrix

| Area | Existing entry | Proposed destination | Scope |
| --- | --- | --- | --- |
| New and recent chat | `/`, `/c/[id]` | Same URLs | Restyle empty and active views while retaining creation, search and all conversation actions |
| Projects | Sidebar folders and dashboard Projects | Sidebar project/folder selection and `/dashboard` Projects | Preserve existing selection and project guidance management |
| Images | Image attachments in chat | `/images` | Gallery, search and preview for an owned conversation. Generation/history unavailable |
| Scheduled | Dashboard workspace Automations | `/scheduled` | Reuse schedule listing and creation with supported enable/pause/delete. Editing and execution status unavailable |
| Library | Chat attachments and dashboard document studio | `/library`, document studio reachable in `/dashboard` | Conversation file grid/list, search, filters, preview and existing file actions |
| Plugins | Dashboard integration studio | `/plugins` | Search, provider groups and details derived from real catalog/status. Preserve assistant studio access |
| More | `/maps`, `/audio`, `/audio/[id]`, `/dashboard` | Same URLs | Include in persistent shell, retaining existing pages and provider behavior |
| Profile | Dashboard profile/usage | `/profile`, `/settings/profile` for editing | Profile, activity and editable fields. Public visibility unavailable |
| Settings | Dashboard, sidebar and chat controls | `/settings`, `/settings/[section]` | Dedicated layout and existing capabilities. See plan for sections and gaps |
| Public/auth | `/share/[token]`, `/sign-in/[[...sign-in]]` | Same URLs | Keep their separate chrome and access |

The [component matrix](CHATGPT_REFERENCE_UI_COMPONENT_MATRIX.md) records the proposed paths and reuse boundaries. The [implementation plan](CHATGPT_REFERENCE_UI_IMPLEMENTATION_PLAN.md) records the review gate, settings sections and acceptance checks.
