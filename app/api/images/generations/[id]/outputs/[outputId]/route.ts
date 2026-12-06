import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { storage } from "@/lib/storage";

type RouteContext = {
  params: Promise<{ id: string; outputId: string }>;
};

export async function GET(_req: Request, context: RouteContext) {
  await auth.protect();
  const user = await requireUser();
  const { id, outputId } = await context.params;

  const output = await prisma.imageGenerationOutput.findFirst({
    where: {
      id: outputId,
      ownerId: user.id,
      deletedAt: null,
      status: "READY",
      generation: {
        id,
        userId: user.id,
        deletedAt: null,
      },
    },
  });
  if (!output) {
    return new Response("Generated image not found", { status: 404 });
  }

  try {
    const data = await storage.getObject(output.storageKey);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": output.mimeType,
        "Content-Length": String(data.length),
        "Content-Disposition": `inline; filename="chaigpt-generation-${output.position + 1}.${output.mimeType === "image/png" ? "png" : output.mimeType === "image/jpeg" ? "jpg" : "webp"}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return new Response("Generated image unavailable", { status: 404 });
  }
}
