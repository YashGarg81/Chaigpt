export type ExecutionMode = "sequential" | "parallel";

export interface OrchestrationStep {
  id: string;
  toolName: string;
  mode?: ExecutionMode;
  costUnits?: number;
  timeoutMs?: number;
  retries?: number;
  condition?: (completed: Record<string, StepResult>) => boolean;
  run: (signal: AbortSignal) => Promise<unknown>;
}

export interface StepResult {
  stepId: string;
  toolName: string;
  status: "success" | "skipped" | "failed" | "budget_exceeded";
  data?: unknown;
  error?: string;
}

export interface OrchestrationBudget {
  maxToolCalls: number;
  maxCostUnits: number;
}

export interface OrchestrationReport {
  results: Record<string, StepResult>;
  toolCallsUsed: number;
  costUnitsUsed: number;
  conflicts: string[];
}

/**
 * 8.1–8.8: Orchestration Engine supporting task planning, sequential/parallel
 * execution, conditional steps, timeouts, retries, cancellation, and budgets.
 */
export async function executeOrchestrationPlan(
  steps: OrchestrationStep[],
  budget: OrchestrationBudget = { maxToolCalls: 8, maxCostUnits: 20 },
  parentSignal?: AbortSignal
): Promise<OrchestrationReport> {
  const results: Record<string, StepResult> = {};
  let toolCallsUsed = 0;
  let costUnitsUsed = 0;

  async function executeSingle(step: OrchestrationStep): Promise<StepResult> {
    if (parentSignal?.aborted) {
      return { stepId: step.id, toolName: step.toolName, status: "failed", error: "Cancelled" };
    }
    if (step.condition && !step.condition(results)) {
      return { stepId: step.id, toolName: step.toolName, status: "skipped" };
    }

    const stepCost = step.costUnits ?? 1;
    if (toolCallsUsed + 1 > budget.maxToolCalls || costUnitsUsed + stepCost > budget.maxCostUnits) {
      return {
        stepId: step.id,
        toolName: step.toolName,
        status: "budget_exceeded",
        error: "Tool-call or cost budget exceeded",
      };
    }

    toolCallsUsed += 1;
    costUnitsUsed += stepCost;

    const maxAttempts = Math.max(1, (step.retries ?? 0) + 1);
    const timeoutMs = Math.min(Math.max(step.timeoutMs ?? 10_000, 50), 30_000);

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error("Step timed out")), timeoutMs);
      const onAbort = () => controller.abort(parentSignal?.reason);
      parentSignal?.addEventListener("abort", onAbort, { once: true });

      try {
        const data = await step.run(controller.signal);
        clearTimeout(timer);
        parentSignal?.removeEventListener("abort", onAbort);
        return { stepId: step.id, toolName: step.toolName, status: "success", data };
      } catch (err) {
        clearTimeout(timer);
        parentSignal?.removeEventListener("abort", onAbort);
        if (attempt === maxAttempts || parentSignal?.aborted) {
          return {
            stepId: step.id,
            toolName: step.toolName,
            status: "failed",
            error: err instanceof Error ? err.message : "Step execution failed",
          };
        }
      }
    }

    return { stepId: step.id, toolName: step.toolName, status: "failed", error: "Exhausted retries" };
  }

  let i = 0;
  while (i < steps.length) {
    if (steps[i].mode === "parallel") {
      const batch: OrchestrationStep[] = [];
      while (i < steps.length && steps[i].mode === "parallel") {
        batch.push(steps[i]);
        i++;
      }
      const batchResults = await Promise.all(batch.map((s) => executeSingle(s)));
      for (const r of batchResults) results[r.stepId] = r;
    } else {
      const r = await executeSingle(steps[i]);
      results[r.stepId] = r;
      i++;
    }
  }

  const conflicts = detectSourceConflicts(Object.values(results));
  return { results, toolCallsUsed, costUnitsUsed, conflicts };
}

/** 8.5: Merges and deduplicates string/URL items across multiple step outputs. */
export function mergeAndDedupeResults(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = item.trim();
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
  }
  return out;
}

/** 8.6: Flags conflicting numeric/boolean claims across successful step outputs. */
export function detectSourceConflicts(stepResults: StepResult[]): string[] {
  const conflicts: string[] = [];
  const successful = stepResults.filter((r) => r.status === "success" && r.data !== undefined);
  if (successful.length < 2) return conflicts;

  const serialized = successful.map((r) => JSON.stringify(r.data));
  const unique = new Set(serialized);
  if (unique.size > 1 && successful.every((r) => r.toolName === successful[0].toolName)) {
    conflicts.push(`Conflicting outputs detected for ${successful[0].toolName}`);
  }
  return conflicts;
}
