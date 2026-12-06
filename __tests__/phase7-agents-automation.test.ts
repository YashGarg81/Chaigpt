import { describe, expect, it } from "bun:test";
import {
  cancelTaskWorkspace,
  createTaskWorkspace,
  requiresHumanApproval,
} from "@/features/agents/core/task-engine";
import {
  createAutomationRule,
  toggleAutomationRule,
} from "@/features/automation/scheduler/automation-manager";

describe("Phase 7-C — Autonomous Agents, Task Workspace & Automation", () => {
  it("7.3 & 7.14: enforces human approval for consequential actions and user-scoped cancellation", () => {
    expect(requiresHumanApproval("delete user files")).toBe(true);
    expect(requiresHumanApproval("summarize research notes")).toBe(false);

    const task = createTaskWorkspace({
      userId: "u1",
      agent: "research",
      objective: "Publish report to production",
      stepTitles: ["Draft", "Review"],
    });
    expect(task.status).toBe("awaiting_approval");
    expect(() => cancelTaskWorkspace(task, "u2")).toThrow("Unauthorized");
    expect(cancelTaskWorkspace(task, "u1").status).toBe("cancelled");
  });

  it("7.8: validates IANA timezones and enforces user-scoped pause/resume", () => {
    expect(() =>
      createAutomationRule({
        userId: "u1",
        name: "Daily Tech",
        schedule: "0 9 * * *",
        timezone: "Invalid/Zone",
      })
    ).toThrow("Invalid IANA timezone");

    const rule = createAutomationRule({
      userId: "u1",
      name: "Daily Tech",
      schedule: "0 9 * * *",
      timezone: "Asia/Kolkata",
    });
    expect(rule.enabled).toBe(true);
    expect(toggleAutomationRule(rule, "u1", false).enabled).toBe(false);
    expect(() => toggleAutomationRule(rule, "u2", false)).toThrow("Unauthorized");
  });
});
