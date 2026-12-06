# ChaiGPT UI Audit

**Audit scope:** Phase 0 only. No application redesign, behavior, API, schema, or configuration changes were made.

## 1. Stack Facts

- Next.js `^16.4.6` App Router with React `19.2.4` and TypeScript `^5`.
- Bun is the repository test/runtime convention (`bun test`, `bun run`).
- Tailwind CSS v4 via `@tailwindcss/postcss`, `tw-animate-css`, and `shadcn/tailwind.css`.
- UI primitives are local shadcn-style components in `components/ui`, using Base UI/Radix-compatible patterns where applicable; `@base-ui/react`, `cmdk`, `react-resizable-panels`, and `sonner` are installed.
- Icons: `lucide-react`.
- Fonts: `next/font/google` with Inter, Geist, and Geist Mono. Inter is the active `--font-sans`; Geist Mono is the active `--font-mono`.
- Themes: `next-themes` with light/dark/system, a pre-paint script in `app/layout.tsx`, and CSS variables in `app/globals.css`.
- Markdown and rich output: Streamdown plus CJK, code, math, and Mermaid extensions.
- Data/UI utilities: TanStack React Query, `use-stick-to-bottom`, `date-fns`, Recharts, and React Resizable Panels.
- Animation: Tailwind/`tw-animate-css` and component-local CSS transitions; no separate animation runtime was found.
- E2E: Playwright `^1.65.2`, with Clerk testing setup in `e2e/global.setup.ts`.
- No Storybook configuration was found.

## 2. Route And Screen Inventory

### Public and authentication

- `/sign-in/[[...sign-in]]`: Clerk sign-in surface. The repository does not define local sign-up, profile, or billing pages; Clerk-hosted/embedded behavior must be verified separately.
- `/share/[token]`: shared conversation viewer.
- `/join/[token]`: collaboration invitation acceptance.

### Authenticated shell

`app/(root)/layout.tsx` protects routes with Clerk, runs onboarding, reads the sidebar cookie, and wraps content in `ChatShell`. The persistent shell is `AppSidebar` plus `SidebarInset`.

- `/`: home/new-chat surface.
- `/c/[id]`: conversation view, with loading and error states.
- `/dashboard`: dashboard and workspace panels.
- `/agents` and `/agents/[id]`: agent list and agent detail/run surfaces.
- `/audio` and `/audio/[id]`: audio intelligence list and detail.
- `/images`: image studio.
- `/library`: attachment/library surface.
- `/maps`: Ola Maps explorer and saved/share features.
- `/memory`: memory manager.
- `/plugins`: plugins/integrations surface.
- `/profile`: profile surface.
- `/projects`: Personal AI OS projects workspace.
- `/scheduled`: automation schedule management.
- `/tasks`: Personal AI OS task workspace.
- `/today`: resume/today workspace.
- `/settings` and `/settings/[section]`: settings shell and sections.

### Shared states and overlays

- Sidebar: collapsed/expanded, mobile drawer, conversation search, folders, archive/trash, new-folder dialog, account menu, theme control.
- Chat: empty welcome state, streaming state, stop/cancel, attachments, tool/rich cards, voice dialog, controls dialog, share dialog, branch actions, errors, and conversation loading/error.
- Agent: task/run progress, step timelines, approval resources, cancellation, pause/resume, and event retrieval.
- Research: progress/report/history behavior exists in feature and API code; dedicated route inventory should be confirmed during implementation because no standalone research page file was found.
- Personal AI OS: projects, memory, documents/library, tasks, connectors, and today/resume surfaces are represented by routes and feature components.
- Settings/profile/integrations: form, permission, connection, and failure states are component-local.
- No app-level `not-found.tsx` was found. No global `error.tsx` was found; conversation has a route-level error boundary.

## 3. Component Inventory

