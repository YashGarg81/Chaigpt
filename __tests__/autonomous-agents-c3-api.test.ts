import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const routeFiles = [
  "app/api/agents/route.ts",
  "app/api/agents/[id]/route.ts",
  "app/api/agents/[id]/steps/route.ts",
  "app/api/agents/[id]/approvals/route.ts",
  "app/api/agents/[id]/approvals/[approvalId]/route.ts",
  "app/api/agents/[id]/events/route.ts",
];

describe("C3 autonomous-agent API surface", () => {
  test("required route inventory exists", () => {
    for (const file of routeFiles) {
      expect(existsSync(join(root, file))).toBe(true);
    }
  });

  test("routes use Clerk authentication and derived server user", () => {
    for (const file of routeFiles) {
      const source = readFileSync(join(root, file), "utf8");
      expect(source).toContain("auth.protect()");
      expect(source).toContain("requireUser()");
    }
  });

  test("task collection validates payload, pagination and idempotency", () => {
    const source = readFileSync(join(root, "app/api/agents/route.ts"), "utf8");
    expect(source).toContain("createSchema");
    expect(source).toContain("idempotencyKey");
    expect(source).toContain("nextCursor");
    expect(source).toContain("take: limit + 1");
  });

  test("nested routes enforce owner or conversation membership", () => {
    for (const file of routeFiles.slice(1, 4)) {
      const source = readFileSync(join(root, file), "utf8");
      expect(source).toContain("Task not found");
    }
  });

  test("approval and event routes expose no raw action JSON or secret fields", () => {
    const approvalSource = readFileSync(join(root, "app/api/agents/[id]/approvals/route.ts"), "utf8");
    expect(approvalSource).not.toContain("actionJson");
    expect(approvalSource).not.toContain("actionSha256");
    const eventSource = readFileSync(join(root, "app/api/agents/[id]/events/route.ts"), "utf8");
    expect(eventSource).not.toContain("idempotencyKey");
  });
});
