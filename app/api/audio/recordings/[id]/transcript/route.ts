import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, context: RouteContext) {
  await auth.protect();
  const user = await requireUser();
  const { id } = await context.params;

  let body: { transcriptId?: string; transcriptText?: string };
  try {
    body = (await req.json()) as { transcriptId?: string; transcriptText?: string };
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body.transcriptId || typeof body.transcriptText !== "string") {
    return Response.json({ error: "transcriptId and transcriptText are required" }, { status: 400 });
  }

  const recording = await prisma.audioRecording.findFirst({
    where: { id, userId: user.id },
    select: { id: true },
  });
  if (!recording) {
    return Response.json({ error: "Recording not found" }, { status: 404 });
  }

  const updated = await prisma.audioTranscript.updateMany({
    where: { id: body.transcriptId, recordingId: recording.id },
    data: { transcriptText: body.transcriptText, sourceType: "USER_EDITED" },
  });

  if (updated.count === 0) {
    return Response.json({ error: "Transcript not found" }, { status: 404 });
  }

  return Response.json({ updated: true });
}
