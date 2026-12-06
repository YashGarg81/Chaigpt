import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import {
  exportTranscriptJson,
  exportTranscriptSrt,
  exportTranscriptTxt,
  exportTranscriptVtt,
} from "@/features/audio/utils/exporters";
import { prisma } from "@/lib/db";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(req: Request, context: RouteContext) {
  await auth.protect();
  const user = await requireUser();
  const { id } = await context.params;
  const format = new URL(req.url).searchParams.get("format") || "txt";

  const recording = await prisma.audioRecording.findFirst({
    where: { id, userId: user.id },
    include: {
      transcripts: {
        where: { isOriginal: true },
        orderBy: { createdAt: "desc" },
        take: 1,
        include: { segments: { orderBy: { sequence: "asc" } } },
      },
    },
  });

  const transcript = recording?.transcripts[0];
  if (!recording || !transcript) {
    return Response.json({ error: "Recording or transcript not found" }, { status: 404 });
  }

  const segments =
    transcript.segments.length > 0
      ? transcript.segments
      : [{ speakerLabel: null, startTime: 0, endTime: 0, text: transcript.transcriptText }];

  const baseName = recording.originalFilename.replace(/\.[^.]+$/, "") || "transcript";

  if (format === "srt") {
    return new Response(exportTranscriptSrt(segments), {
      headers: {
        "Content-Type": "application/x-subrip; charset=utf-8",
        "Content-Disposition": `attachment; filename="${baseName}.srt"`,
      },
    });
  }
  if (format === "vtt") {
    return new Response(exportTranscriptVtt(segments), {
      headers: {
        "Content-Type": "text/vtt; charset=utf-8",
        "Content-Disposition": `attachment; filename="${baseName}.vtt"`,
      },
    });
  }
  if (format === "json") {
    return new Response(
      exportTranscriptJson({ recordingId: recording.id, language: transcript.language, segments }),
      {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${baseName}.json"`,
        },
      }
    );
  }

  return new Response(exportTranscriptTxt(segments), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="${baseName}.txt"`,
    },
  });
}
