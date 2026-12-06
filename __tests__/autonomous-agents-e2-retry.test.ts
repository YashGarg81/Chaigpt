import { describe, expect, test } from "bun:test";
import { automationRetryDelayMs, MAX_AUTOMATION_RETRY_DELAY_MS, MAX_AUTOMATION_RUN_ATTEMPTS, retryAutomationRun } from "../features/automation/scheduler/automation-runs";

describe("E2 bounded retry policy", () => {
  test("uses bounded exponential backoff", () => {
    expect(automationRetryDelayMs(1)).toBe(1_000);
    expect(automationRetryDelayMs(2)).toBe(2_000);
    expect(automationRetryDelayMs(20)).toBe(MAX_AUTOMATION_RETRY_DELAY_MS);
    expect(MAX_AUTOMATION_RUN_ATTEMPTS).toBe(3);
  });
  test("does not retry uncertain or permanent failures", async () => {
    expect(await retryAutomationRun({ runId: "missing", workerId: "worker", executionRevision: 1, error: "ambiguous", retryable: true, uncertain: true, persistTerminal: false })).toEqual({ retried: false, terminal: true, reason: "UNCERTAIN_OUTCOME" });
    expect(await retryAutomationRun({ runId: "missing", workerId: "worker", executionRevision: 1, error: "invalid", retryable: false, persistTerminal: false })).toEqual({ retried: false, terminal: true, reason: "NON_RETRYABLE" });
  });
});
