# ChaiGPT — Deep Research Mode Audit

**Date:** 2026-12-04

## Existing Architecture
- `features/research/planning/deep-research.ts`: `runDeepResearch()` using `searchWithTavily()`, returning `objective`, `executiveSummary`, `sources`, `freshness`, `limitations`, `stagesCompleted`, `domainCount`.
- `features/realtime/providers/tavily-extract.ts`: `extractWithTavily()` available for bounded page extraction.
- `features/tools/utils/tool-registry.ts`: `deep_research` tool registered in `getRegisteredChatTools()`.
- `features/conversation/components/rich-response-cards.tsx`: Renders `deep_research` cards with expand/collapse, citations, and progress/cancelled/error states.
- `features/export/utils/formatters.ts`: Uses `pdfkit` (`^0.21.0`) for multi-page Unicode PDF generation.

## Gaps to Close
1. Cross-source comparison (`comparisons`) and structured report sections (`scopeAndMethodology`, `detailedFindings`, `conclusions`) with inline `[1]`, `[2]` citations.
2. Dedicated `DeepResearchReport` PDF exporter (`features/research/utils/research-pdf.ts`) with clickable URLs and page numbers.
3. Authenticated `POST /api/research/export/pdf` route and **Export PDF** button on `deep_research` cards.
