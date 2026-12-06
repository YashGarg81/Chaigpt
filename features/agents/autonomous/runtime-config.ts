export interface WorkerRuntimeConfig {
  databaseUrl: string;
  pollMs: number;
  leaseMs: number;
  shutdownGraceMs: number;
}

function boundedNumber(env: Record<string, string | undefined>, name: string, fallback: number, min: number, max: number) {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  if (!/^\d+$/.test(raw.trim())) throw new Error(`${name} must be an integer`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`${name} must be between ${min} and ${max}`);
  return value;
}

export function readWorkerRuntimeConfig(env: Record<string, string | undefined> = process.env): WorkerRuntimeConfig {
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) throw new Error("DATABASE_URL is required for the agent worker");
  try { const parsed = new URL(databaseUrl); if (!/^postgres(ql)?$/.test(parsed.protocol.replace(":", ""))) throw new Error(); }
  catch { throw new Error("DATABASE_URL must be a valid PostgreSQL URL"); }
  return {
    databaseUrl,
    pollMs: boundedNumber(env, "AGENT_WORKER_POLL_MS", 2_000, 250, 60_000),
    leaseMs: boundedNumber(env, "AGENT_WORKER_LEASE_MS", 30_000, 5_000, 300_000),
    shutdownGraceMs: boundedNumber(env, "AGENT_WORKER_SHUTDOWN_GRACE_MS", 30_000, 1_000, 300_000),
  };
}
