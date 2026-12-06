/**
 * Phase 7.1 — Advanced AI Reasoning Engine
 * Executor: runs dependent reasoning steps in order, validates intermediate
 * results, detects contradictions, recovers from failed tool calls, and
 * produces a coherent final answer.
 *
 * Uses the single existing tool registry (getRegisteredChatTools) — does not
 * create a second tool registry.
 */

import { getRegisteredChatTools, type ToolExecutionContext } from "@/features/tools/utils/tool-registry";
import type {
  ReasoningPlan,
  ReasoningResult,
  ReasoningStep,
  StepValidation,
} from "./types";

/**
 * Executes a reasoning plan against the existing registered tools.
 *
 * @param plan - The plan produced by createReasoningPlan.
 * @param context - Authenticated execution context (userId, conversationId, ...).
 * @returns ReasoningResult with the final answer and full execution trace.
 */
export async function executeReasoningPlan(
  plan: ReasoningPlan,
  context: ToolExecutionContext
): Promise<ReasoningResult> {
  const tools = getRegisteredChatTools(context);
  const traces: ReasoningResult["traces"] = [];
  const toolCalls: ReasoningResult["toolCalls"] = [];
  const stepResults = new Map<string, { output: unknown; valid: boolean; confidence: number }>();

  // If the plan requires clarification, do not execute tool steps.
  if (plan.requiredClarification) {
    traces.push({
      stepId: "plan",
      event: "failed",
      detail: `Clarification required: ${plan.requiredClarification}`,
    });
    return {
      plan,
      finalAnswer: `I need more information before I can complete this: ${plan.requiredClarification}`,
      toolCalls,
      traces,
    };
  }

  // Execute steps in dependency order. Since each step depends on the previous
  // one, this is a sequential walk. Steps whose dependencies failed are skipped.
  for (const step of plan.steps) {
    const depsMet =
      step.dependsOn.length === 0 ||
      step.dependsOn.every((depId) => {
        const dep = stepResults.get(depId);
        return dep?.valid === true;
      });

    if (!depsMet) {
      step.status = "skipped";
      traces.push({
        stepId: step.id,
        event: "failed",
        detail: "Skipped: a previous dependency did not produce a valid result.",
      });
      continue;
    }

    step.status = "in_progress";
    traces.push({ stepId: step.id, event: "planned", detail: step.description });

    if (!step.tool) {
      // Non-tool step (e.g., synthesize). Mark completed without a call.
      step.status = "completed";
      step.validated = true;
      stepResults.set(step.id, { output: null, valid: true, confidence: step.confidence });
      traces.push({ stepId: step.id, event: "executed", detail: "No tool call required." });
      continue;
    }

    const toolFn = (tools as Record<string, unknown>)[step.tool];
    if (
      typeof toolFn !== "function" ||
      typeof (toolFn as unknown as { execute: unknown }).execute !== "function"
    ) {
      step.status = "failed";
      step.error = `Tool "${step.tool}" is not registered or not executable.`;
      traces.push({ stepId: step.id, event: "failed", detail: step.error });
      stepResults.set(step.id, { output: step.error, valid: false, confidence: 0 });
      continue;
    }

    const result = await invokeTool(
      toolFn as unknown as { execute: (input: unknown, options?: { abortSignal?: AbortSignal; toolCallId: string; messages: unknown[] }) => Promise<unknown> },
      step.toolInput ?? {},
      context.signal
    );

    const validation = validateToolResult(step.tool, result);
    step.result = result;
    step.validated = validation.valid;
    step.confidence = validation.confidence;

    if (validation.valid) {
      step.status = "completed";
      stepResults.set(step.id, { output: result, valid: true, confidence: validation.confidence });
      toolCalls.push({ stepId: step.id, tool: step.tool, input: step.toolInput, output: result });
      traces.push({
        stepId: step.id,
        event: "validated",
        detail: validation.note ?? `Tool "${step.tool}" executed successfully.`,
      });
    } else {
      // Recovery: retry once with the same input (transient failures only).
      const recovered = await attemptRecovery(
        toolFn as unknown as { execute: (input: unknown, options?: { abortSignal?: AbortSignal; toolCallId: string; messages: unknown[] }) => Promise<unknown> },
        step,
        context,
        validation
      );
      if (recovered.valid) {
        step.status = "completed";
        step.validated = true;
        step.result = recovered.output;
        stepResults.set(step.id, { output: recovered.output, valid: true, confidence: recovered.confidence });
        toolCalls.push({ stepId: step.id, tool: step.tool, input: step.toolInput, output: recovered.output });
        traces.push({
          stepId: step.id,
          event: "recovered",
          detail: recovered.note ?? `Recovered after a failed tool call for "${step.tool}".`,
        });
      } else {
        step.status = "failed";
        step.error = validation.contradictions.join("; ") || "Tool result failed validation.";
        stepResults.set(step.id, { output: result, valid: false, confidence: validation.confidence });
        traces.push({
          stepId: step.id,
          event: "failed",
          detail: step.error,
        });
      }
    }
  }

  // Synthesize the final answer from all successful step results.
  const finalAnswer = synthesizeFinalAnswer(plan, stepResults, toolCalls);

  return {
    plan,
    finalAnswer,
    toolCalls,
    traces,
  };
}

