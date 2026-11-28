import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";

export async function GET() {
  await auth.protect();
  const user = await requireUser();

  const recordings = await prisma.audioRecording.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      originalFilename: true,
      mimeType: true,
      sizeBytes: true,
      durationSeconds: true,
      detectedLanguage: true,
      processingStatus: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  return Response.json({ recordings });
}
