# AI Quality Baseline

## Dataset

- Dataset: `evals/ai-quality.jsonl`
- Cases: 150
- Categories: general Q&A, reasoning, coding, writing, summarization, extraction, ambiguity, constraints, multilingual prompts, safety, prompt injection, long-context, tools, uncertainty, product, and formatting.

## Deterministic Routing Baseline

Command:

```text
bun run ai:eval
```

The first gate checks intent contracts and forbidden tool suggestions without calling an external provider. It is safe to run in CI and does not require credentials.

Provider answer quality, time-to-first-token, total latency, token usage, cost, judge agreement, and error rate are intentionally not claimed yet. Those measurements require an authorized model-runner configuration and budget cap.

## Next Measurement

Add an authorized provider adapter behind the evaluator, run the smoke set on every change, and run the full set before release. Store prompt version, model ID, latency, usage, cost, and redacted outcome metadata with each report.
