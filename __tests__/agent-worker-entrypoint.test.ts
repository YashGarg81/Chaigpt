import { describe, expect, test } from "bun:test";
import { runWorkerEntrypoint, runWorkerProcess } from "../scripts/agent-worker";

describe("agent worker entrypoint lifecycle", () => {
  test("disconnects once after worker settles", async () => {
    const events: string[] = [];
    const controller = new AbortController();
    await runWorkerEntrypoint({ signal: controller.signal, run: async ({ signal }) => { events.push(`run:${signal === controller.signal}`); }, disconnect: async () => { events.push("disconnect"); } });
    expect(events).toEqual(["run:true", "disconnect"]);
  });

  test("disconnects after worker failure", async () => {
    const events: string[] = [];
    await expect(runWorkerEntrypoint({ run: async () => { events.push("run"); throw new Error("worker failure"); }, disconnect: async () => { events.push("disconnect"); } })).rejects.toThrow("worker failure");
    expect(events).toEqual(["run", "disconnect"]);
  });

  test("SIGTERM aborts active work, removes the handler, and disconnects once", async () => {
    const events: string[] = [];
    let signalHandler!: () => void;
    const active = new Promise<void>(resolve => setTimeout(() => { events.push("settled"); resolve(); }, 10));
    await runWorkerProcess({
      run: async ({ signal }) => { events.push(`aborted:${signal.aborted}`); signalHandler(); await active; events.push(`after:${signal.aborted}`); },
      disconnect: async () => { events.push("disconnect"); },
      onSignal: handler => { signalHandler = handler; events.push("registered"); },
      offSignal: () => { events.push("removed"); },
    });
    expect(events).toEqual(["registered", "aborted:false", "settled", "after:false", "disconnect", "removed"]);
  });

  test("repeated SIGINT/SIGTERM-style shutdown is idempotent", async () => {
    let calls = 0;
    let handler!: () => void;
    await runWorkerProcess({ run: async ({ signal, stopSignal }) => { handler(); handler(); expect(signal.aborted).toBe(false); expect(stopSignal?.aborted).toBe(true); }, disconnect: async () => { calls++; }, onSignal: h => { handler = h; }, offSignal: () => {} });
    expect(calls).toBe(1);
  });

  test("cancels active work only after the grace period", async () => {
    let stop!: () => void;
    let cancelled = false;
    await runWorkerProcess({ shutdownGraceMs: 5, run: async ({ signal }) => { stop(); await new Promise<void>(resolve => signal.addEventListener("abort", () => { cancelled = true; resolve(); }, { once: true })); }, disconnect: async () => {}, onSignal: handler => { stop = handler; }, offSignal: () => {} });
    expect(cancelled).toBe(true);
  });
});
