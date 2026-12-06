import { generateObject } from "ai";
import { z } from "zod";
import { getChatModel } from "@/features/ai/utils/model";
import { DEFAULT_AGENT_LIMITS, validatePlan, type StructuredAgentPlan } from "./planner";

const generatedStep = z.object({
  id: z.string().min(1).max(100),
  order: z.number().int().min(0).max(499),
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(2_000),
  dependsOn: z.array(z.string().min(1).max(100)).max(50),
  expectedOutput: z.string().min(1).max(2_000),
  requiredTools: z.array(z.string().min(1).max(100)).max(20),
  approvalClass: z.enum(["read-only", "reversible", "sensitive"]),
  approvalRequired: z.boolean(),
  successCriteria: z.array(z.string().min(1).max(500)).min(1).max(20),
  maxAttempts: z.number().int().min(1).max(10),
  toolName: z.string().min(1).max(100).nullable().optional(),
  input: z.unknown().optional(),
  safety: z.enum(["idempotent", "reversible", "non_idempotent"]).optional(),
  timeoutMs: z.number().int().min(1).max(600_000).optional(),
});

const generatedPlan = z.object({
  version: z.literal(1),
  goal: z.string().min(1).max(10_000),
  constraints: z.array(z.string().max(2_000)).max(50),
  steps: z.array(generatedStep).min(1).max(50),
  limits: z.object({
    maxSteps: z.number().int().min(1).max(500).optional(),
    maxDurationMs: z.number().int().min(1).max(86_400_000).optional(),
    maxReplans: z.number().int().min(0).max(20).optional(),
    perStepTimeoutMs: z.number().int().min(1).max(3_600_000).optional(),
    perToolTimeoutMs: z.number().int().min(1).max(600_000).optional(),
    maxRetries: z.number().int().min(0).max(10).optional(),
  }).optional(),
});

/** Generates a plan through the existing model adapter, then applies the same
 * deterministic validation used by API and worker paths. */
export async function generateAgentPlan(goal: string, availableTools: readonly string[], signal?: AbortSignal): Promise<StructuredAgentPlan> {
  const result = await generateObject({
    model: getChatModel(),
    schema: generatedPlan,
    system: "You are a planning component. Return only a safe, bounded JSON plan. Never invent tools; use only the supplied registered tool names. Sensitive steps must require approval.",
    prompt: JSON.stringify({ goal, availableTools }),
    maxOutputTokens: 8_000,
    abortSignal: signal,
  });
  const candidate = {
    ...result.object,
    limits: { ...DEFAULT_AGENT_LIMITS, ...(result.object.limits ?? {}) },
  };
  const validation = validatePlan(candidate, availableTools);
  if (!validation.valid) throw new Error(`Invalid generated plan: ${validation.errors.join("; ")}`);
  return validation.plan;
}
