# ChaiGPT — Deep Research Mode Test Report

**Date:** 2026-12-04

- `__tests__/deep-research-mode.test.ts`: **3 pass, 0 fail** (10 `expect()` calls: Unicode PDF + clickable URLs + page numbers, empty optional sections + unsafe URL stripping, `validateResearchExportPayload` bounds & malformed payload rejection).
- `__tests__/workstream5-search-deep-research.test.ts`: **4 pass, 0 fail** (URL normalization/deduplication, SSRF rejection, `AbortSignal` cancellation, card rendering).
