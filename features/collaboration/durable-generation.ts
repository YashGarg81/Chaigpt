import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
type Tx = Prisma.TransactionClient;
type EventType = "MESSAGE_CREATED" | "GENERATION_STARTED" | "GENERATION_PROGRESS" | "GENERATION_COMPLETED" | "GENERATION_FAILED" | "GENERATION_CANCELLED";
export async function appendConversationEvent(tx: Tx, input: { conversationId: string; generationId?: string | null; type: EventType; payload?: Prisma.InputJsonValue }) {
  const conversation = await tx.conversation.update({ where: { id: input.conversationId }, data: { eventSequence: { increment: 1 } }, select: { eventSequence: true } });
  return tx.conversationEvent.create({ data: { conversationId: input.conversationId, generationId: input.generationId ?? null, type: input.type, sequence: conversation.eventSequence, payload: input.payload ?? undefined } });
}
export async function finishDurableGeneration(input: { id: string; conversationId: string; state: "COMPLETED" | "FAILED" | "CANCELLED"; errorCode?: string | null }) {
  await prisma.$transaction(async (tx) => {
    const updated = await tx.conversationGeneration.updateMany({ where: { id: input.id, conversationId: input.conversationId, state: { notIn: ["CANCELLED", "COMPLETED", "FAILED"] } }, data: { state: input.state, completedAt: input.state === "COMPLETED" ? new Date() : null, cancelledAt: input.state === "CANCELLED" ? new Date() : null, failedAt: input.state === "FAILED" ? new Date() : null, errorCode: input.errorCode?.slice(0, 100) ?? null } });
    if (!updated.count) return;
    await appendConversationEvent(tx, { conversationId: input.conversationId, generationId: input.id, type: input.state === "COMPLETED" ? "GENERATION_COMPLETED" : input.state === "CANCELLED" ? "GENERATION_CANCELLED" : "GENERATION_FAILED" });
  });
}