- Shared primitives: button, input, input-group, textarea, select, native-select, checkbox, radio-group, switch, slider, toggle, tabs, tooltip, popover, dropdown-menu, context-menu, command, dialog, alert-dialog, drawer, sheet, accordion, collapsible, menubar, navigation-menu, breadcrumb, pagination, table, card, badge, avatar, calendar, carousel, chart, progress, spinner, skeleton, separator, scroll-area, resizable, kbd, empty, field, item, message, bubble, attachment, marker, mode-toggle, sonner, and workspace-page-header.
- AI primitives: conversation, message, and loader under `components/ai-elements`.
- Shell: `ChatShell` and `AppSidebar` are the primary cross-route layout components.
- Chat: `ChatEmpty`, `ChatMessages`, `ChatComposer`, `ConversationView`, `ChatControlsDialog`, rich response cards, weather/currency cards, attachments, collaboration panel, share dialog, and voice conversation dialog.
- Feature workspaces: dashboard, audio, image studio, maps, settings, projects, tasks, memory, integrations, scheduled automation, research, workstream studios, and collaboration components.
- Duplicate/overlap risk: several feature-specific controls appear to wrap local primitives; a usage graph and dead-code pass is needed before consolidating. The current repository contains a broad set of in-progress feature files, so static presence is not proof of live route usage.

## 4. Design Debt

- The token layer mixes semantic CSS variables with direct hex/OKLCH values, including a blue primary palette and hard-coded sidebar selections in `app/globals.css`.
- Direct colors remain in feature rendering/export code and map marker data. These are not all UI CSS, but they prevent a clean “no hard-coded colors” claim.
- Typography has three loaded families but no explicit reading/prose scale or documented usage contract.
- Shared primitives are extensive, but there is no living style-guide route demonstrating variants and states.
- The shell has a skip link and mobile trigger, but focus restoration, command-palette coverage, and 44px touch-target coverage need systematic verification.
- Empty/loading/error coverage is uneven: conversation loading/error exists; a global not-found/error system was not found.
- Long-running work surfaces need a consistent progress, cancellation, and recovery language pass across agents, research, audio, and coding/workspace areas.
- Responsive and accessibility behavior is not covered by repository-wide visual or axe tests. Only an authenticated agents Playwright flow is present.
- Baseline screenshot and performance budgets are not currently documented.

## 5. Behavior That Must Not Change

- Clerk protection, onboarding, session/user identity, and route authorization.
- Conversation creation, loading, streaming, cancellation, retry/regenerate, branching, sharing, attachments, voice, and tool-card behavior.
- Existing DOM IDs/hooks such as `app-sidebar-trigger`, `app-content`, and selectors used by tests or analytics.
- Sidebar cookie persistence, conversation search/archive/trash/folder actions, and keyboard navigation.
- Agent task lifecycle, approvals, ownership checks, worker/lease fencing, and event/resource APIs.
- Research provider policy and citation/report behavior.
- Personal AI OS project, memory, document, task, connector, and resume behavior.
- Ola Maps exclusivity and existing map/location flows.
- Theme persistence and pre-paint theme selection.

## 6. Constraints And Risks

- Server/client boundaries are significant: authenticated layouts and many feature pages are server components, while shell/chat/workspaces are client components.
- Any theme or layout change must preserve hydration-safe pre-paint behavior and `suppressHydrationWarning` assumptions.
- Clerk surfaces should be themed through supported appearance options rather than DOM overrides.
- Heavy editor, PDF, chart, map, Mermaid, and audio modules should remain split; redesign work must not increase the initial client bundle without measurement.
- Existing worktree state is heavily modified and includes unrelated feature work. Changes must remain narrowly scoped and never reset/reformat unrelated files.
- Mobile dynamic viewport and keyboard behavior are high-risk for the chat composer.

## 7. Baseline Capture Status

Playwright is configured in `playwright.config.ts` and requires Clerk setup from `e2e/global.setup.ts`. The available authenticated E2E flow requires `C3_OWNER_EMAIL` and related environment values. No baseline screenshots were captured in this audit because authenticated credentials/runtime availability was not established in the audit session; capturing unauthenticated screenshots would not represent the protected product screens. This is a Phase 0 evidence gap, not a claim that the screens are unavailable.

