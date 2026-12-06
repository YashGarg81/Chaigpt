import { prisma } from "@/lib/db";
import { runAgentWorker } from "@/features/agents/autonomous/worker";
import { createWorkerHealth } from "@/features/agents/autonomous/health";
import { publishWorkerHealth } from "@/features/agents/autonomous/health";
import { readWorkerRuntimeConfig } from "@/features/agents/autonomous/runtime-config";

export async function runWorkerEntrypoint(deps: {
  run?: (input: { signal: AbortSignal; stopSignal?: AbortSignal }) => Promise<unknown>;
  disconnect?: () => Promise<void>;
  signal?: AbortSignal;
  stopSignal?: AbortSignal;
} = {}) {
  const controller = deps.signal ? undefined : new AbortController();
  const signal = deps.signal ?? controller!.signal;
  const run = deps.run ?? ((input: { signal: AbortSignal; stopSignal?: AbortSignal }) => runAgentWorker(input));
  const disconnect = deps.disconnect ?? (() => prisma.$disconnect());
  try {
    await run({ signal, stopSignal: deps.stopSignal });
  } finally {
    await disconnect();
  }
}

export async function runWorkerProcess(deps: {
  run?: (input: { signal: AbortSignal; stopSignal?: AbortSignal }) => Promise<unknown>;
  disconnect?: () => Promise<void>;
  onSignal?: (handler: () => void) => void;
  offSignal?: (handler: () => void) => void;
  signalName?: "SIGINT" | "SIGTERM";
  shutdownGraceMs?: number;
  onStopping?: () => void;
  onStopped?: () => void;
} = {}) {
  const controller = new AbortController();
  const stopClaims = new AbortController();
  let stopping = false;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    deps.onStopping?.();
    stopClaims.abort(new Error("Worker stopping"));
    const grace = Math.max(1, deps.shutdownGraceMs ?? 30_000);
    graceTimer = setTimeout(() => controller.abort(new Error("Worker shutdown grace expired")), grace);
  };
  const onSignal = deps.onSignal ?? ((handler: () => void) => { process.on("SIGINT", handler); process.on("SIGTERM", handler); });
  const offSignal = deps.offSignal ?? ((handler: () => void) => { process.off("SIGINT", handler); process.off("SIGTERM", handler); });
  onSignal(stop);
  try { return await runWorkerEntrypoint({ run: deps.run, disconnect: deps.disconnect, signal: controller.signal, stopSignal: stopClaims.signal }); }
  finally { if (graceTimer) clearTimeout(graceTimer); offSignal(stop); deps.onStopped?.(); }
}

if (import.meta.main && process.env.AGENT_WORKER_TEST_MODE === "1") {
  await runWorkerProcess({ shutdownGraceMs: 100, run: async ({ signal }) => { console.log("ready"); await new Promise<void>(resolve => signal.addEventListener("abort", () => { console.log("aborted"); resolve(); }, { once: true })); }, disconnect: async () => { console.log("disconnect"); } });
} else if (import.meta.main) {
  const health = createWorkerHealth(`agent-worker-${crypto.randomUUID()}`);
  const persistHealth = async (snapshot: ReturnType<typeof health.snapshot>) => {
    await prisma.schedulerHeartbeat.upsert({ where: { id: "scheduler" }, create: { id: "scheduler", workerId: snapshot.workerId, state: snapshot.state, lastTickAt: new Date(snapshot.lastHeartbeatAt), activeClaims: snapshot.activeClaims }, update: { workerId: snapshot.workerId, state: snapshot.state, lastTickAt: new Date(snapshot.lastHeartbeatAt), activeClaims: snapshot.activeClaims } });
  };
  publishWorkerHealth(health.setState("starting"));
  await persistHealth(health.snapshot());
  const config = readWorkerRuntimeConfig();
  console.log("worker started", health.snapshot().workerId);
  const heartbeatTimer = setInterval(() => { const snapshot = health.heartbeat(); console.log("tick", new Date(snapshot.lastHeartbeatAt).toISOString()); publishWorkerHealth(snapshot); void persistHealth(snapshot); }, config.pollMs);
  try { await runWorkerProcess({ shutdownGraceMs: config.shutdownGraceMs, onStopping: () => { const snapshot = health.setState("stopping"); publishWorkerHealth(snapshot); void persistHealth(snapshot); }, onStopped: () => { const snapshot = health.setState("stopped"); publishWorkerHealth(snapshot); void persistHealth(snapshot); }, run: ({ signal, stopSignal }) => runAgentWorker({ signal, stopSignal, pollMs: config.pollMs, workerId: health.snapshot().workerId, heartbeat: active => { const snapshot = health.heartbeat(active); publishWorkerHealth(snapshot); void persistHealth(snapshot); } }) }); } finally { clearInterval(heartbeatTimer); }
}
