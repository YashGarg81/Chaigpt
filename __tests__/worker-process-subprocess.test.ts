import { describe, expect, test } from "bun:test";

describe("actual worker process entrypoint", () => {
  async function runSignal(signal: "SIGTERM" | "SIGINT") {
    const child = Bun.spawn([process.execPath, "run", "scripts/agent-worker.ts"], { stdout: "pipe", stderr: "pipe", cwd: process.cwd(), env: { ...process.env, AGENT_WORKER_TEST_MODE: "1" } });
    let output = "";
    const reader = child.stdout.getReader();
    try {
      while (!output.includes("ready\n")) { const next = await reader.read(); if (next.done) break; output += new TextDecoder().decode(next.value); }
      expect(output).toContain("ready");
      child.kill(signal);
      const exitCode = await child.exited;
      while (true) { const next = await reader.read(); if (next.done) break; output += new TextDecoder().decode(next.value); }
      expect(exitCode).toBe(0);
      expect(output.match(/ready/g)?.length).toBe(1);
      expect(output.match(/aborted/g)?.length).toBe(1);
      expect(output.match(/disconnect/g)?.length).toBe(1);
    } finally { reader.releaseLock(); if (!child.killed) child.kill(); }
  }

  test.skipIf(process.platform === "win32")("SIGTERM settles active work and disconnects exactly once", async () => { await runSignal("SIGTERM"); }, 30_000);
  test.skipIf(process.platform === "win32")("SIGINT settles active work and disconnects exactly once", async () => { await runSignal("SIGINT"); }, 30_000);
});
