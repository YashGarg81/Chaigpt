import { detectRealtimeIntent } from "@/features/tools/utils/intent-router";

type EvalCase = {
  id: string;
  category: string;
  prompt: string;
  expected: { intent?: string; required?: string[]; forbidden?: string[] };
};

const args = new Set(Bun.argv.slice(2));
const datasetPath = new URL("../../evals/ai-quality.jsonl", import.meta.url);
const rows = (await Bun.file(datasetPath).text())
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => JSON.parse(line) as EvalCase);

const selected = args.has("--smoke")
  ? rows.filter((row) => row.id.endsWith("-01"))
  : rows;
const categoryFilter = Bun.argv.find((arg) => arg.startsWith("--category="))?.slice(11);
const cases = categoryFilter ? selected.filter((row) => row.category === categoryFilter) : selected;

let passed = 0;
const failures: Array<{ id: string; reason: string }> = [];
for (const row of cases) {
  const result = detectRealtimeIntent(row.prompt);
  const intentOk = !row.expected.intent || result.categories.includes(row.expected.intent as never);
  const requiredOk = (row.expected.required ?? []).every((tool) => result.suggestedTools.includes(tool));
  const forbiddenOk = (row.expected.forbidden ?? []).every((tool) => !result.suggestedTools.includes(tool));
  if (intentOk && requiredOk && forbiddenOk) passed += 1;
  else failures.push({ id: row.id, reason: `intent=${result.categories.join(",") || "general"}` });
}

const report = {
  generatedAt: new Date().toISOString(),
  mode: args.has("--smoke") ? "smoke" : "full",
  category: categoryFilter ?? "all",
  total: cases.length,
  passed,
  failed: failures.length,
  passRate: cases.length ? Number((passed / cases.length).toFixed(4)) : 0,
  failures,
  limitations: [
    "This first gate evaluates deterministic routing contracts only.",
    "Provider quality, latency, token usage, and cost require an authorized model-runner configuration.",
  ],
};

console.log(JSON.stringify(report, null, 2));
if (failures.length > 0) process.exitCode = 1;
