import crypto from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { extractDocumentText } from "@/features/attachments/utils/extract";
import {
  getConversationLimitViolation,
  isImageMime,
  MAX_CONVERSATION_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_CONVERSATION,
  validateUploadedFile,
} from "@/features/attachments/utils/validation";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { createStorageKey, storage } from "@/lib/storage";
import { MAX_FILE_SIZE_BYTES } from "@/features/attachments/utils/validation";

export async function POST(req: Request) {
  await auth.protect();
  const user = await requireUser();

  // 5.1: reject oversized requests before buffering the body.
  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_FILE_SIZE_BYTES + 1_048_576) {
    return Response.json({ error: "File exceeds 20 MB limit" }, { status: 413 });
  }

  const rate = await checkRateLimit(`upload:${user.id}`, 30, 60_000);
  if (rate.unavailable) {
    return Response.json(
      { error: "Rate limit service unavailable" },
      { status: 503 }
    );
  }
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many uploads. Please slow down." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return Response.json({ error: "Invalid multipart form data" }, { status: 400 });
  }

  const conversationId = formData.get("conversationId");
  const file = formData.get("file");

  if (typeof conversationId !== "string" || !conversationId.trim()) {
    return Response.json({ error: "Missing conversationId" }, { status: 400 });
  }
  if (!(file instanceof File)) {
    return Response.json({ error: "Missing file" }, { status: 400 });
  }
  // 5.1: reject oversized file before buffering it into memory.
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return Response.json({ error: "File exceeds 20 MB limit" }, { status: 413 });
  }

  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId: user.id, deletedAt: null },
    select: { id: true },
  });
  if (!conversation) {
    return Response.json({ error: "Conversation not found" }, { status: 404 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());

  let validated: { safeName: string; ext: string; mimeType: string };
  try {
    validated = validateUploadedFile(file.name, buffer);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Invalid file" },
      { status: 400 }
    );
  }

  const storageKey = createStorageKey(user.id, conversation.id, validated.ext);
  const checksum = crypto.createHash("sha256").update(buffer).digest("hex");

  // W4: retry idempotency. A retried upload of the same bytes lands on the
  // existing row instead of creating a duplicate attachment (no migration: the
  // checksum column already exists).
  const existing = await prisma.attachment.findFirst({
    where: {
      ownerId: user.id,
      conversationId: conversation.id,
      checksum,
      mimeType: validated.mimeType,
      deletedAt: null,
      // A previously failed extraction is retried rather than deduplicated.
      processingStatus: { notIn: ["FAILED", "DELETED"] },
    },
    select: {
      id: true,
      originalName: true,
      mimeType: true,
      sizeBytes: true,
      fileExtension: true,
      processingStatus: true,
    },
  });
  if (existing) {
    return Response.json({ ...existing, deduplicated: true }, { status: 200 });
  }

  // W4: aggregate conversation ceiling (count + total bytes).
  const aggregate = await prisma.attachment.aggregate({
    where: { ownerId: user.id, conversationId: conversation.id, deletedAt: null },
    _count: { _all: true },
    _sum: { sizeBytes: true },
  });
  const limitViolation = getConversationLimitViolation(
    aggregate._count._all,
    aggregate._sum.sizeBytes ?? 0,
    buffer.length
  );
  if (limitViolation) {
    return Response.json(
      {
        error: limitViolation,
        limits: {
          maxAttachments: MAX_ATTACHMENTS_PER_CONVERSATION,
          maxBytes: MAX_CONVERSATION_ATTACHMENT_BYTES,
        },
      },
      { status: 413 }
    );
  }

  try {
    await storage.putObject(storageKey, buffer);
  } catch {
    return Response.json(
      { error: "Failed to store file" },
      { status: 500 }
    );
  }

  let extractedText: string | null = null;
  let processingStatus: "READY" | "FAILED" = "READY";
  let extractionError: string | undefined;

  if (!isImageMime(validated.mimeType)) {
    try {
      extractedText = await extractDocumentText(buffer, validated.mimeType);
    } catch {
      processingStatus = "FAILED";
      // M6: don't leak parser internals; store + return a generic message.
      extractionError = "Document extraction failed";
    }
  }

  const selectFields = {
    id: true,
    originalName: true,
    mimeType: true,
    sizeBytes: true,
    fileExtension: true,
    processingStatus: true,
  } as const;

  let attachment;
  try {
    const runTx = async (tx: typeof prisma) => {
      if (typeof tx.$queryRaw === "function") {
        await tx.$queryRaw`SELECT id FROM "Conversation" WHERE id = ${conversation.id} AND "userId" = ${user.id} AND "deletedAt" IS NULL FOR UPDATE`;
      }

      const existingInTx = await tx.attachment.findFirst({
        where: {
          ownerId: user.id,
          conversationId: conversation.id,
          checksum,
          deletedAt: null,
          processingStatus: { not: "FAILED" },
        },
        select: selectFields,
      });
      if (existingInTx) {
        return { kind: "dedup" as const, record: existingInTx };
      }

      const txAggregate = await tx.attachment.aggregate({
        where: { ownerId: user.id, conversationId: conversation.id, deletedAt: null },
        _count: { _all: true },
        _sum: { sizeBytes: true },
      });
      const txLimitViolation = getConversationLimitViolation(
        txAggregate._count._all,
        txAggregate._sum.sizeBytes ?? 0,
        buffer.length
      );
      if (txLimitViolation) {
        return { kind: "limit" as const, violation: txLimitViolation };
      }

      const created = await tx.attachment.create({
        data: {
          ownerId: user.id,
          conversationId: conversation.id,
          originalName: validated.safeName,
          storageKey,
          mimeType: validated.mimeType,
          sizeBytes: buffer.length,
          fileExtension: validated.ext,
          checksum,
          processingStatus,
          extractedText,
          ...(extractionError ? { metadata: { extractionError } } : {}),
        },
        select: selectFields,
      });
      return { kind: "created" as const, record: created };
    };

    const txResult =
      typeof prisma.$transaction === "function"
        ? await prisma.$transaction((tx) => runTx(tx as unknown as typeof prisma), {
            timeout: 10_000,
          })
        : await runTx(prisma);

    if (txResult.kind === "dedup") {
      await storage.deleteObject(storageKey).catch(() => {});
      return Response.json({ ...txResult.record, deduplicated: true }, { status: 200 });
    }
    if (txResult.kind === "limit") {
      await storage.deleteObject(storageKey).catch(() => {});
      return Response.json(
        {
          error: txResult.violation,
          limits: {
            maxAttachments: MAX_ATTACHMENTS_PER_CONVERSATION,
            maxBytes: MAX_CONVERSATION_ATTACHMENT_BYTES,
          },
        },
        { status: 413 }
      );
    }
    attachment = txResult.record;
  } catch (err) {
    // M6: best-effort object cleanup; never throw from cleanup
    await storage.deleteObject(storageKey).catch(() => {});

    const prismaErr = err as { code?: string };
    if (prismaErr?.code === "P2002") {
      const winner = await prisma.attachment.findFirst({
        where: {
          ownerId: user.id,
          conversationId: conversation.id,
          checksum,
          deletedAt: null,
        },
        select: selectFields,
      });
      if (winner) {
        return Response.json({ ...winner, deduplicated: true }, { status: 200 });
      }
    }

    return Response.json(
      { error: "Failed to create attachment record" },
      { status: 500 }
    );
  }

  // W4: clear stale failed attempts of the same bytes so retries don't pile up.
  void prisma.attachment
    .deleteMany({
      where: {
        ownerId: user.id,
        conversationId: conversation.id,
        checksum,
        deletedAt: null,
        processingStatus: "FAILED",
        id: { not: attachment.id },
      },
    })
    .catch(() => {});

  if (processingStatus === "FAILED") {
    return Response.json(
      { ...attachment, error: extractionError },
      { status: 422 }
    );
  }

  return Response.json(attachment, { status: 201 });
}
