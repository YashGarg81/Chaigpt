import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { createDurableTask } from "@/features/agents/autonomous/persistence";
import { generateAgentPlan } from "@/features/agents/autonomous/llm-planner";
import { REGISTERED_TOOL_NAMES } from "@/features/tools/utils/tool-registry";

const limitsSchema = z.object({
  maxSteps: z.number().int().min(1).max(50).default(50),
  maxDurationMs: z.number().int().min(1_000).max(900_000).default(900_000),
  maxReplans: z.number().int().min(0).max(3).default(3),
  perStepTimeoutMs: z.number().int().min(100).max(600_000).default(30_000),
  perToolTimeoutMs: z.number().int().min(100).max(600_000).default(30_000),
  maxRetries: z.number().int().min(0).max(3).default(1),
}).strict();

const stepSchema = z.object({
  id: z.string().trim().min(1).max(100),
  order: z.number().int().min(0).max(49),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(2_000),
  dependsOn: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
  expectedOutput: z.string().trim().min(1).max(2_000),
  requiredTools: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  approvalClass: z.enum(["read-only", "sensitive"]).default("read-only"),
  approvalRequired: z.boolean().default(false),
  successCriteria: z.array(z.string().trim().min(1).max(500)).min(1).max(20),
  maxAttempts: z.number().int().min(1).max(3).default(1),
}).strict();

const createSchema = z.object({
  agent: z.string().trim().min(1).max(100),
  goal: z.string().trim().min(1).max(2_000),
  constraints: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
  /** Omit to have the server create and validate a plan from the goal. */
  steps: z.array(stepSchema).min(1).max(50).optional(),
  limits: limitsSchema.optional(),
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
  conversationId: z.string().trim().min(1).max(200).optional(),
}).strict();

function cursorFrom(row: { createdAt: Date; id: string }) {
  return Buffer.from(JSON.stringify({ createdAt: row.createdAt.toISOString(), id: row.id }), "utf8").toString("base64url");
}

function parseCursor(raw: string | null) {
  if (!raw) return null;
  try {
    const value = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as unknown;
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    if (typeof record.createdAt !== "string" || typeof record.id !== "string") return null;
    const date = new Date(record.createdAt);
    if (!Number.isFinite(date.getTime())) return null;
    return { createdAt: date, id: record.id.slice(0, 200) };
  } catch {
    return null;
  }
}

function publicTask(task: {
  id: string;
  agent: string;
  objective: string;
  status: string;
  conversationId: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: task.id,
    agent: task.agent,
    objective: task.objective,
    status: task.status,
    conversationId: task.conversationId,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

export async function GET(req: Request) {
  await auth.protect();
  const user = await requireUser();
  const limited = await enforceApiRateLimit(user.id, "agents:list", 60);
  if (limited) return limited;

  const url = new URL(req.url);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? "25")));
  if (!Number.isFinite(limit)) return NextResponse.json({ error: "Invalid pagination limit" }, { status: 400 });
  const cursorRaw = url.searchParams.get("cursor");
  const cursor = parseCursor(cursorRaw);
  if (cursorRaw && !cursor) return NextResponse.json({ error: "Invalid cursor" }, { status: 400 });

  const rows = await prisma.agentTask.findMany({
    where: {
      userId: user.id,
      ...(cursor ? { OR: [
        { createdAt: { lt: cursor.createdAt } },
        { createdAt: cursor.createdAt, id: { lt: cursor.id } },
      ] } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
  });
  const page = rows.slice(0, limit);
  return NextResponse.json({
    tasks: page.map(publicTask),
    nextCursor: rows.length > limit ? cursorFrom(page[page.length - 1]) : null,
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  await auth.protect();
  const user = await requireUser();
  const limited = await enforceApiRateLimit(user.id, "agents:create", 20);
  if (limited) return limited;

  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid task payload" }, { status: 400 });
  try {
    const generatedAt = Date.now();
    const generated = !parsed.data.steps;
    const plan = parsed.data.steps
      ? {
          version: 1 as const,
          goal: parsed.data.goal,
          constraints: parsed.data.constraints,
          steps: parsed.data.steps,
          limits: parsed.data.limits ?? {
            maxSteps: 50,
            maxDurationMs: 900_000,
            maxReplans: 3,
            perStepTimeoutMs: 30_000,
            perToolTimeoutMs: 30_000,
            maxRetries: 1,
          },
        }
      : await generateAgentPlan(parsed.data.goal, REGISTERED_TOOL_NAMES);
    const task = await createDurableTask({
      userId: user.id,
      agent: parsed.data.agent,
      plan,
      idempotencyKey: parsed.data.idempotencyKey,
      conversationId: parsed.data.conversationId,
      ...(generated ? { planAudit: { provider: "openrouter-compatible", latencyMs: Date.now() - generatedAt } } : {}),
    });
    if (generated) {
      await prisma.agentLLMCall.create({
        data: { taskId: task.id, role: "planner", provider: "openrouter-compatible", status: "completed", latencyMs: Date.now() - generatedAt },
      });
    }
    const row = await prisma.agentTask.findUniqueOrThrow({
      where: { id: task.id },
      select: { id: true, agent: true, objective: true, status: true, conversationId: true, createdAt: true, updatedAt: true },
    });
    return NextResponse.json({ task: publicTask(row) }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof Error) {
      if (error.name === "AgentPersistenceError") return NextResponse.json({ error: error.message }, { status: error.message.includes("key") ? 409 : 400 });
      if (error.message === "Conversation unavailable") return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }
    return NextResponse.json({ error: "Could not create task" }, { status: 500 });
  }
}