Required baseline matrix for the next approved step: desktop, tablet, and 360–430px mobile; light, dark, and representative loading/empty/error states; authenticated chat, dashboard, agents, research, Personal AI OS, maps, audio, images, settings, profile, projects, memory, tasks, today, scheduled, library, plugins, and sharing/invitation flows.

## 8. Design Direction Options

### A. Steeped Editorial (recommended default)

- Warm parchment and charcoal surfaces with tea-leaf green as the primary accent and saffron for active/high-attention states.
- Typography pairing: expressive serif for page/report headings, neutral sans for controls, and Geist Mono for code.
- Chat preview: a calm reading column with a narrow “brew” status rail, generous message rhythm, and a grounded composer with clear mode chips.
- Rationale: distinctive to ChaiGPT without sacrificing dense power-user surfaces.

### B. Monsoon Workshop

- Ink navy, rain blue, oxidized copper, and off-white with subtle topographic line texture.
- Typography pairing: geometric sans for navigation, humanist sans for reading, Geist Mono for code.
- Chat preview: split shell with an atmospheric context rail and compact, high-information message blocks.
- Rationale: stronger technical/workspace identity; better for agent and coding surfaces, less soft for casual chat.

### C. Citrus Ledger

- Mineral white, deep graphite, turmeric yellow, and restrained chili red for destructive states.
- Typography pairing: condensed display face for section labels, wide sans for prose, Geist Mono for code.
- Chat preview: bright task-oriented canvas with ledger-like conversation rows, clear source chips, and a highly visible action composer.
- Rationale: energetic and operational; strongest for tasks, research, and dashboards, but requires careful contrast discipline.

## 9. Decisions Needed Before Milestone 1

1. Select design direction A, B, or C.
2. Confirm whether self-hosted fonts may be added, or whether the existing Google font setup must remain.
3. Confirm whether the audit should include authenticated baseline screenshots using supplied Clerk test credentials.
4. Confirm whether a dev-only `/design` route is acceptable instead of Storybook.
5. Confirm whether optional density/accent controls are in scope.
6. Approve starting Milestone 1 foundations after the direction is selected.

## 10. Milestone Plan

1. Audit and direction: this document and baseline capture.
2. Foundations: tokens, themes, typography, primitives, and `/design` style guide.
3. Core components: complete states, accessibility checks, and component tests.
4. App shell and chat: navigation, palette, message rendering, composer, and streaming states.
5. Auth, settings, and secondary pages.
6. Agent, research, Personal AI OS, coding, and other feature surfaces.
7. Polish and hardening: motion, responsive/accessibility, performance, cross-browser, cleanup, and final docs.

**Phase 0 status: AUDIT COMPLETE; REDESIGN NOT STARTED.** Milestone 1 requires the user's design-direction and scope approval.

## 11. Phase 0 Gate For This Brief

The repository already contains the Citrus Ledger foundation and an approved development gallery at `/design`; those are existing worktree changes and are not repeated here. This brief's remaining redesign work must continue incrementally and preserve those tokens, behavior contracts, and DOM hooks.

### Screenshot status

The configured Playwright setup uses Clerk integration in `e2e/global.setup.ts` and authenticated variables such as `C3_OWNER_EMAIL`. No authenticated screenshot set was generated during this audit because those credentials/runtime prerequisites were not available. The required output location for the next capture is `docs/design/before/`, with desktop, tablet, and mobile captures for light and dark themes.

### Current Clerk styling

`ClerkProvider` is mounted in `app/layout.tsx`, but no repository-wide Clerk `appearance` configuration was found. Clerk theming is therefore an explicit follow-up task and must use Clerk's supported appearance API without changing auth behavior.

### Direction questions

- Confirm the existing approved Citrus Ledger direction remains the brand direction for this brief.
- Confirm whether a wordmark/logo refresh is desired or whether the current mark should remain.
- Provide authenticated Playwright credentials or a safe test environment for baseline screenshots.
- Approve moving from Phase 0 into the two static direction mockups and subsequent implementation phases.

**Phase 0 status: AUDIT COMPLETE; this brief's new implementation phases are not started.**
