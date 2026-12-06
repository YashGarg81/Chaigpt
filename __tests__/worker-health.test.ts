import { describe, expect, test } from "bun:test";
import { createWorkerHealth } from "../features/agents/autonomous/health";

describe("worker health", () => {
  test("reports heartbeat and staleness without persistence", () => {
    let now = 1000;
    const health = createWorkerHealth("worker-1", () => now);
    expect(health.snapshot().state).toBe("starting");
    health.heartbeat(2);
    expect(health.snapshot()).toEqual({ workerId: "worker-1", state: "running", lastHeartbeatAt: 1000, activeClaims: 2 });
    now = 2501;
    expect(health.isStale(1500)).toBe(true);
  });
});
