import { afterEach, describe, expect, test } from "bun:test";
import { jsonSchema } from "ai";
import { __setRegisteredToolProviderForTests, executeRegisteredTool } from "../features/agents/autonomous/tool-adapter";

const inputSchema = jsonSchema<{ value: string }>({ type: "object", properties: { value: { type: "string" } }, required: ["value"], additionalProperties: false });
const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

describe("registered-tool cancellation lifecycle", () => {
  test("waits for a controlled tool to observe abort and settle", async () => {
    let entered!: () => void;
    let observed = false;
    const enteredPromise = new Promise<void>(resolve => { entered = resolve; });
    const release = __setRegisteredToolProviderForTests(context => ({
      analyze_code: { inputSchema, execute: async (_args: unknown, options: { abortSignal?: AbortSignal }) => {
        expect(options.abortSignal).toBe(context.signal);
        entered();
        await new Promise<never>((_resolve, reject) => {
          const onAbort = () => { observed = true; reject(new Error("controlled cancellation")); };
          if (options.abortSignal?.aborted) onAbort(); else options.abortSignal?.addEventListener("abort", onAbort, { once: true });
        });
      } }
    }));
    cleanups.push(release);
    const controller = new AbortController();
    const active = executeRegisteredTool({ toolName: "analyze_code", args: { value: "x" }, context: { userId: "test" }, signal: controller.signal, timeoutMs: 1_000 });
    await enteredPromise;
    controller.abort(new Error("shutdown"));
    const result = await active;
    expect(observed).toBe(true);
    expect(result.status).toBe("cancelled");
    expect(result.sideEffectUncertain).toBe(true);
  });

  test("bounds an uncooperative tool without reporting success", async () => {
    let entered!: () => void;
    const enteredPromise = new Promise<void>(resolve => { entered = resolve; });
    const release = __setRegisteredToolProviderForTests(() => ({
      analyze_code: { inputSchema, execute: async () => { entered(); return await new Promise<never>(() => {}); } }
    }));
    cleanups.push(release);
    const controller = new AbortController();
    const active = executeRegisteredTool({ toolName: "analyze_code", args: { value: "x" }, context: { userId: "test" }, signal: controller.signal, timeoutMs: 20 });
    await enteredPromise;
    controller.abort(new Error("shutdown"));
    const result = await active;
    expect(["cancelled", "timeout"]).toContain(result.status);
    expect(result.sideEffectUncertain).toBe(true);
  });

  test("normal no-signal execution still succeeds", async () => {
    const release = __setRegisteredToolProviderForTests(() => ({ analyze_code: { inputSchema, execute: async () => ({ ok: true }) } }));
    cleanups.push(release);
    const result = await executeRegisteredTool({ toolName: "analyze_code", args: { value: "x" }, context: { userId: "test" } });
    expect(result.status).toBe("completed");
    expect(result.output).toEqual({ ok: true });
  });
});
