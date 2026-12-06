import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { prisma } from "@/lib/db";

export async function POST() {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "integrations");
  if (rateLimited) return rateLimited;

  const now = new Date();
  await prisma.$transaction([
    prisma.integrationCredential.updateMany({
      where: { userId, provider: "github", revokedAt: null },
      data: { revokedAt: now, encryptedAccessToken: "", encryptedRefreshToken: null },
    }),
    prisma.integrationConnection.updateMany({
      where: { userId, provider: "github", revokedAt: null },
      data: { revokedAt: now },
    }),
  ]);

  return NextResponse.json({ disconnected: true });
}
