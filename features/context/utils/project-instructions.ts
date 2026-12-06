import { prisma } from "@/lib/db";

/**
 * Resolves user-scoped project instructions for a conversation's folderId.
 * Returns an empty string for ungrouped conversations or missing instructions.
 */
export async function resolveProjectGuidance(
  userId: string,
  folderId: string | null | undefined
): Promise<string> {
  if (!folderId) return "";
  const row = await prisma.userMemory.findFirst({
    where: {
      userId,
      category: "instructions",
      sourceConversationId: folderId,
    },
  });
  return row?.content ? `\n\nProject instructions:\n${row.content}` : "";
}
