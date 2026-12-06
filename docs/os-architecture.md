# ChaiGPT Personal AI OS Architecture

## Foundation (Milestone 1)

Projects reuse the existing owner-scoped `ConversationFolder` as the project
identity, avoiding a second project registry. The foundation adds description,
goals, status, tags, and archive state. `ProjectSummary` stores versioned
summaries and `ActivityEvent` is append-only for project history.

The project API is `/api/projects`; all reads and writes are scoped to the
authenticated user. The first UI shell is `/projects` and is intentionally
independent of the chat composer until project selection and context routing
are approved in the next milestone.

## Durable authority

PostgreSQL remains authoritative. Redis is coordination only. Long-running
work is represented by persisted rows and can be resumed through the existing
agent worker or the bounded research cron mechanism. No in-memory state is
required for project identity or activity history.

## Planned context flow

`authenticated request -> explicit project selector or suggestion -> project
summary and pinned memory -> relevant documents/tasks/connectors -> token
budgeted context trace -> existing chat stream`.

Future milestones must extend the existing context assembler and tool registry,
not create parallel chat or provider registries. Memory and connector content
remain untrusted evidence; writes require confirmation or the existing exact
approval path.

## Memory (Milestone 2)

`MemoryProposal` is the default write path. Proposals retain type, confidence,
source references, and project scope until the owner accepts or rejects them.
Accepted proposals become `MemoryItem` rows with secret rejection, ownership,
importance, pinning, expiry, soft deletion, and supersession fields. The
`/memory` page exposes pending proposals and saved items; `/api/memory/items`
and `/api/memory/proposals` enforce user ownership on every operation.

## Documents (Milestone 3)

Existing owner-scoped `Document` rows now carry project scope, lifecycle
status, content hash/storage metadata, and durable `DocumentChunk` rows. New
documents are chunked with stable offsets in the existing document API.
`/api/documents/search` performs owner/project-scoped keyword retrieval and
returns document and chunk citations. The current implementation deliberately
uses OpenRouter's `/api/v1/embeddings` endpoint with
`openai/text-embedding-3-small` by default. Neon `pgvector` is enabled by
`20261207160000_pgvector_embeddings`; vector cosine search is preferred and
keyword search remains the fallback when the provider is unavailable.

## Tasks (Milestone 4)

User-facing tasks are separate from autonomous execution tasks. `UserTask`
supports project scope, status, priority, due dates/timezone, labels,
recurrence metadata, source references, and self-referencing subtasks. The
owner-scoped `/api/os/tasks` route and `/tasks` UI provide list, quick-add, and
completion flows; natural-language parsing is isolated in
`features/tasks/commands.ts` so suggestions can be confirmed before writes.

## Security boundaries

- Every project query is owner-scoped by `userId`.
- Activity payloads are server-created and do not contain credentials.
- Project deletion cascades project summaries and activities while existing
  conversation deletion semantics remain unchanged.
- Vector search and external connectors are not enabled by this foundation
  migration; both require their own reviewed implementation and tests.

## Resume Engine (Milestone 5)

`SessionSummary` stores durable session digests and source references. The resume engine resolves the most active non-archived owner project from recent conversations, activity, documents, and open tasks, then returns a sourced digest through `/api/os/resume`. The `/today` view surfaces the selected project, current summary, pending tasks, and recent sources.

## Connectors (Milestone 6)

Connectors use the typed `Connector` interface and registry under
`features/connectors`. GitHub reuses the existing encrypted OAuth credential
store, exposes safe health/listing operations, and persists owner-scoped
resources and resumable `SyncRun` records. `/api/connectors` reports connection
health and `/api/connectors/sync` runs a bounded GitHub repository sync. Any
future write tool must be marked sensitive and routed through the existing
exact approval system.

## Hardening (Milestone 7)

Account export now includes OS projects, memory proposals/items, tasks,
session summaries, connector resources, and sync runs without exporting
connector tokens. `scripts/os/eval.ts` runs deterministic retrieval, memory
secret, task-command, chunking, and resume-intent checks with a 90% failure
threshold. New routes keep owner scoping and external connector writes behind
the existing approval boundary.
