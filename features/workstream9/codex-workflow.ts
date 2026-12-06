export interface StructuredTaskLog {
  ts: string;
  level: "info" | "warn" | "error";
  event: string;
  message: string;
}

const SECRET_PATTERNS = [
  /\bgh[pousr]_[A-Za-z0-9_]{16,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bBearer\s+[A-Za-z0-9._-]{12,}\b/gi,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
];

export function redactSecrets(input: string): string {
  let out = input;
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, "[REDACTED]");
  }
  return out;
}

export function appendStructuredLog(
  logs: StructuredTaskLog[],
  entry: Omit<StructuredTaskLog, "ts">
): StructuredTaskLog[] {
  const next: StructuredTaskLog = {
    ts: new Date().toISOString(),
    level: entry.level,
    event: entry.event.slice(0, 64),
    message: redactSecrets(entry.message).slice(0, 500),
  };
  return [...logs.slice(-99), next];
}

export interface CodexProposal {
  repoFullName: string;
  branch: string;
  readOnly: true;
  requiresHumanApproval: true;
  plan: string[];
  proposedDiff: string;
}

export function buildCodexProposal(input: {
  repoFullName: string;
  branch: string;
  objective: string;
}): CodexProposal {
  const cleanObjective = redactSecrets(input.objective.trim()).slice(0, 300);
  return {
    repoFullName: input.repoFullName,
    branch: input.branch,
    readOnly: true,
    requiresHumanApproval: true,
    plan: [
      `Inspect ${input.repoFullName}@${input.branch} (read-only)`,
      `Analyze objective: ${cleanObjective}`,
      "Generate proposed diff for human review (no automatic write/commit)",
    ],
    proposedDiff: `--- a/README.md\n+++ b/README.md\n@@ -1,1 +1,2 @@\n+# Proposed change for: ${cleanObjective}\n`,
  };
}
