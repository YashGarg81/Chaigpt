import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_req: Request, context: RouteContext) {
  await auth.protect();
  const user = await requireUser();
  const { id } = await context.params;

  const job = await prisma.audioProcessingJob.findFirst({
    where: { id, recording: { userId: user.id } },
    select: {
      id: true,
      recordingId: true,
      status: true,
      progress: true,
      errorCode: true,
      retryCount: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!job) {
    return Response.json({ error: "Job not found" }, { status: 404 });
  }

  return Response.json(job);
}
