# Workstream 5: Search & Deep Research

## Status
- **Implementation:** **IMPLEMENTATION COMPLETE**
- **Automated Regression:** **AUTOMATED TESTS PASS** (334/334 `bun test`, `tsc --noEmit`, `lint`, `build`, `prisma validate`, `prisma migrate status`, `git diff --check`)
- **Browser QA:** **BROWSER QA PASS** (authenticated on `http://localhost:3000/c/cmx7n2pyg003fqwunzn6qlmg3`: Web Search `[1]`–`[5]`, Deep Research `live` `[1]`–`[8]`, reload persistence, mid-stream `Stop generating` cancellation, post-cancel retry, keyboard `Enter` Expand/Collapse + `aria-expanded`, `Copy` -> `Copied`, responsive layout, `0` console errors)
- **Workstream Acceptance:** **WORKSTREAM 5 ACCEPTED**

## Before / After Behavior
1. **Deep Research Card Field Mapping (`features/conversation/components/rich-response-cards.tsx`)**
   - **Before:** `deep_research` card read `output.topic` and `output.summary`, causing it to fall back to `"Deep Research"` and omit the executive summary.
   - **After:** Reads `output.objective ?? output.topic`, `output.executiveSummary ?? output.summary`, `output.freshness`, `output.retrievedAt`, `output.limitations`, and `output.sources` (with `domain`, `publishedDate`, and `snippet`). Preserves backward compatibility for legacy `topic`/`summary` payloads.
2. **Research Quality & Progress (`features/research/planning/deep-research.ts`)**
   - **Before:** Single `basic` Tavily search with `maxResults: 6`, no domain diversity count, no stage tracking, and no explicit `AbortError` handling.
   - **After:** Uses `searchDepth: "advanced"` (default, bounded by `PROVIDER_POLICIES.tavily`), up to 8 deduplicated sources, computes `domainCount`, surfaces explicit single-domain and cached-result limitations, and records actual execution stages (`query_formulated`, `tavily_search_executed`, `sources_synthesized`).
3. **Cancellation & Error States (`features/tools/utils/tool-registry.ts`, `rich-response-cards.tsx`)**
   - **After:** `deep_research` checks `context.signal?.aborted` and catches `AbortError` to return `{ error: "Research cancelled by user", cancelled: true, doNotFabricate: true }`. The card renders dedicated `"Cancelled"` and `"Error"` badges and genuine `"Running Tavily research & synthesizing sources..."` progress state.

## Architecture Reused
- `features/realtime/providers/tavily.ts` (`searchWithTavily`, `deduplicateAndFilterSearchResults`, `normalizeUrlForDedupe`)
- `features/search/utils/web-search.ts` (`isSafePublicUrl` SSRF protection)
- `features/tools/utils/tool-registry.ts` (`getRegisteredChatTools`)
- `features/conversation/components/rich-response-cards.tsx` (`renderRichToolCards`, `dedupeSources`, `sanitizeExternalUrl`)
- Existing conversation/message persistence (`app/api/chat/route.ts`) — no new Prisma model or migration required.

## Files Changed
- `features/research/planning/deep-research.ts`
- `features/tools/utils/tool-registry.ts`
- `features/conversation/components/rich-response-cards.tsx`
- `__tests__/workstream5-search-deep-research.test.ts`
- `docs/WORKSTREAM_5_SEARCH_DEEP_RESEARCH.md`
- `docs/PRE_PHASE_9_FEATURE_MATRIX.md`
- `docs/PRE_PHASE_9_GAP_REGISTER.md`

## Migration Status
- No schema changes or migrations were created (`bunx prisma migrate status`: 16 migrations up to date).
