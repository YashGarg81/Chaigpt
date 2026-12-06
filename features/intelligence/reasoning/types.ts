/**
 * Phase 7.1 — Advanced AI Reasoning Engine
 * Type definitions.
 *
 * This module extends the existing chat orchestration (app/api/chat/route.ts)
 * and the single tool registry (features/tools/utils/tool-registry.ts). It does
 * NOT create a competing chat engine or a second tool registry.
 */

export type ReasoningDepth = "quick" | "standard" | "deep";

export interface ReasoningStep {
  id: string;
  title: string;
  description: string;
  tool?: string;
  toolInput?: Record<string, unknown>;
  dependsOn: string[];
  status: "pending" | "in_progress" | "completed" | "failed" | "skipped";
  result?: unknown;
  error?: string;
  validated: boolean;
  confidence: number; // 0..1
}

export interface ReasoningPlan {
  objective: string;
  depth: ReasoningDepth;
  steps: ReasoningStep[];
  requiredClarification?: string; // set when essential info is missing
  confidence: number; // 0..1 overall plan confidence
}

export interface ReasoningContext {
  userId: string;
  conversationId: string;
  currentLocation?: { latitude: number; longitude: number; accuracyMeters?: number };
  signal?: AbortSignal;
}

export interface ReasoningResult {
  plan: ReasoningPlan;
  finalAnswer: string;
  toolCalls: Array<{ stepId: string; tool: string; input: unknown; output: unknown }>;
  traces: Array<{ stepId: string; event: "planned" | "executed" | "validated" | "failed" | "recovered"; detail: string }>;
}

/**
 * Validation outcome for an individual tool result.
 */
export interface StepValidation {
  valid: boolean;
  contradictions: string[];
  confidence: number; // 0..1
  note?: string;
}
