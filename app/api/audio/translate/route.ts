import crypto from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { translateTranscript } from "@/features/audio/services/audio-ai";
import {
  releaseQuotaReservation,
  reserveQuotaForRequest,
  settleQuotaReservation,
} from "@/features/usage/services/usage-service";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";

export async function POST(req: Request) {
  await auth.protect();
  const user = await requireUser();

  const rate = await checkRateLimit(`audio:translate:${user.id}`, 15, 60_000);
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many translation requests." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  let body: { recordingId?: string; transcriptId?: string; targetLanguage?: string };
  try {
    body = (await req.json()) as {
      recordingId?: string;
      transcriptId?: string;
      targetLanguage?: string;
    };
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body.recordingId || !body.targetLanguage?.trim()) {
    return Response.json({ error: "recordingId and targetLanguage are required" }, { status: 400 });
  }

  const recording = await prisma.audioRecording.findFirst({
    where: { id: body.recordingId, userId: user.id },
    include: {
      transcripts: {
        where: body.transcriptId ? { id: body.transcriptId } : { isOriginal: true },
        take: 1,
      },
    },
  });

  const transcript = recording?.transcripts[0];
  if (!recording || !transcript) {
    return Response.json({ error: "Recording or transcript not found" }, { status: 404 });
  }

  const requestId = `audio_tr_${crypto.randomUUID()}`;
  const quota = await reserveQuotaForRequest({
    userId: user.id,
    conversationId: recording.id,
    requestId,
    estimatedTokens: Math.ceil(transcript.transcriptText.length / 4) + 200,
  });
  if (!quota.allowed) {
    return Response.json({ error: "Monthly token quota exceeded." }, { status: 429 });
  }

  try {
    const { translatedText, usage } = await translateTranscript({
      transcriptText: transcript.transcriptText,
      targetLanguage: body.targetLanguage.trim(),
      modelId: user.defaultModel,
    });

    await settleQuotaReservation({
      userId: user.id,
      conversationId: recording.id,
      requestId,
      modelId: user.defaultModel || "openrouter/free",
      inputTokens: usage?.inputTokens ?? 0,
      outputTokens: usage?.outputTokens ?? 0,
      isEstimated: !usage?.inputTokens,
    });

    const translation = await prisma.audioTranslation.create({
      data: {
        recordingId: recording.id,
        sourceTranscriptId: transcript.id,
        targetLanguage: body.targetLanguage.trim(),
        translatedText,
      },
    });

    return Response.json(translation, { status: 201 });
  } catch {
    await releaseQuotaReservation({ userId: user.id, requestId });
    return Response.json({ error: "Translation failed" }, { status: 502 });
  }
}
