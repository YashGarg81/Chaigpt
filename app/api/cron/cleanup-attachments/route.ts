import { prisma } from "@/lib/db";
import { storage } from "@/lib/storage";

const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;
const BATCH_SIZE = 200;

/**
 * 5.2: delete uploads that were never attached to a message (abandoned
 * composer uploads). Runs on a schedule; removes the storage object first and
 * then the DB row so a failure can be retried on the next run.
 *
 * Protected by `CRON_SECRET` (Bearer); production must set it.
 */
async function run(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (secret) {
    if (req.headers.get("authorization") !== `Bearer ${secret}`) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
  } else if (process.env.NODE_ENV === "production") {
    return Response.json({ error: "CRON_SECRET not configured" }, { status: 503 });
  }

  const cutoff = new Date(Date.now() - ORPHAN_AGE_MS);
  const orphans = await prisma.attachment.findMany({
    where: {
      OR: [
        // Uploaded but never attached to a sent message.
        { messageId: null, deletedAt: null, createdAt: { lt: cutoff } },
        // Soft-deleted rows whose object may still exist after a failed delete.
        { deletedAt: { lt: cutoff } },
      ],
    },
    select: { id: true, storageKey: true },
    take: BATCH_SIZE,
    orderBy: { createdAt: "asc" },
  });

  let removed = 0;
  const kept: string[] = [];
  for (const orphan of orphans) {
    try {
      await storage.deleteObject(orphan.storageKey);
    } catch {
      // Storage delete failed; keep the row so the next run retries.
      kept.push(orphan.id);
      continue;
    }
    removed += 1;
  }

  const deletable = orphans
    .map((orphan) => orphan.id)
    .filter((id) => !kept.includes(id));

  if (deletable.length > 0) {
    await prisma.attachment.deleteMany({ where: { id: { in: deletable } } });
  }

  return Response.json({ ok: true, scanned: orphans.length, removed });
}

export async function GET(req: Request) {
  try {
    return await run(req);
  } catch (error) {
    console.error("Orphan attachment cleanup failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return Response.json({ error: "Cleanup failed" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  return GET(req);
}
