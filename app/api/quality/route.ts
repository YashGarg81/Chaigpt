import { getAuthenticatedUserId } from "@/lib/api-auth";
import { NextResponse } from "next/server";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { z } from "zod";
import {
  listQualityEvaluationsDb,
  recordQualityEvaluationDb,
} from "@/features/intelligence/evaluation/quality-evaluator";

const RecordQualitySchema = z.object({
  conversationId: z.string().optional().nullable(),
  toolCallsTotal: z.number().int().min(0).max(100),
  toolCallsSucceeded: z.number().int().min(0).max(100),
  citationCount: z.number().int().min(0).max(100),
  latencyMs: z.number().min(0).max(600000),
  unverifiedClaimDetected: z.boolean(),
});

export async function GET() {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "quality");
  if (rateLimited) return rateLimited;

  const evaluations = await listQualityEvaluationsDb(userId, 20);
  return NextResponse.json({ evaluations });
}

export async function POST(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "quality");
  if (rateLimited) return rateLimited;

  const parsed = RecordQualitySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid quality evaluation payload" }, { status: 400 });
  }

  const result = await recordQualityEvaluationDb(userId, parsed.data);
  return NextResponse.json({ evaluation: result }, { status: 201 });
}
