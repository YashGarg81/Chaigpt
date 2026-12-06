/**
 * Phase 7.1 — Advanced AI Reasoning Engine
 * Public entry point.
 *
 * Extends the existing chat orchestration (app/api/chat/route.ts) and the
 * single tool registry (features/tools/utils/tool-registry.ts). Does NOT
 * create a competing chat engine or a second tool registry.
 */

import { createReasoningPlan } from "./planner";
import { executeReasoningPlan } from "./executor";
import type { ReasoningDepth, ReasoningPlan, ReasoningResult } from "./types";
import type { ToolExecutionContext } from "@/features/tools/utils/tool-registry";

/**
 * Runs the full reasoning pipeline: plan then execute.
 *
 * @param userText - The user's message.
 * @param depth - Reasoning depth (quick/standard/deep).
 * @param context - Authenticated execution context.
 * @returns ReasoningResult with plan, final answer, tool calls, and traces.
 */
export async function runReasoning(
  userText: string,
  depth: ReasoningDepth,
  context: ToolExecutionContext
): Promise<ReasoningResult> {
  const plan = createReasoningPlan({ userText, depth, conversationId: context.conversationId });
  const result = await executeReasoningPlan(plan, context);
  return result;
}

export type { ReasoningDepth, ReasoningPlan, ReasoningResult };
export { createReasoningPlan, executeReasoningPlan };
