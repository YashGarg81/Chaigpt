import { reconcileStaleQuotaReservations } from "@/features/usage/services/usage-service";

/**
 * M1: quota reconciliation sweep. Invoke on a schedule (e.g. Vercel cron) to
 * resolve stale `RESERVED` / `PENDING_RECONCILIATION` reservations so they
 * can't permanently reduce user quota.
 *
 * Protected by `CRON_SECRET` (Bearer). Public at the middleware level but
 * self-guarding; production must set `CRON_SECRET`.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (secret) {
    const authz = req.headers.get("authorization");
    if (authz !== `Bearer ${secret}`) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
  } else if (process.env.NODE_ENV === "production") {
    return Response.json({ error: "CRON_SECRET not configured" }, { status: 503 });
  }

  try {
    const result = await reconcileStaleQuotaReservations();
    return Response.json({ ok: true, ...result });
  } catch (error) {
    console.error("Quota reconciliation failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return Response.json({ error: "Reconciliation failed" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  return GET(req);
}
