import { prisma } from "../lib/db";

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const clerkId = `__baseline_test_${suffix}`;
const email = `baseline-test-${suffix}@invalid.example`;

async function verifyDatabaseBaseline() {
  const user = await prisma.user.create({
    data: {
      clerkId,
      email,
      firstName: "Baseline",
      lastName: "Verification",
    },
  });

  try {
    const conversation = await prisma.conversation.create({
      data: {
        userId: user.id,
        title: "Baseline test conversation",
      },
    });

    const message = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        role: "USER",
        status: "COMPLETE",
        content: "Baseline test message",
      },
    });

    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { title: "Baseline test conversation updated" },
    });

    const reloaded = await prisma.conversation.findFirst({
      where: { id: conversation.id, userId: user.id },
      include: { messages: true },
    });

    if (
      !reloaded ||
      reloaded.title !== "Baseline test conversation updated" ||
      reloaded.messages.length !== 1 ||
      reloaded.messages[0]?.id !== message.id
    ) {
      throw new Error("Database CRUD or ownership verification failed");
    }

    await prisma.user.delete({ where: { id: user.id } });

    const [deletedUser, deletedConversation, deletedMessage] =
      await Promise.all([
        prisma.user.findUnique({ where: { id: user.id } }),
        prisma.conversation.findUnique({ where: { id: conversation.id } }),
        prisma.message.findUnique({ where: { id: message.id } }),
      ]);

    if (deletedUser || deletedConversation || deletedMessage) {
      throw new Error("Cascade cleanup verification failed");
    }

    console.log(
      JSON.stringify({
        create: "pass",
        read: "pass",
        update: "pass",
        ownership: "pass",
        cascadeDelete: "pass",
        cleanup: "pass",
        testUserId: user.id,
      })
    );
  } catch (error) {
    await prisma.user.deleteMany({
      where: { clerkId },
    });
    throw error;
  } finally {
    await prisma.$disconnect();
  }
}

await verifyDatabaseBaseline();
