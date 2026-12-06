import { chunkDocumentText, rankKeywordMatches } from "@/features/documents/chunking";
import { containsSensitiveSecret } from "@/features/memory/service";
import { parseTaskCommand } from "@/features/tasks/commands";
import { isResumeIntent } from "@/features/resume/engine";

type Score = { name: string; passed: number; total: number };
const scores: Score[] = [];
function check(name: string, passed: boolean, total = 1) { scores.push({ name, passed: passed ? total : 0, total }); }
const chunks = chunkDocumentText("Project decision: use PostgreSQL.\n".repeat(100));
check("document chunking", chunks.length > 1 && chunks.every((chunk) => chunk.text.length > 0));
check("retrieval hit", rankKeywordMatches([{ id: "a", text: "PostgreSQL decision", sequence: 0, page: null }, { id: "b", text: "unrelated", sequence: 1, page: null }], "PostgreSQL")[0]?.id === "a");
check("secret rejection", containsSensitiveSecret("api_key=do-not-store"));
check("resume intent", isResumeIntent("Continue where I left off yesterday"));
check("task command", parseTaskCommand("add a task to review the schema by Friday")?.title === "review the schema");
const passed = scores.reduce((sum, score) => sum + score.passed, 0);
const total = scores.reduce((sum, score) => sum + score.total, 0);
console.log(JSON.stringify({ passed, total, score: total ? passed / total : 0, checks: scores }, null, 2));
if (passed / total < 0.9) process.exit(1);
