import { getAuthenticatedUserId } from "@/lib/api-auth";
import { NextResponse } from "next/server";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  createAutomationRuleDb,
  listAutomationRulesDb,
  toggleAutomationRuleDb,
  setAutomationAuthorizationDb,
  updateAutomationRuleDb,
  isValidCronExpression,
} from "@/features/automation/scheduler/automation-manager";

const CreateAutomationSchema = z.object({
  name: z.string().min(1).max(120),
  schedule: z.string().min(1).max(60),
  timezone: z.string().min(1).max(64),
  objective: z.string().max(10_000).optional(),
  prompt: z.string().max(10_000).optional(),
  agent: z.string().min(1).max(120).optional(), model: z.string().max(120).optional(), outputMode: z.enum(["new_chat", "append_to_chat"]).optional(), targetConversationId: z.string().optional(),
});

const ToggleAutomationSchema = z.object({
  id: z.string().min(1),
  enabled: z.boolean(),
});

const AuthorizationAutomationSchema = z.object({
  id: z.string().min(1),
  authorizationState: z.enum(["AUTHORIZED", "REVOKED"]),
});

const UpdateAutomationSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  schedule: z.string().min(1).max(60),
  timezone: z.string().min(1).max(64),
  objective: z.string().max(10_000).optional(),
  prompt: z.string().max(10_000).optional(),
  agent: z.string().min(1).max(120).optional(), model: z.string().max(120).optional(), outputMode: z.enum(["new_chat", "append_to_chat"]).optional(), targetConversationId: z.string().optional(),
});

export async function GET() {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "automations");
  if (rateLimited) return rateLimited;

  const schedules = await listAutomationRulesDb(userId);
  return NextResponse.json({ schedules });
}

export async function POST(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "automations");
  if (rateLimited) return rateLimited;

  const parsed = CreateAutomationSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid automation payload" }, { status: 400 });
  }

  try {
    if (!isValidCronExpression(parsed.data.schedule)) {
      return NextResponse.json({ error: "Invalid cron syntax" }, { status: 400 });
    }
    const schedule = await createAutomationRuleDb({
      userId,
      name: parsed.data.name,
      schedule: parsed.data.schedule,
      timezone: parsed.data.timezone,
      objective: parsed.data.prompt ?? parsed.data.objective,
      agent: parsed.data.agent, model: parsed.data.model, outputMode: parsed.data.outputMode, targetConversationId: parsed.data.targetConversationId,
    });
    return NextResponse.json({ schedule }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create schedule" },
      { status: 400 }
    );
  }
}

export async function PATCH(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "automations");
  if (rateLimited) return rateLimited;

  const body = await req.json().catch(() => null);
  const toggle = ToggleAutomationSchema.safeParse(body);
  if (toggle.success) {
    const schedule = await toggleAutomationRuleDb(userId, toggle.data.id, toggle.data.enabled);
    if (!schedule) return NextResponse.json({ error: "Schedule not found" }, { status: 404 });
    return NextResponse.json({ schedule });
  }

  const authorization = AuthorizationAutomationSchema.safeParse(body);
  if (authorization.success) {
    const schedule = await setAutomationAuthorizationDb(userId, authorization.data.id, authorization.data.authorizationState);
    if (!schedule) return NextResponse.json({ error: "Schedule not found" }, { status: 404 });
    return NextResponse.json({ schedule });
  }

  const parsed = UpdateAutomationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid automation update payload" }, { status: 400 });
  }
  try {
    const schedule = await updateAutomationRuleDb({
      userId,
      id: parsed.data.id,
      name: parsed.data.name,
      schedule: parsed.data.schedule,
      timezone: parsed.data.timezone,
      objective: parsed.data.prompt ?? parsed.data.objective,
      agent: parsed.data.agent, model: parsed.data.model, outputMode: parsed.data.outputMode, targetConversationId: parsed.data.targetConversationId,
    });
    if (!schedule) return NextResponse.json({ error: "Schedule not found" }, { status: 404 });
    return NextResponse.json({ schedule });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update schedule" },
      { status: 400 }
    );
  }
}

export async function DELETE(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "automations");
  if (rateLimited) return rateLimited;

  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing schedule id" }, { status: 400 });

  const deleted = await prisma.automationSchedule.deleteMany({
    where: { id, userId },
  });
  if (deleted.count === 0) {
    return NextResponse.json({ error: "Schedule not found" }, { status: 404 });
  }
  return NextResponse.json({ deleted: true });
}
