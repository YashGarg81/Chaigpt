import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { isImageMime } from "@/features/attachments/utils/validation";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { storage } from "@/lib/storage";

type RouteContext = { params: Promise<{ id: string }> };

/** Bounded preview text so a large document can't be dumped into the client. */
const MAX_PREVIEW_CHARS = 20_000;

/** Sanitize a filename for use inside a quoted Content-Disposition value. */
function safeFilename(name: string): string {
  return name.replace(/[\r\n"\\;]/g, "_").replace(/[\x00-\x1f\x7f]/g, "_").slice(0, 200) || "file";
}

/**
 * W4: shared rate-limit gate for attachment reads and deletes so a single
 * account cannot hammer object storage.
 */
async function enforceLimit(
  key: string,
  limit: number,
  windowMs: number
): Promise<Response | null> {
  const rate = await checkRateLimit(key, limit, windowMs);
  if (rate.unavailable) {
    return Response.json(
      { error: "Rate limit service unavailable" },
      { status: 503, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many requests. Please slow down." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }
  return null;
}

export async function GET(req: Request, context: RouteContext) {
  await auth.protect();
  const user = await requireUser();
  const { id } = await context.params;

  const limited = await enforceLimit(`attachments:read:${user.id}`, 120, 60_000);
  if (limited) return limited;

  const attachment = await prisma.attachment.findFirst({
    where: { id, ownerId: user.id, deletedAt: null },
  });

  if (!attachment) {
    return new Response("Attachment not found", { status: 404 });
  }

  // W4: JSON preview metadata (including bounded extracted text) for the
  // in-app preview pane. Text is returned as data, never as HTML.
  if (new URL(req.url).searchParams.get("preview") === "1") {
    return Response.json(
      {
        id: attachment.id,
        originalName: attachment.originalName,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        fileExtension: attachment.fileExtension,
        processingStatus: attachment.processingStatus,
        isImage: isImageMime(attachment.mimeType),
        text: attachment.extractedText
          ? attachment.extractedText.slice(0, MAX_PREVIEW_CHARS)
          : null,
        textTruncated: (attachment.extractedText?.length ?? 0) > MAX_PREVIEW_CHARS,
        extractionError:
          attachment.metadata &&
          typeof attachment.metadata === "object" &&
          "extractionError" in attachment.metadata
            ? String((attachment.metadata as Record<string, unknown>).extractionError)
            : null,
        downloadUrl: `/api/attachments/${attachment.id}`,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  }

  try {
    const data = await storage.getObject(attachment.storageKey);
    const disposition = isImageMime(attachment.mimeType)
      ? "inline"
      : "attachment";

    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": attachment.mimeType,
        "Content-Length": String(data.length),
        // M7: sanitize filename (strip quotes/backslash/CRLF/semicolon) + RFC5987
        "Content-Disposition": `${disposition}; filename="${safeFilename(attachment.originalName)}"; filename*=UTF-8''${encodeURIComponent(attachment.originalName)}`,
        "X-Content-Type-Options": "nosniff",
        // 5.7: account-isolated private files must not be cached/reused.
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return new Response("File unavailable", { status: 404 });
  }
}

export async function DELETE(_req: Request, context: RouteContext) {
  await auth.protect();
  const user = await requireUser();
  const { id } = await context.params;

  const limited = await enforceLimit(`attachments:delete:${user.id}`, 60, 60_000);
  if (limited) return limited;

  const attachment = await prisma.attachment.findFirst({
    where: { id, ownerId: user.id, deletedAt: null },
  });

  if (!attachment) {
    return Response.json({ error: "Attachment not found" }, { status: 404 });
  }

  // M8: mark the row deleted first; storage removal is best-effort so a
  // transient object-store failure can't leave a live row pointing at a
  // deleted object. Stale objects are swept by the cleanup job.
  await prisma.attachment.update({
    where: { id: attachment.id },
    data: { deletedAt: new Date(), processingStatus: "DELETED" },
  });

  await storage.deleteObject(attachment.storageKey).catch(() => {});

  return Response.json({ id: attachment.id, deleted: true });
}
