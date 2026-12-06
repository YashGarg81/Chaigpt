import { createReasoningPlan } from "@/features/intelligence/reasoning/planner";
import { getRegisteredChatTools, REGISTERED_TOOL_SAFETY, type ToolExecutionContext } from "@/features/tools/utils/tool-registry";
import { validateRegisteredToolInput } from "./tool-adapter";
import { DEFAULT_AGENT_LIMITS, validatePlan, type StructuredAgentPlan } from "./planner";

/** Converts only explicit, schema-valid reasoning tool steps into durable steps. */
export async function buildScheduledPlan(input: { objective: string; userId: string; scheduleId: string; scheduleRevision: number }): Promise<StructuredAgentPlan> {
  const objective = input.objective.trim();
  if (!objective) throw new Error("SCHEDULE_OBJECTIVE_REQUIRED");
  const context: ToolExecutionContext = { userId: input.userId };
  const registered = getRegisteredChatTools(context) as Record<string, unknown>;
  const reasoning = createReasoningPlan({ userText: objective, depth: "standard" });
  if (reasoning.requiredClarification) throw new Error(`SCHEDULE_CLARIFICATION_REQUIRED: ${reasoning.requiredClarification}`);
  if (!reasoning.steps.length || reasoning.steps.some((step) => !step.tool)) throw new Error("SCHEDULE_PLAN_REQUIRES_EXPLICIT_REGISTERED_TOOLS");
  const steps = [];
  for (const [index, step] of reasoning.steps.entries()) {
    const toolName = step.tool!;
    if (!registered[toolName]) throw new Error(`SCHEDULE_TOOL_UNAVAILABLE: ${toolName}`);
    const safety = REGISTERED_TOOL_SAFETY[toolName as keyof typeof REGISTERED_TOOL_SAFETY];
    if (!safety?.scheduled) throw new Error(`SCHEDULE_TOOL_SAFETY_UNPROVEN: ${toolName}`);
    const args = step.toolInput ?? {};
    const inputError = await validateRegisteredToolInput({ toolName, args, context });
    if (inputError) throw new Error(`SCHEDULE_INVALID_TOOL_INPUT: ${toolName}: ${inputError}`);
    const sensitive = String(safety.class) === "sensitive";
    steps.push({
      id: step.id,
      order: index,
      title: step.title,
      description: step.description,
      dependsOn: step.dependsOn,
      expectedOutput: "Validated registered-tool result",
      requiredTools: [toolName],
      toolName,
      input: args,
      safety: safety.retry,
      approvalClass: sensitive ? "sensitive" : "read-only",
      approvalRequired: sensitive,
      successCriteria: ["Tool returns a validated result"],
      maxAttempts: 1,
      timeoutMs: DEFAULT_AGENT_LIMITS.perToolTimeoutMs,
    });
  }
  const candidate = { version: 1 as const, goal: objective, constraints: [`scheduleId:${input.scheduleId}`, `scheduleRevision:${input.scheduleRevision}`], steps, limits: DEFAULT_AGENT_LIMITS };
  const validated = validatePlan(candidate, Object.keys(registered));
  if (!validated.valid) throw new Error(`SCHEDULE_PLAN_INVALID: ${validated.errors.join("; ")}`);
  return validated.plan;
}
