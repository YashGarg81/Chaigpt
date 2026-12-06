export type ReasoningDepth = "quick" | "standard" | "deep";

export interface ReasoningPlan {
  depth: ReasoningDepth;
  subtasks: string[];
  needsClarification: boolean;
  clarificationPrompt?: string;
}

const MULTI_STEP_RE =
  /\b(compare|plan|itinerary|analyze|versus|vs\.?|step[- ]by[- ]step|trade[- ]?offs?|debug|architect|research)\b/i;

const AMBIGUOUS_SHORT_RE = /^(help|fix it|do it|plan|compare|check)$/i;

/**
 * Classifies the reasoning depth required for a user objective.
 */
export function classifyReasoningDepth(query: string): ReasoningDepth {
  const clean = query.trim();
  if (!clean || clean.length < 25) return "quick";
  if (MULTI_STEP_RE.test(clean) || clean.length > 180) return "deep";
  return "standard";
}

/**
 * Decomposes a complex objective into ordered subtasks and flags when essential
 * parameters are missing.
 */
export function decomposeObjective(query: string): ReasoningPlan {
  const clean = query.trim();
  const depth = classifyReasoningDepth(clean);

  if (AMBIGUOUS_SHORT_RE.test(clean)) {
    return {
      depth: "quick",
      subtasks: ["Request clarification from user"],
      needsClarification: true,
      clarificationPrompt:
        "Could you share a bit more detail about what you would like me to help with?",
    };
  }

  if (depth === "quick") {
    return {
      depth,
      subtasks: ["Answer directly or invoke single relevant tool"],
      needsClarification: false,
    };
  }

  return {
    depth,
    subtasks: [
      "Identify user constraints and required external/tool data",
      "Execute dependent tool calls in order and verify outputs",
      "Cross-check for contradictions or missing fields before synthesizing",
      "Present evidence-backed response with explicit limitations",
    ],
    needsClarification: false,
  };
}

/**
 * Validates intermediate tool results, surfacing failures or contradictions
 * without inventing unsupported facts.
 */
export function validateToolResults(
  results: Array<{ toolName: string; ok: boolean; error?: string }>
): { allSucceeded: boolean; failedTools: string[]; warnings: string[] } {
  const failed = results.filter((r) => !r.ok);
  return {
    allSucceeded: failed.length === 0,
    failedTools: failed.map((f) => f.toolName),
    warnings: failed.map(
      (f) => `Tool "${f.toolName}" failed (${f.error ?? "unknown error"}); do not fabricate its output.`
    ),
  };
}

/**
 * Builds concise system-prompt reasoning guidance for complex queries.
 */
export function buildReasoningGuidance(query: string): string | null {
  const plan = decomposeObjective(query);
  if (plan.depth === "quick" && !plan.needsClarification) return null;
  if (plan.needsClarification) {
    return `REASONING GUIDANCE: The user's request is ambiguous. Ask a concise clarifying question before calling tools.`;
  }
  return `REASONING GUIDANCE (${plan.depth}): Follow this execution plan: ${plan.subtasks.join(" -> ")}. Verify tool outputs and never invent missing facts.`;
}
