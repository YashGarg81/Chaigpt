import { describe, expect, test } from "bun:test";
import { summarizeSchedulerHealth } from "@/features/agents/autonomous/health";

describe("scheduler health contract", () => {
  test("fresh heartbeat is alive", () => expect(summarizeSchedulerHealth(100_000, "running", 100_001).workerAlive).toBe(true));
  test("stale heartbeat is not alive", () => expect(summarizeSchedulerHealth(0, "running", 90_001).workerAlive).toBe(false));
  test("missing heartbeat is not alive", () => expect(summarizeSchedulerHealth(null, null).workerAlive).toBe(false));
  test("non-running heartbeat is not alive", () => expect(summarizeSchedulerHealth(Date.now(), "stopped").workerAlive).toBe(false));
});
