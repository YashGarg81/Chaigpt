import crypto from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import {
  MAX_AUDIO_SIZE_BYTES,
  validateAudioUpload,
} from "@/features/audio/utils/validation";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { storage } from "@/lib/storage";

export async function POST(req: Request) {
  await auth.protect();
  const user = await requireUser();

  // Reject oversized multipart requests before formData buffers the body.
  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_AUDIO_SIZE_BYTES + 1_048_576) {
    return Response.json(
      { error: `Audio file exceeds ${MAX_AUDIO_SIZE_BYTES} bytes.` },
      { status: 413 }
    );
  }

  const rate = await checkRateLimit(`audio:upload:${user.id}`, 10, 60_000);
  if (rate.unavailable) {
    return Response.json(
      { error: "Upload service temporarily unavailable." },
      { status: 503, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many audio uploads. Please try again later." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return Response.json({ error: "Invalid multipart form data" }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return Response.json({ error: "Audio file is required" }, { status: 400 });
  }
  // 5.1: reject oversize before buffering the whole upload into memory.
  if (file.size > MAX_AUDIO_SIZE_BYTES) {
    return Response.json(
      { error: `Audio file exceeds ${MAX_AUDIO_SIZE_BYTES} bytes.` },
      { status: 413 }
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const validation = validateAudioUpload({
    filename: file.name,
    mimeType: file.type,
    bytes,
  });

  if (!validation.valid) {
    return Response.json({ error: validation.error }, { status: 400 });
  }

  const storageKey = `audio/${user.id}/${crypto.randomUUID()}-${validation.sanitizedFilename}`;
  try {
    await storage.putObject(storageKey, Buffer.from(bytes));
  } catch {
    return Response.json(
      { error: "Failed to store audio file" },
      { status: 500 }
    );
  }

  let recording;
  try {
    recording = await prisma.audioRecording.create({
      data: {
        userId: user.id,
        storageKey,
        originalFilename: validation.sanitizedFilename,
        mimeType: file.type,
        sizeBytes: bytes.length,
        processingStatus: "UPLOADED",
      },
      select: {
        id: true,
        originalFilename: true,
        mimeType: true,
        sizeBytes: true,
        processingStatus: true,
        createdAt: true,
      },
    });
  } catch {
    await storage.deleteObject(storageKey).catch(() => {});
    return Response.json(
      { error: "Failed to create audio recording" },
      { status: 500 }
    );
  }

  return Response.json(recording, { status: 201 });
}
