export interface WorkerHealthSnapshot {
  workerId: string;
  state: "starting" | "running" | "stopping" | "stopped";
  lastHeartbeatAt: number;
  activeClaims: number;
}

let observedWorker: WorkerHealthSnapshot | null = null;

export function publishWorkerHealth(snapshot: WorkerHealthSnapshot) { observedWorker = snapshot; }
export function getObservedWorkerHealth() { return observedWorker; }

export function summarizeSchedulerHealth(lastTickAt: number | null, state: WorkerHealthSnapshot["state"] | null, now = Date.now(), maxAgeMs = 90_000) {
  const ageSeconds = lastTickAt === null ? null : Math.max(0, Math.floor((now - lastTickAt) / 1000));
  const workerAlive = state === "running" && lastTickAt !== null && now - lastTickAt < maxAgeMs;
  return { workerAlive, lastTickAt: lastTickAt === null ? null : new Date(lastTickAt).toISOString(), ageSeconds };
}

export function createWorkerHealth(workerId: string, now: () => number = Date.now) {
  let snapshot: WorkerHealthSnapshot = { workerId, state: "starting", lastHeartbeatAt: now(), activeClaims: 0 };
  return {
    heartbeat(activeClaims = snapshot.activeClaims) {
      snapshot = { ...snapshot, state: "running", lastHeartbeatAt: now(), activeClaims };
      return snapshot;
    },
    setState(state: WorkerHealthSnapshot["state"]) {
      snapshot = { ...snapshot, state, lastHeartbeatAt: now() };
      return snapshot;
    },
    setActiveClaims(activeClaims: number) {
      snapshot = { ...snapshot, activeClaims };
      return snapshot;
    },
    snapshot() { return snapshot; },
    isStale(maxAgeMs: number) { return now() - snapshot.lastHeartbeatAt > maxAgeMs; },
  };
}
