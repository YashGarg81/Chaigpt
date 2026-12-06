import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { decideExactActionApproval } from "@/features/agents/autonomous/approvals";

const decisionSchema = z.object({
  decision: z.enum(["approved", "rejected", "approved_with_edits"]),
  editedArgs: z.unknown().optional(),
  rejectionReason: z.string().trim().max(1_000).optional(),
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
}).strict();

export async function PATCH(req: Request, context: { params: Promise<{ id: string; approvalId: string }> }) {
  await auth.protect();
  const user = await requireUser();
  const limited = await enforceApiRateLimit(user.id, "agents:approval:decision", 30);
  if (limited) return limited;
  const { id, approvalId } = await context.params;
  const parsed = decisionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid approval decision" }, { status: 400 });

  const task = await prisma.agentTask.findFirst({
    where: { id, userId: user.id },
    select: { id: true },
  });
  if (!task) return NextResponse.json({ error: "Approval not found" }, { status: 404 });

  try {
    const approval = await decideExactActionApproval({
      taskId: id,
      approvalId,
      actorUserId: user.id,
      decision: parsed.data.decision,
      rejectionReason: parsed.data.rejectionReason,
      editedArgs: parsed.data.editedArgs,
      idempotencyKey: parsed.data.idempotencyKey,
    });
    return NextResponse.json({
      approval: {
        id: approval.id,
        status: approval.status,
        toolName: approval.toolName,
        actionType: approval.actionType,
        parameterVersion: approval.parameterVersion,
        expiresAt: approval.expiresAt,
        resolvedAt: approval.resolvedAt,
        rejectionReason: approval.rejectionReason,
      },
    });
  } catch (error) {
    if (error instanceof Error && (error.message === "FORBIDDEN" || error.message === "NOT_FOUND")) {
      return NextResponse.json({ error: "Approval not found" }, { status: 404 });
    }
    return NextResponse.json({ error: "Could not decide approval" }, { status: 409 });
  }
}
