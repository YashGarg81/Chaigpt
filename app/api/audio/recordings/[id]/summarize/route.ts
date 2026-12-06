import crypto from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { summarizeTranscript } from "@/features/audio/services/audio-ai";
import {
  releaseQuotaReservation,
  reserveQuotaForRequest,
  settleQuotaReservation,
} from "@/features/usage/services/usage-service";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { readBoundedJson, RequestBodyTooLargeError } from "@/lib/request-body";

type RouteContext = { params: Promise<{ id: string }> };

const VALID_TYPES = new Set([
  "short_summary",
  "detailed_summary",
  "key_points",
  "action_items",
  "meeting_notes",
]);

export async function POST(req: Request, context: RouteContext) {
  await auth.protect();
  const user = await requireUser();
  const { id } = await context.params;

  const rate = await checkRateLimit(`audio:summarize:${user.id}`, 15, 60_000);
  if (rate.unavailable) {
    return Response.json(
      { error: "Summarization service temporarily unavailable." },
      { status: 503, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many summarization requests." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
    );
  }

  let body: { analysisType?: string };
  try {
    body = (await readBoundedJson(req, 16 * 1024)) as { analysisType?: string };
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return Response.json({ error: "Request body too large" }, { status: 413 });
    }
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const analysisType = body.analysisType || "short_summary";
  if (!VALID_TYPES.has(analysisType)) {
    return Response.json({ error: "Invalid analysisType" }, { status: 400 });
  }

  const recording = await prisma.audioRecording.findFirst({
    where: { id, userId: user.id },
    include: { transcripts: { where: { isOriginal: true }, orderBy: { createdAt: "desc" }, take: 1 } },
  });
  const transcript = recording?.transcripts[0];
  if (!recording || !transcript) {
    return Response.json({ error: "Recording or transcript not found" }, { status: 404 });
  }

  const requestId = `audio_sum_${crypto.randomUUID()}`;
  const quota = await reserveQuotaForRequest({
    userId: user.id,
    conversationId: recording.id,
    requestId,
    estimatedTokens: Math.ceil(transcript.transcriptText.length / 4) + 300,
  });
  if (!quota.allowed) {
    return Response.json({ error: "Monthly token quota exceeded." }, { status: 429 });
  }

  try {
    const { content, usage } = await summarizeTranscript({
      transcriptText: transcript.transcriptText,
      analysisType: analysisType as
        | "short_summary"
        | "detailed_summary"
        | "key_points"
        | "action_items"
        | "meeting_notes",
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

    const analysis = await prisma.audioAnalysis.create({
      data: { recordingId: recording.id, analysisType, content },
    });

    return Response.json(analysis, { status: 201 });
  } catch {
    await releaseQuotaReservation({ userId: user.id, requestId });
    return Response.json({ error: "Summarization failed" }, { status: 502 });
  }
}
