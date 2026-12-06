# ChaiGPT AI Image Studio — Test Report

Date: 2026-12-05

## Commands and outcomes

### Focused Image Studio and attachment coverage

```text
bun test __tests__\ai-image-studio.test.ts __tests__\phase3-4-attachments.test.ts __tests__\workstream4-attachment-api.test.ts __tests__\phasec-feature-scope.test.ts __tests__\provider-policy.test.ts __tests__\zzz-ai-image-studio-api.test.ts --reporter=dots

38 pass
0 fail
109 expect() calls
Ran 38 tests across 6 files. [1035.00ms]
```

### Full suite, default concurrency

Two final `bun test` runs each reported **410 pass, 2 fail**, 1,721
expectations, across 412 tests and 84 files. Both failures were test timeouts
at 5 seconds:

- `Phase 9.6 — Rate Limits and Quota Concurrency > handles concurrent rate-limit checks deterministically without throwing`
- `Stage 3 — Live Collaboration & Shared AI Generation (Unit / Mocked) > handles concurrent presence rate-limit checks without throwing`

The tests do not fail when run alone:

```text
bun test __tests__\phase9-rate-limit-quota-concurrency.test.ts __tests__\stage3-live-collaboration.test.ts --reporter=dots

6 pass
0 fail
33 expect() calls
Ran 6 tests across 2 files. [2.55s]
```

The entire suite passes with one test worker:

```text
bun test --max-concurrency=1

412 pass
0 fail
1721 expect() calls
Ran 412 tests across 84 files. [11.09s]
```

The contrast indicates timing sensitivity in the default concurrent run. The
default command is recorded as intermittent, not as a passing verification.

### Lint and type check

```text
bun run lint
```

Exit code: 0 (`$ eslint`).

```text
bunx tsc --noEmit --incremental false
```

Exit code: 0.

### Production build

```text
bun run build
```

Exit code: 0. Next.js 16.4.6 compiled successfully, completed TypeScript,
collected page data, and generated 49 static pages.

### Migration status

```text
bunx prisma migrate status
```

Final successful output:

```text
27 migrations found in prisma/migrations
Database schema is up to date!
```

The first final attempt returned `P1001` because the configured database host
could not be reached. A subsequent read-only retry succeeded. No migration
was created or applied. The existing AI Image Studio migration is
`20261205105600_ai_image_studio`.

## Browser verification

The signed-in `/images` UI was checked at 320, 390, 768, 1024 and 1440 CSS
pixels, with no horizontal overflow. Existing history reopening and private
output serving worked. A safe API submit returned HTTP 503 before provider
execution. The session had no active image attachments and already had
history records, so attachment actions and empty-history behavior were not
browser-verified. File-picker editing, browser deletion, live background
replacement and second-account checks were not performed.

No paid image-generation request was made. Screenshots are retained in the
session artifacts:

```text
ai-image-studio-320.png
ai-image-studio-390.png
ai-image-studio-768.png
ai-image-studio-1024.png
ai-image-studio-1440.png
```

