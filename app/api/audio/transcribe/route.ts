import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import {
  getAudioTranscriptionProvider,
  ProviderNotConfiguredError,
} from "@/features/audio/services/transcription-provider";
import { validateAudioDuration } from "@/features/audio/utils/validation";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { storage } from "@/lib/storage";

async function processTranscriptionJob(params: {
  jobId: string;
  recordingId: string;
  storageKey: string;
  originalFilename: string;
  mimeType: string;
  language?: string;
}) {
  const provider = getAudioTranscriptionProvider();
  try {
    await prisma.audioProcessingJob.update({
      where: { id: params.jobId },
      data: { status: "PROCESSING", progress: 20 },
    });

    const buffer = await storage.getObject(params.storageKey);
    const result = await provider.transcribe({
      bytes: new Uint8Array(buffer),
      filename: params.originalFilename,
      mimeType: params.mimeType,
      language: params.language,
    });

    const durCheck = validateAudioDuration(result.durationSeconds);
    if (!durCheck.valid) {
      await prisma.audioProcessingJob.update({
        where: { id: params.jobId },
        data: { status: "FAILED", errorCode: "DURATION_EXCEEDED" },
      });
      return;
    }

    await prisma.audioTranscript.create({
      data: {
        recordingId: params.recordingId,
        language: result.language,
        transcriptText: result.text,
        sourceType: "PROVIDER",
        isOriginal: true,
        segments: {
          create: result.segments.map((s, idx) => ({
            speakerLabel: s.speakerLabel,
            startTime: s.startTime,
            endTime: s.endTime,
            text: s.text,
            sequence: idx,
          })),
        },
      },
    });

    await prisma.audioRecording.update({
      where: { id: params.recordingId },
      data: {
        detectedLanguage: result.language,
        durationSeconds: result.durationSeconds,
        processingStatus: "TRANSCRIBED",
      },
    });

    await prisma.audioProcessingJob.update({
      where: { id: params.jobId },
      data: { status: "COMPLETED", progress: 100 },
    });
  } catch (err) {
    console.error("[AUDIO_TRANSCRIBE_ERR]", err instanceof Error ? err.message : err);
    const code = err instanceof ProviderNotConfiguredError ? err.code : "TRANSCRIPTION_FAILED";
    await prisma.audioProcessingJob
      .update({
        where: { id: params.jobId },
        data: { status: "FAILED", errorCode: code, retryCount: { increment: 1 } },
      })
      .catch(() => {});
  }
}

export async function POST(req: Request) {
  await auth.protect();
  const user = await requireUser();

  const rate = await checkRateLimit(`audio:transcribe:${user.id}`, 10, 60_000);
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many transcription requests." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  let body: { recordingId?: string; language?: string };
  try {
    body = (await req.json()) as { recordingId?: string; language?: string };
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body.recordingId) {
    return Response.json({ error: "recordingId is required" }, { status: 400 });
  }

  const recording = await prisma.audioRecording.findFirst({
    where: { id: body.recordingId, userId: user.id },
  });
  if (!recording) {
    return Response.json({ error: "Recording not found" }, { status: 404 });
  }

  const provider = getAudioTranscriptionProvider();
  if (!provider.isConfigured()) {
    return Response.json(
      { error: "Audio transcription provider is not configured.", code: "PROVIDER_NOT_CONFIGURED" },
      { status: 503 }
    );
  }

  const job = await prisma.audioProcessingJob.create({
    data: { recordingId: recording.id, status: "QUEUED", progress: 0 },
  });

  void processTranscriptionJob({
    jobId: job.id,
    recordingId: recording.id,
    storageKey: recording.storageKey,
    originalFilename: recording.originalFilename,
    mimeType: recording.mimeType,
    language: body.language,
  });

  return Response.json({ jobId: job.id, status: "QUEUED" }, { status: 202 });
}
