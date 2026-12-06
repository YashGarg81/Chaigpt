import crypto from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { askTranscriptQuestion } from "@/features/audio/services/audio-ai";
import {
  releaseQuotaReservation,
  reserveQuotaForRequest,
  settleQuotaReservation,
} from "@/features/usage/services/usage-service";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { readBoundedJson, RequestBodyTooLargeError } from "@/lib/request-body";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(req: Request, context: RouteContext) {
  await auth.protect();
  const user = await requireUser();
  const { id } = await context.params;

  const rate = await checkRateLimit(`audio:ask:${user.id}`, 20, 60_000);
  if (rate.unavailable) {
    return Response.json(
      { error: "Audio Q&A service temporarily unavailable." },
      { status: 503, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many Q&A requests." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  let body: { question?: string };
  try {
    body = (await readBoundedJson(req, 16 * 1024)) as { question?: string };
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return Response.json({ error: "Request body too large" }, { status: 413 });
    }
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body.question?.trim()) {
    return Response.json({ error: "question is required" }, { status: 400 });
  }
  // M5: bound question length + count it in quota estimate
  if (body.question.length > 4_000) {
    return Response.json({ error: "question too long" }, { status: 413 });
  }

  const recording = await prisma.audioRecording.findFirst({
    where: { id, userId: user.id },
    include: { transcripts: { where: { isOriginal: true }, orderBy: { createdAt: "desc" }, take: 1 } },
  });
  const transcript = recording?.transcripts[0];
  if (!recording || !transcript) {
    return Response.json({ error: "Recording or transcript not found" }, { status: 404 });
  }

  const requestId = `audio_ask_${crypto.randomUUID()}`;
  const quota = await reserveQuotaForRequest({
    userId: user.id,
    conversationId: recording.id,
    requestId,
    estimatedTokens: Math.ceil(transcript.transcriptText.length / 4) + 250,
  });
  if (!quota.allowed) {
    return Response.json({ error: "Monthly token quota exceeded." }, { status: 429 });
  }

  try {
    const { answer, usage } = await askTranscriptQuestion({
      transcriptText: transcript.transcriptText,
      question: body.question.trim(),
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
    }).catch(() => {});

    return Response.json({ answer });
  } catch {
    await releaseQuotaReservation({ userId: user.id, requestId });
    return Response.json({ error: "Audio Q&A failed" }, { status: 502 });
  }
}
