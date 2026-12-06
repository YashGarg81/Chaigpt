import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { jsonSchema } from "ai";
import { prisma } from "../lib/db";
import { createDurableTask, claimExecution } from "../features/agents/autonomous/persistence";
import { scheduleNextReadyStep } from "../features/agents/autonomous/scheduler";
import { executeRegisteredStepFenced } from "../features/agents/autonomous/execution";
import { runAgentWorkerOnce } from "../features/agents/autonomous/worker";
import { __setRegisteredToolProviderForTests } from "../features/agents/autonomous/tool-adapter";
import { decideExactActionApproval } from "../features/agents/autonomous/approvals";

const enabled = process.env.AUTONOMOUS_AGENTS_QA_DB === "1";
const userId = `e2-int-qa-${crypto.randomUUID()}`;
const plan = (id: string) => ({ version: 1 as const, goal: "controlled cancellation", constraints: [], limits: { maxSteps: 1, maxDurationMs: 120_000, maxReplans: 0, perStepTimeoutMs: 120_000, perToolTimeoutMs: 120_000, maxRetries: 0 }, steps: [{ id, order: 0, title: "controlled", description: "controlled", dependsOn: [], expectedOutput: "output", requiredTools: ["analyze_code"], toolName: "analyze_code", input: { value: "x" }, safety: "non_idempotent" as const, approvalClass: "read-only" as const, approvalRequired: false, successCriteria: ["settles"], maxAttempts: 1, timeoutMs: 120_000 }] });

