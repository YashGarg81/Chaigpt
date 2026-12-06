import { describe, expect, it } from "bun:test";
import {
  clampPagination,
  validateRepoFullName,
} from "@/features/workstream9/github-discovery";
import {
  appendStructuredLog,
  buildCodexProposal,
  redactSecrets,
} from "@/features/workstream9/codex-workflow";

describe("Workstream 9 — Tasks & Codex", () => {
  it("validates repository names and bounds pagination", () => {
    expect(validateRepoFullName("octocat/hello-world")).toBe("octocat/hello-world");
    expect(validateRepoFullName("../etc/passwd")).toBeNull();
    expect(validateRepoFullName("invalid")).toBeNull();
    expect(clampPagination("0", "500")).toEqual({ page: 1, perPage: 50 });
    expect(clampPagination("3", "10")).toEqual({ page: 3, perPage: 10 });
  });

  it("redacts secrets in structured logs and caps log retention at 100", () => {
    const redacted = redactSecrets("token=ghp_1234567890abcdef1234567890abcdef Bearer secret_token_12345");
    expect(redacted).not.toContain("ghp_1234567890abcdef");
    expect(redacted).not.toContain("secret_token_12345");
    expect(redacted).toContain("[REDACTED]");

    let logs = [] as ReturnType<typeof appendStructuredLog>;
    for (let i = 0; i < 105; i++) {
      logs = appendStructuredLog(logs, { level: "info", event: "step", message: `msg ${i}` });
    }
    expect(logs).toHaveLength(100);
    expect(logs[99]?.message).toBe("msg 104");
  });

  it("builds read-only Codex proposal requiring human approval", () => {
    const proposal = buildCodexProposal({
      repoFullName: "acme/chai-app",
      branch: "main",
      objective: "Add unit test with sk-1234567890abcdef1234567890",
    });
    expect(proposal.readOnly).toBe(true);
    expect(proposal.requiresHumanApproval).toBe(true);
    expect(proposal.proposedDiff).toContain("[REDACTED]");
    expect(proposal.proposedDiff).not.toContain("sk-1234567890");
  });
});
