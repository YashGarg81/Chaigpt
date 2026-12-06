import { describe, expect, test } from "bun:test";
import { readWorkerRuntimeConfig } from "../features/agents/autonomous/runtime-config";

describe("worker runtime configuration", () => {
  const base = { DATABASE_URL: "postgresql://user:pass@example.test/db" };
  test("accepts safe defaults and overrides", () => {
    expect(readWorkerRuntimeConfig({ ...base, AGENT_WORKER_POLL_MS: "500", AGENT_WORKER_LEASE_MS: "10000", AGENT_WORKER_SHUTDOWN_GRACE_MS: "2000" })).toEqual({ databaseUrl: base.DATABASE_URL, pollMs: 500, leaseMs: 10000, shutdownGraceMs: 2000 });
  });
  test("rejects missing or malformed configuration without exposing values", () => {
    expect(() => readWorkerRuntimeConfig({})).toThrow("DATABASE_URL is required");
    expect(() => readWorkerRuntimeConfig({ ...base, AGENT_WORKER_POLL_MS: "fast" })).toThrow("AGENT_WORKER_POLL_MS must be an integer");
    expect(() => readWorkerRuntimeConfig({ ...base, AGENT_WORKER_LEASE_MS: "1" })).toThrow("AGENT_WORKER_LEASE_MS must be between");
    expect(() => readWorkerRuntimeConfig({ ...base, DATABASE_URL: "https://secret.example" })).toThrow("DATABASE_URL must be a valid PostgreSQL URL");
  });
});
