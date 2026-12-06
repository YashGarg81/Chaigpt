# ChaiGPT — Deep Research Mode Specification

**Date:** 2026-12-04

- **Workflow:** Question -> Multi-source Tavily search -> Deduplication & bounded attribution -> Cross-source comparison -> Cited structured report -> Clickable PDF export.
- **Comparison Categories:** `verified`, `synthesis`, `contradiction`, `insufficient_evidence`.
- **PDF Export:** `pdfkit` multi-page PDF with title, date, sections, inline `[n]` citations, clickable reference URLs, and page numbers.
- **Security:** Clerk auth, `checkRateLimit`, `isSafePublicUrl` SSRF/URL validation, untrusted content isolation.
