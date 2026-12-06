import { prisma } from "@/lib/db";
import { requireUser } from "@/features/auth/action/require-user";
import { getObservedWorkerHealth } from "@/features/agents/autonomous/health";

export async function GET() {
  await requireUser();
  let database: "healthy" | "unavailable" = "healthy";
  try { await prisma.$queryRaw`SELECT 1`; } catch { database = "unavailable"; }
  const worker = getObservedWorkerHealth();
  return Response.json({ application: "healthy", database, worker: worker ? { ...worker, lastHeartbeatAt: new Date(worker.lastHeartbeatAt).toISOString() } : { state: "unavailable" }, crossProcessHeartbeat: "not_configured" }, { status: database === "healthy" ? 200 : 503, headers: { "cache-control": "no-store" } });
}
