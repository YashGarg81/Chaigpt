import { getObservedWorkerHealth } from "@/features/agents/autonomous/health";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { prisma } from "@/lib/db";

export async function GET() {
  try {
    const userId = await getAuthenticatedUserId();
    if (!userId) return Response.json({ workerAlive: false, lastTickAt: null, error: "Unauthorized" }, { status: 401 });
    let database: "healthy" | "unavailable" = "healthy";
    try { await prisma.$queryRaw`SELECT 1`; } catch { database = "unavailable"; }
    const heartbeat = database === "healthy" && prisma.schedulerHeartbeat ? await prisma.schedulerHeartbeat.findUnique({ where: { id: "scheduler" } }) : null;
    const worker = heartbeat ?? getObservedWorkerHealth();
    const lastTick = worker ? "lastTickAt" in worker ? worker.lastTickAt.getTime() : worker.lastHeartbeatAt : null;
    const ageSeconds = lastTick === null ? null : Math.max(0, Math.floor((Date.now() - lastTick) / 1000));
    const active = Boolean(worker && worker.state === "running" && ageSeconds !== null && ageSeconds < 90);
    return Response.json({ workerAlive: active, lastTickAt: lastTick === null ? null : new Date(lastTick).toISOString(), scheduler: { active, ageSeconds }, database }, { status: database === "healthy" ? 200 : 503, headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("[schedules/health] failed", error);
    return Response.json({ workerAlive: false, lastTickAt: null, error: error instanceof Error ? error.message.slice(0, 160) : "Health check failed" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
