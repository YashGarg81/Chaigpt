import { prisma } from "@/lib/db";
import { runAgentWorkerOnce } from "@/features/agents/autonomous/worker";

/** Crash-recovery entrypoint. PostgreSQL lease expiry determines what is
 * resumable; this command does not bypass ownership or approval fencing. */
const taskId = process.argv[2]?.trim() || undefined;
try {
  const result = await runAgentWorkerOnce({ taskId, workerId: `agent-resume-${crypto.randomUUID()}` });
  console.log(JSON.stringify({ discovered: result.discovered, claimed: result.claimed }));
} finally {
  await prisma.$disconnect();
}
