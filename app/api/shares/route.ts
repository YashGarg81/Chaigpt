import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { decryptIntegrationToken } from "@/lib/crypto/integration-tokens";

export async function GET() {
  await auth.protect();
  const user = await requireUser();
  const shares = await prisma.conversationShare.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    select: { id: true, title: true, conversationId: true, createdAt: true, expiresAt: true, revokedAt: true, encryptedToken: true, tokenIv: true, tokenAuthTag: true, tokenKeyVersion: true },
  });
  return Response.json({ shares: shares.map(({ encryptedToken, tokenIv, tokenAuthTag, tokenKeyVersion, ...share }) => ({ ...share, shareUrl: encryptedToken && tokenIv && tokenAuthTag ? `/share/${encodeURIComponent(decryptIntegrationToken({ encrypted: encryptedToken, iv: tokenIv, authTag: tokenAuthTag, keyVersion: tokenKeyVersion ?? 1 }))}` : null })) }, { headers: { "Cache-Control": "private, no-store" } });
}
