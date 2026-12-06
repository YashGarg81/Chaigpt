import { NextResponse } from "next/server";
import { clerkClient } from "@clerk/nextjs/server";
import { z } from "zod";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { prisma } from "@/lib/db";
import { storage } from "@/lib/storage";

const DeleteAccountSchema = z.object({
  confirm: z.literal("DELETE_MY_ACCOUNT"),
});

export async function DELETE(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "account");
  if (rateLimited) return rateLimited;

  const parsed = DeleteAccountSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Confirmation required: { "confirm": "DELETE_MY_ACCOUNT" }' },
      { status: 400 }
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, clerkId: true },
  });
  if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });

  const attachments = await prisma.attachment.findMany({
    where: { ownerId: userId },
    select: { storageKey: true },
  });

  // 1. Delete external Clerk identity first so no data is destroyed if Clerk fails.
  try {
    const client = await clerkClient();
    await client.users.deleteUser(user.clerkId);
  } catch {
    return NextResponse.json(
      { error: "Failed to delete external identity; user data and account preserved." },
      { status: 502 }
    );
  }

  // 2. Delete DB user (cascades all child records).
  await prisma.user.delete({ where: { id: userId } });

  // 3. Best-effort storage cleanup after account removal.
  let storageCleanupFailures = 0;
  for (const att of attachments) {
    try {
      await storage.deleteObject(att.storageKey);
    } catch {
      storageCleanupFailures += 1;
    }
  }

  return NextResponse.json({
    deleted: true,
    storageCleanupIncomplete: storageCleanupFailures > 0,
  });
}
