# ChaiGPT — Stage 4 Audit: Context Window Monitoring & Warnings

**Date:** 2026-12-04

## Existing Architecture Audit
- `features/context/utils/token-budget.ts`: Provides `getModelContextConfig()`, `estimateTextTokens()`, and `calculateTokenBudget()`. Missing `"openai/gpt-oss-120b"` in `MODEL_CONTEXT_REGISTRY` (falls back to 32k default).
- `features/context/services/context-assembler.ts`: Computes `shouldCompact` internally during `assembleChatContext()`, but does not expose a centralized utilization/warning status to the UI or shared participants.
- `app/api/chat/route.ts`: Records `TokenUsage` (`isEstimated`) and `QuotaReservation`, but has no pre-flight context status endpoint or user-facing warning banner.

## Threshold Design
Centralized in `features/context/utils/context-monitoring.ts`:
- `normal`: utilization `< 70%`
- `approaching`: `70% <= utilization < 85%`
- `high`: `85% <= utilization < 95%`
- `exhausted`: `utilization >= 95%` or `usedInputTokens >= maxInputTokens`