/**
 * Invokes a registered tool's execute function with bounded input.
 */
async function invokeTool(
  tool: { execute: (input: unknown, options?: { abortSignal?: AbortSignal; toolCallId: string; messages: unknown[] }) => Promise<unknown> },
  input: Record<string, unknown>,
  signal?: AbortSignal
): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  const combined = AbortSignal.any([...(signal ? [signal] : []), controller.signal]);
  signal?.throwIfAborted();
  const execution = Promise.resolve(tool.execute(input, { abortSignal: combined, toolCallId: `reasoning-${crypto.randomUUID()}`, messages: [] }));
  execution.catch(() => {}); // underlying rejection cannot become unhandled after cancellation

  try {
    return await Promise.race([
      execution,
      new Promise<never>((_, reject) => { const rejectAbort = () => reject(combined.reason ?? new Error("Cancelled")); combined.addEventListener("abort", rejectAbort, { once: true }); if (combined.aborted) rejectAbort(); }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Validates a tool result for obvious errors / contradictions.
 */
function validateToolResult(tool: string, result: unknown): StepValidation {
  const contradictions: string[] = [];
  let valid = true;
  let confidence = 0.9;
  let note: string | undefined;

  if (result === null || result === undefined) {
    return { valid: false, contradictions: ["Tool returned no result."], confidence: 0 };
  }

  const resultObj = result as Record<string, unknown>;

  // Provider-level error responses.
  if (typeof resultObj.error === "string" && resultObj.error.length > 0) {
    valid = false;
    confidence = 0.2;
    contradictions.push(resultObj.error);
    return { valid, contradictions, confidence, note: "Tool reported an error." };
  }

  // Do-not-fabricate markers from the existing registry.
  if (resultObj.doNotFabricate === true && typeof resultObj.error === "string") {
    valid = false;
    confidence = 0.1;
    contradictions.push(resultObj.error);
    return { valid, contradictions, confidence, note: "Provider data unavailable — not fabricated." };
  }

  // Web search: require at least one result unless the query genuinely returned none.
  if (tool === "web_search") {
    const results = resultObj.results;
    if (Array.isArray(results) && results.length === 0 && !resultObj.error) {
      note = "Web search returned no results; answer will rely on general knowledge.";
      confidence = 0.6;
    } else if (Array.isArray(results)) {
      note = `Returned ${results.length} web result(s).`;
    }
  }

  // Weather / currency / finance: missing provider data is not an error but lowers confidence.
  if (["get_weather", "convert_currency", "get_stock_quote", "get_stock_daily_history"].includes(tool)) {
    if (resultObj.data && typeof resultObj.data === "object" && Object.keys(resultObj.data).length === 0) {
      confidence = 0.5;
      note = "Provider returned no usable data.";
    }
  }

  return { valid, contradictions, confidence, note };
}

/**
 * Attempts a single recovery retry for a failed step.
 */
async function attemptRecovery(
  tool: { execute: (input: unknown) => Promise<unknown> },
  step: ReasoningStep,
  context: ToolExecutionContext,
  firstValidation: StepValidation
): Promise<{
  output: unknown;
  valid: boolean;
  confidence: number;
  note?: string;
}> {
  // Only retry transient-looking failures (no hard error, or a rate/timeout hint).
  const isTransient =
    !firstValidation.contradictions.some((c) =>
      /not found|unauthorized|invalid|missing|required/i.test(c)
    );

  if (!isTransient) {
    return { output: undefined, ...firstValidation };
  }

  try {
    const result = await invokeTool(tool, step.toolInput ?? {}, context.signal);
    const validation = validateToolResult(step.tool!, result);
    return { output: result, ...validation };
  } catch {
    return { output: undefined, ...firstValidation };
  }
}

/**
 * Synthesizes a coherent final answer from successful step results.
 */
function synthesizeFinalAnswer(
  plan: ReasoningPlan,
  stepResults: Map<string, { output: unknown; valid: boolean; confidence: number }>,
  toolCalls: ReasoningResult["toolCalls"]
): string {
  const successful = Array.from(stepResults.entries()).filter(([, v]) => v.valid);
  const failed = Array.from(stepResults.entries()).filter(([, v]) => !v.valid);

  const parts: string[] = [];

  // Compose evidence from tool outputs.
  for (const call of toolCalls) {
    const summary = summarizeToolOutput(call.tool, call.output);
    if (summary) {
      parts.push(summary);
    }
  }

  if (parts.length === 0 && failed.length === 0 && plan.steps.length > 0) {
    parts.push("I have completed the requested steps and have no additional provider data to report.");
  }

  if (failed.length > 0) {
    const failedTools = failed.map(([id]) => id).join(", ");
    parts.push(
      `Some steps could not be completed (${failedTools}). The answer below reflects only the successful results.`
    );
  }

  // Confidence / uncertainty communication.
  const avgConfidence =
    successful.length > 0
      ? successful.reduce((sum, [, v]) => sum + v.confidence, 0) / successful.length
      : 0;
  if (avgConfidence < 0.6) {
    parts.push(
      `\nConfidence: low (${Math.round(avgConfidence * 100)}%). Some information could not be verified; treat the answer as provisional.`
    );
  } else if (avgConfidence < 0.85) {
    parts.push(`\nConfidence: moderate (${Math.round(avgConfidence * 100)}%).`);
  }

  return parts.join("\n\n") || "I was unable to complete this request with the available tools.";
}

/**
 * Produces a short human-readable summary of a tool output for the final answer.
 */
function summarizeToolOutput(tool: string, output: unknown): string | undefined {
  if (!output || typeof output !== "object") return undefined;
  const o = output as Record<string, unknown>;

  if (o.error) return undefined; // errors are surfaced via failed steps

  const data = (o.data && typeof o.data === "object") ? o.data : o;

  if (tool === "get_weather") {
    const summary = summarizeWeather(data);
    return summary ? `Weather: ${summary}` : undefined;
  }
  if (tool === "convert_currency") {
    return summarizeCurrency(data);
  }
  if (tool === "get_stock_quote" || tool === "get_stock_daily_history") {
    return summarizeFinance(data);
  }
  if (tool === "web_search") {
    return summarizeSearch(data);
  }
  if (tool === "plan_trip" || tool === "get_directions") {
    return summarizeRoute(data);
  }
  if (tool === "search_places" || tool === "nearby_places" || tool === "get_place_details") {
    return summarizePlaces(data);
  }

  return undefined;
}

function summarizeWeather(data: unknown): string | undefined {
  const d = data as Record<string, unknown>;
  const current = (d.current ?? d) as Record<string, unknown> | undefined;
  if (!current) return undefined;
  const temp = current.temperature ?? current.temperature_2m ?? current.temp;
  const wind = current.wind_speed ?? current.windspeed;
  const condition = current.weathercode !== undefined ? `weather code ${current.weathercode}` : current.condition;
  const bits: string[] = [];
  if (typeof temp === "number") bits.push(`${temp}°`);
  if (condition) bits.push(String(condition));
  if (typeof wind === "number") bits.push(`wind ${wind}`);
  return bits.length > 0 ? bits.join(", ") : undefined;
}

function summarizeCurrency(data: unknown): string | undefined {
  const d = data as Record<string, unknown>;
  const amount = d.amount ?? d.convertedAmount;
  const from = d.from ?? d.base;
  const to = d.to ?? d.target;
  const rate = d.rate ?? d.exchangeRate;
  if (typeof amount === "number" && from && to) {
    return `${amount} ${from} ≈ ${amount * (typeof rate === "number" ? rate : 1)} ${to}`;
  }
  return undefined;
}

function summarizeFinance(data: unknown): string | undefined {
  const d = data as Record<string, unknown>;
  const symbol = d.symbol ?? d.ticker;
  const price = d.price ?? d.quote ?? d.close;
  if (symbol && typeof price === "number") return `${symbol}: ${price}`;
  return undefined;
}

function summarizeSearch(data: unknown): string | undefined {
  const d = data as Record<string, unknown>;
  const results = d.results;
  if (Array.isArray(results) && results.length > 0) {
    const titles = results
      .slice(0, 3)
      .map((r: unknown) => {
        const rr = r as Record<string, unknown>;
        return rr.title ?? rr.url;
      })
      .filter(Boolean);
    return titles.length > 0 ? `Sources: ${titles.join("; ")}` : undefined;
  }
  return undefined;
}

function summarizeRoute(data: unknown): string | undefined {
  const d = data as Record<string, unknown>;
  const distance = d.distanceMeters ?? d.totalDistanceMeters;
  const duration = d.durationSeconds ?? d.totalDurationSeconds;
  const stops = Array.isArray(d.stops) ? d.stops.length : 0;
  const bits: string[] = [];
  if (typeof distance === "number") bits.push(`${Math.round(distance / 1000)} km`);
  if (typeof duration === "number") bits.push(`${Math.round(duration / 60)} min`);
  if (stops) bits.push(`${stops} stop(s)`);
  return bits.length > 0 ? bits.join(", ") : undefined;
}

function summarizePlaces(data: unknown): string | undefined {
  const d = data as Record<string, unknown>;
  const results = d.results ?? d.places ?? d.comparisons;
  if (Array.isArray(results) && results.length > 0) {
    const names = results
      .slice(0, 3)
      .map((r: unknown) => {
        const rr = r as Record<string, unknown>;
        return rr.name ?? rr.title;
      })
      .filter(Boolean);
    return names.length > 0 ? `Places: ${names.join("; ")}` : undefined;
  }
  return undefined;
}
