# ChaiGPT

ChaiGPT is a full-stack personal AI workspace built with Next.js, React, TypeScript, Bun, Clerk, Prisma and PostgreSQL. It combines conversational AI, research, files, memory, maps, autonomous agents, scheduled automation and Personal AI OS workflows.

## Features

- Streaming chat with model selection, reasoning mode, attachments, voice and resilient generation.
- Autonomous agents with durable PostgreSQL tasks, leases, fencing, retries, approvals and idempotency.
- Scheduled automation with IANA timezones, cron previews, run-now, run history, worker health and durable heartbeats.
- Deep Research backed by Tavily with durable runs, source validation, reports and PDF export.
- Personal AI OS: projects, tasks, memory proposals, documents, today view, resume context and connector sync.
- Ola Maps integration, audio transcription, translation, summaries, file workflows and authenticated sharing.
- Notification, usage, quota, health, evaluation and admin APIs.

## Stack

- Next.js App Router 16, React 19 and TypeScript
- Bun 1.3+
- PostgreSQL/Neon with Prisma 7 and `@prisma/adapter-pg`
- Clerk authentication
- Vercel AI SDK and OpenRouter-compatible model routing
- Tavily research/search and Ola Maps
- Tailwind CSS and shadcn-style UI components

## Setup

```bash
bun install
bunx prisma generate
bunx prisma migrate deploy
```

Create a local `.env` with Clerk, database and provider credentials. Never commit database URLs, API keys, session tokens or personal data. Use a separate QA database for local verification.

## Development

```bash
npm run dev
```

This starts both the Next.js development server and autonomous worker. Run only the worker with:

```bash
npm run worker
```

The Scheduled page reads `/api/schedules/health`. The worker writes a durable PostgreSQL heartbeat every polling tick; the UI reports it active only when the heartbeat is less than 90 seconds old.

## Commands

```bash
npm run dev
npm run worker
npm run build
npm run start
bunx tsc --noEmit
bunx eslint .
bun test __tests__
bunx prisma validate
bunx prisma migrate status
bunx prisma generate
bun run ai:eval
bun run os:eval
bun run test:e2e:agents
```

## Scheduled Automation

The `/scheduled` page supports prompt, agent, model and output-mode selection, IANA timezone selection, cron presets, five-run preview, enable/pause, edit, delete, run-now, run history, worker health and notifications.

Routes:

- `GET|POST|PATCH|DELETE /api/automations`
- `GET /api/automations/:id/preview`
- `POST /api/automations/:id/run-now`
- `GET /api/automations/:id/runs`
- `GET /api/schedules/health`
- `GET|PATCH /api/notifications`
- `GET /api/cron/dispatch-automation-runs` (protected)

The canonical autonomous-agent path is reused for scheduled work. PostgreSQL is authoritative for occurrence uniqueness, claims, leases, authorization revisions, fencing and idempotency.

## Autonomous Agents

Agent tasks are created through `/api/agents` or the chat Plan with Agent action. Plans are validated against the single `getRegisteredChatTools()` registry. PostgreSQL persists `AgentTask`, `AgentStep`, approvals, events, model calls and tool calls.

Run `npm run worker`. Shutdown is signal-aware, settles active work, prevents new claims, disconnects Prisma once and supports SIGINT/SIGTERM. Sensitive tools require exact approvals bound to task, step, execution revision, authorization context, tool and canonical arguments.

## Deep Research

Deep Research uses the Tavily adapter through `deep_research`. Durable records include `ResearchRun`, `ResearchSource`, `ResearchStep` and `ResearchReport`. Presets are `quick`, `standard` and `deep`.

## Personal AI OS

- `/projects`: owner-scoped projects and activity events.
- `/tasks`: durable user tasks and subtasks.
- `/memory`: proposal-first memory controls.
- `/documents`: searchable document chunks and citations.
- `/today`: current project context and recent sources.
- `/connectors`: bounded integrations and sync runs.

## Folder Structure

```text
app/
  (auth)/                 Clerk sign-in routes
  (root)/                 Authenticated pages and workspaces
  api/                    Authenticated and protected API routes
  design/                 Design-system preview route
  settings/               Settings pages
components/               Shared UI and providers
docs/                     Architecture, phase and feature documentation
e2e/                      Playwright end-to-end tests
evals/                    AI and OS evaluation datasets
features/
  agents/                 Planning, approvals, worker and tools
  ai/                     Chat actions, streaming, routing and resilience
  attachments/            Upload, extraction and validation
  automation/             Schedules, runs, dispatch and scheduled UI
  audio/                  Recording and transcription
  connectors/             External integrations and sync
  context/                Context assembly and budgets
  conversation/           Chat shell, messages, composer and sharing
  documents/              Documents, chunks and search
  files/                  File library and storage
  intelligence/           Planning and reasoning
  maps/                   Ola Maps UI and tools
  memory/                 Memory proposals and durable memory
  research/               Deep Research pipeline
  settings/               User preferences and settings UI
  share/                  Public share snapshots and privacy
  tools/                  Registry, safety and routing
  usage/                  Usage and quota services
lib/                      Database, auth, crypto, storage and API utilities
prisma/
  schema.prisma           Authoritative PostgreSQL schema
  migrations/             Append-only Prisma migrations
scripts/
  agent-worker.ts         Autonomous worker entrypoint
  dev.ts                  Next.js plus worker development launcher
  ai-eval/                AI quality evaluator
  os/                     Personal AI OS evaluator
__tests__/                Unit, integration, DB and lifecycle tests
public/                   Static assets
```

## Data and Security

- User data is owner-scoped through authenticated Clerk identity.
- Secrets remain server-only and are not returned by APIs.
- PostgreSQL is the correctness authority; Redis is coordination only.
- Schedule claims use owner, schedule revision, authorization revision, execution revision and lease fencing.
- External tools are validated, bounded, approval-gated where sensitive and cancellation-aware.
- Public share responses are minimal and protected with appropriate noindex/no-store behavior.

## Database

```bash
bunx prisma validate
bunx prisma migrate status
```

Apply migrations only to an explicitly authorized database:

```bash
bunx prisma migrate deploy
```

Never run migrations against production without explicit approval and a backup/rollback plan.

## Testing

```bash
bun test __tests__/agent-worker-entrypoint.test.ts __tests__/worker-health.test.ts
bun test __tests__
```

Database-backed autonomous-agent tests require the repository QA safety guard and an authorized QA PostgreSQL target. They must never target production.

## Deployment Notes

Production deployment, cron activation, worker hosting, provider credentials and monitoring are deployment decisions. The repository contains protected routes and local worker support, but does not activate production cron or workers automatically.

## Documentation

Architecture and implementation notes are in `docs/`, including autonomous-agent phase reports, scheduled automation audits, AI quality evaluation notes, OS architecture and UI/design audits.

## License

Private project. Add the chosen license before public distribution.