describe.skipIf(!enabled)("E2 integration cancellation real QA", () => {
  beforeAll(async () => { await prisma.user.create({ data: { id: userId, clerkId: `clerk-${userId}` } }); }, 120_000);
  afterAll(async () => { await prisma.user.deleteMany({ where: { id: userId } }); }, 120_000);

  test("A: fenced step cancellation persists no success", async () => {
    let entered!: () => void;
    const enteredPromise = new Promise<void>(resolve => { entered = resolve; });
    let observed = false;
    const release = __setRegisteredToolProviderForTests(context => ({ analyze_code: { inputSchema: jsonSchema({ type: "object", properties: { value: { type: "string" } }, required: ["value"], additionalProperties: false }), execute: async (_args: unknown, options: { abortSignal?: AbortSignal }) => { expect(options.abortSignal).toBe(context.signal); entered(); await new Promise<never>((_resolve, reject) => { const onAbort = () => { observed = true; reject(new Error("cancelled")); }; if (options.abortSignal?.aborted) onAbort(); else options.abortSignal?.addEventListener("abort", onAbort, { once: true }); }); } } }));
    try {
      const task = await createDurableTask({ userId, agent: "integration", idempotencyKey: `e2-a-${crypto.randomUUID()}`, plan: plan("a"), availableTools: ["analyze_code"] });
      const claimed = await claimExecution({ taskId: task.id, ownerUserId: userId, workerId: "e2-step-worker", leaseMs: 120_000, expectedRevision: 0 });
      expect(claimed).toBeTruthy();
      const scheduled = await scheduleNextReadyStep({ taskId: task.id, ownerUserId: userId, workerId: "e2-step-worker", fencingToken: claimed!.fencingToken, executionRevision: claimed!.executionRevision });
      const step = await prisma.agentStep.findFirstOrThrow({ where: { taskId: task.id, idempotencyKey: scheduled.scheduled! } });
      const controller = new AbortController();
      const active = executeRegisteredStepFenced({ taskId: task.id, stepId: step.id, ownerUserId: userId, workerId: "e2-step-worker", fencingToken: claimed!.fencingToken, executionRevision: claimed!.executionRevision, toolName: "analyze_code", args: { value: "x" }, context: {}, signal: controller.signal, timeoutMs: 120_000 });
      await enteredPromise; controller.abort(new Error("shutdown")); const outcome = await active;
      expect(observed).toBe(true); expect(outcome.status).toBe("cancelled");
      const persisted = await prisma.agentTask.findUniqueOrThrow({ where: { id: task.id }, include: { steps: true, events: true } });
      expect(persisted.status).not.toBe("COMPLETED"); expect(persisted.steps[0].status).toBe("blocked"); expect(persisted.events.filter(event => event.type === "tool.started")).toHaveLength(1);
    } finally { release(); }
  }, 120_000);

  test("B: worker cancellation claims one task and starts one tool", async () => {
    let entered!: () => void;
    const enteredPromise = new Promise<void>(resolve => { entered = resolve; });
    const release = __setRegisteredToolProviderForTests(context => ({ analyze_code: { inputSchema: jsonSchema({ type: "object", properties: { value: { type: "string" } }, required: ["value"], additionalProperties: false }), execute: async (_args: unknown, options: { abortSignal?: AbortSignal }) => { expect(options.abortSignal).toBe(context.signal); entered(); await new Promise<never>((_resolve, reject) => options.abortSignal?.addEventListener("abort", () => reject(new Error("cancelled")), { once: true })); } } }));
    try {
      const task = await createDurableTask({ userId, agent: "integration", idempotencyKey: `e2-b-${crypto.randomUUID()}`, plan: plan("b"), availableTools: ["analyze_code"] });
      const controller = new AbortController(); const active = runAgentWorkerOnce({ taskId: task.id, workerId: "e2-canonical-worker", signal: controller.signal, leaseMs: 120_000 });
      await enteredPromise; controller.abort(new Error("shutdown")); const result = await active;
      expect(result.claimed).toBe(1);
      const persisted = await prisma.agentTask.findUniqueOrThrow({ where: { id: task.id }, include: { steps: true } });
      expect(persisted.status).not.toBe("COMPLETED"); expect(persisted.steps[0].status).toBe("blocked");
    } finally { release(); }
  }, 120_000);

  test("C: scheduled sensitive action resumes only after exact approval", async () => {
    let calls = 0;
    const release = __setRegisteredToolProviderForTests(() => ({ manage_geofence: { inputSchema: jsonSchema({ type: "object", properties: { action: { type: "string" }, geofenceId: { type: "string" } }, required: ["action", "geofenceId"], additionalProperties: false }), execute: async () => { calls++; return { ok: true }; } } }));
    try {
      const task = await createDurableTask({ userId, agent: "scheduled-agent", idempotencyKey: `e2-approval-${crypto.randomUUID()}`, plan: { version: 1, goal: "manage", constraints: [], limits: { maxSteps: 1, maxDurationMs: 120_000, maxReplans: 0, perStepTimeoutMs: 120_000, perToolTimeoutMs: 120_000, maxRetries: 0 }, steps: [{ id: "approval", order: 0, title: "manage", description: "manage", dependsOn: [], expectedOutput: "ok", requiredTools: ["manage_geofence"], toolName: "manage_geofence", input: { action: "status", geofenceId: "g-1" }, safety: "non_idempotent", approvalClass: "sensitive", approvalRequired: true, successCriteria: ["ok"], maxAttempts: 1, timeoutMs: 120_000 }] }, availableTools: ["manage_geofence"] });
      const first = await runAgentWorkerOnce({ taskId: task.id, workerId: "approval-worker", leaseMs: 120_000 });
      expect(first.claimed).toBe(1); expect(calls).toBe(0);
      const pending = await prisma.agentApproval.findFirstOrThrow({ where: { taskId: task.id } });
      expect(pending.status).toBe("pending");
      await decideExactActionApproval({ taskId: task.id, approvalId: pending.id, actorUserId: userId, decision: "approved" });
      const resumed = await runAgentWorkerOnce({ taskId: task.id, workerId: "approval-worker-2", leaseMs: 120_000 });
      expect(resumed.claimed).toBe(1);
      expect(calls).toBe(1);
    } finally { release(); }
  }, 120_000);
});
