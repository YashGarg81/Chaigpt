export const APPROVAL_CLASSES = ["read-only", "reversible", "sensitive"] as const;
export type ApprovalClass = (typeof APPROVAL_CLASSES)[number];
export type StepStatus = "pending" | "ready" | "in_progress" | "awaiting_approval" | "paused" | "completed" | "blocked" | "failed" | "cancelled";
export type ExecutionSafety = "idempotent" | "reversible" | "non_idempotent";
export interface PlanStep {
  id: string;
  order: number;
  title: string;
  description: string;
  dependsOn: string[];
  expectedOutput: string;
  requiredTools: string[];
  approvalClass: ApprovalClass;
  approvalRequired: boolean;
  successCriteria: string[];
  maxAttempts: number;
  toolName?: string | null;
  input?: unknown;
  safety?: ExecutionSafety;
  timeoutMs?: number;
}
export interface AgentPlanLimits { maxSteps: number; maxDurationMs: number; maxReplans: number; perStepTimeoutMs: number; perToolTimeoutMs: number; maxRetries: number }
export interface StructuredAgentPlan { version: 1; goal: string; constraints: string[]; steps: PlanStep[]; limits: AgentPlanLimits }
export type PlanValidation = { valid: true; plan: StructuredAgentPlan; topologicalOrder: string[] } | { valid: false; errors: string[] };
export const DEFAULT_AGENT_LIMITS: AgentPlanLimits = { maxSteps: 50, maxDurationMs: 900_000, maxReplans: 3, perStepTimeoutMs: 120_000, perToolTimeoutMs: 30_000, maxRetries: 2 };
const ACTIVE_STATUS = new Set<StepStatus>(["ready", "in_progress", "awaiting_approval", "paused"]);

function record(value: unknown): value is Record<string, unknown> { return Boolean(value && typeof value === "object" && !Array.isArray(value)); }
function strings(value: unknown): string[] | null { return Array.isArray(value) && value.every((v) => typeof v === "string" && v.trim().length > 0) ? value.map((v) => v.trim()) : null; }
function positiveInt(value: unknown, maximum: number): value is number { return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= maximum; }

/** Validates malformed/untrusted planner output before persistence or execution. */
export function validatePlan(input: unknown, availableTools?: readonly string[]): PlanValidation {
  const errors: string[] = [];
  if (!record(input)) return { valid: false, errors: ["Plan must be an object"] };
  if (input.version !== 1) errors.push("version must be 1");
  if (typeof input.goal !== "string" || !input.goal.trim() || input.goal.length > 10_000) errors.push("goal must be a non-empty string");
  const constraints = strings(input.constraints ?? []);
  if (!constraints || constraints.some((v) => v.length > 2_000)) errors.push("constraints must be bounded strings");
  const rawLimits: Record<string, unknown> = record(input.limits) ? input.limits : {};
  const limits: AgentPlanLimits = {
    maxSteps: (rawLimits.maxSteps ?? DEFAULT_AGENT_LIMITS.maxSteps) as number,
    maxDurationMs: (rawLimits.maxDurationMs ?? DEFAULT_AGENT_LIMITS.maxDurationMs) as number,
    maxReplans: (rawLimits.maxReplans ?? DEFAULT_AGENT_LIMITS.maxReplans) as number,
    perStepTimeoutMs: (rawLimits.perStepTimeoutMs ?? DEFAULT_AGENT_LIMITS.perStepTimeoutMs) as number,
    perToolTimeoutMs: (rawLimits.perToolTimeoutMs ?? DEFAULT_AGENT_LIMITS.perToolTimeoutMs) as number,
    maxRetries: (rawLimits.maxRetries ?? DEFAULT_AGENT_LIMITS.maxRetries) as number,
  };
  if (!positiveInt(limits.maxSteps, 500)) errors.push("maxSteps must be a positive integer <= 500");
  if (!positiveInt(limits.maxDurationMs, 86_400_000)) errors.push("maxDurationMs must be a positive integer <= 86400000");
  if (!Number.isInteger(limits.maxReplans) || limits.maxReplans < 0 || limits.maxReplans > 20) errors.push("maxReplans must be an integer between 0 and 20");
  if (!positiveInt(limits.perStepTimeoutMs, 3_600_000)) errors.push("perStepTimeoutMs must be a positive integer <= 3600000");
  if (!positiveInt(limits.perToolTimeoutMs, 600_000)) errors.push("perToolTimeoutMs must be a positive integer <= 600000");
  if (!Number.isInteger(limits.maxRetries) || limits.maxRetries < 0 || limits.maxRetries > 10) errors.push("maxRetries must be an integer between 0 and 10");
  if (!Array.isArray(input.steps) || input.steps.length === 0) return { valid: false, errors: [...errors, "steps must be a non-empty array"] };
  if (input.steps.length > limits.maxSteps) errors.push("step count exceeds maxSteps");
  const steps: PlanStep[] = [];
  const ids = new Set<string>();
  const available = availableTools ? new Set(availableTools) : null;
  for (const [index, raw] of input.steps.entries()) {
    if (!record(raw)) { errors.push(`step ${index} must be an object`); continue; }
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    if (!id || id.length > 100) errors.push(`step ${index} has invalid id`);
    if (ids.has(id)) errors.push(`duplicate step id: ${id}`);
    ids.add(id);
    const dependsOn = strings(raw.dependsOn ?? []);
    if (!dependsOn) errors.push(`${id || index}: dependsOn must contain non-empty unique IDs`);
    const uniqueDeps = dependsOn ? [...new Set(dependsOn)] : [];
    if (dependsOn && uniqueDeps.length !== dependsOn.length) errors.push(`${id}: duplicate dependency`);
    if (uniqueDeps.includes(id)) errors.push(`${id}: self-dependency`);
    const requiredTools = strings(raw.requiredTools ?? []);
    if (!requiredTools) errors.push(`${id || index}: requiredTools must be a string array`);
    for (const tool of requiredTools ?? []) if (available && !available.has(tool)) errors.push(`${id}: unregistered tool ${tool}`);
    const approvalClass = raw.approvalClass ?? "read-only";
    const toolName = raw.toolName === null || raw.toolName === undefined ? null : typeof raw.toolName === "string" ? raw.toolName.trim() : "";
    const safety = raw.safety ?? (approvalClass === "sensitive" ? "non_idempotent" : "idempotent");
    const timeoutMs = raw.timeoutMs ?? limits.perToolTimeoutMs;
    if (toolName && !requiredTools?.includes(toolName)) errors.push(`${id}: selected tool must be listed in requiredTools`);
    if (toolName && available && !available.has(toolName)) errors.push(`${id}: unregistered selected tool ${toolName}`);
    if (!["idempotent", "reversible", "non_idempotent"].includes(String(safety))) errors.push(`${id}: invalid safety classification`);
    if (!positiveInt(timeoutMs, 600_000)) errors.push(`${id}: timeoutMs must be a positive integer <= 600000`);
    const successCriteria = strings(raw.successCriteria ?? []);
    if (!successCriteria?.length) errors.push(`${id || index}: successCriteria must be non-empty`);
    if (!APPROVAL_CLASSES.includes(approvalClass as ApprovalClass)) errors.push(`${id || index}: invalid approvalClass`);
    if (approvalClass === "sensitive" && raw.approvalRequired === false) errors.push(`${id}: sensitive steps require approval`);
    if (typeof raw.order !== "number" || !Number.isInteger(raw.order)) errors.push(`${id || index}: order must be an integer`);
    if (typeof raw.title !== "string" || !raw.title.trim() || typeof raw.description !== "string" || typeof raw.expectedOutput !== "string" || !raw.expectedOutput.trim()) errors.push(`${id || index}: title, description and expectedOutput are required`);
    const maxAttempts = raw.maxAttempts ?? 1;
    if (!positiveInt(maxAttempts, 10)) errors.push(`${id || index}: maxAttempts must be an integer between 1 and 10`);
    steps.push({ id, order: typeof raw.order === "number" ? raw.order : index, title: typeof raw.title === "string" ? raw.title.trim() : "", description: typeof raw.description === "string" ? raw.description : "", dependsOn: uniqueDeps, expectedOutput: typeof raw.expectedOutput === "string" ? raw.expectedOutput.trim() : "", requiredTools: requiredTools ?? [], approvalClass: approvalClass as ApprovalClass, approvalRequired: raw.approvalRequired === true || approvalClass === "sensitive", successCriteria: successCriteria ?? [], maxAttempts: typeof maxAttempts === "number" ? maxAttempts : 1, toolName: toolName || null, input: raw.input ?? null, safety: safety as ExecutionSafety, timeoutMs: typeof timeoutMs === "number" ? timeoutMs : limits.perToolTimeoutMs });
  }
  for (const step of steps) for (const dependency of step.dependsOn) if (!ids.has(dependency)) errors.push(`${step.id}: missing dependency ${dependency}`);
  const ordered = topologicalOrder(steps);
  if (!ordered) errors.push("dependency cycle or unreachable dependency state");
  if (errors.length) return { valid: false, errors: [...new Set(errors)] };
  return { valid: true, plan: { version: 1, goal: (input.goal as string).trim(), constraints: constraints ?? [], steps: ordered!.map((id) => steps.find((s) => s.id === id)!), limits }, topologicalOrder: ordered! };
}

/** Deterministic Kahn ordering; ties use explicit order, then stable ID. Returns null for invalid graphs. */
export function topologicalOrder(steps: readonly PlanStep[]): string[] | null {
  const ids = new Set(steps.map((s) => s.id));
  if (ids.size !== steps.length) return null;
  const incoming = new Map(steps.map((s) => [s.id, s.dependsOn.filter((d) => ids.has(d)).length]));
  for (const s of steps) if (s.dependsOn.some((d) => !ids.has(d)) || s.dependsOn.includes(s.id)) return null;
  const dependents = new Map<string, string[]>(); for (const s of steps) for (const d of s.dependsOn) dependents.set(d, [...(dependents.get(d) ?? []), s.id]);
  const byId = new Map(steps.map((s) => [s.id, s]));
  const ready = steps.filter((s) => incoming.get(s.id) === 0).map((s) => s.id);
  const ordered: string[] = [];
  const compare = (a: string, b: string) => (byId.get(a)!.order - byId.get(b)!.order) || a.localeCompare(b);
  while (ready.length) { ready.sort(compare); const id = ready.shift()!; ordered.push(id); for (const next of dependents.get(id) ?? []) { incoming.set(next, incoming.get(next)! - 1); if (incoming.get(next) === 0) ready.push(next); } }
  return ordered.length === steps.length ? ordered : null;
}

export function readySteps(steps: readonly (PlanStep & { status?: StepStatus })[], completed: readonly string[] = [], failed: readonly string[] = []): string[] {
  const done = new Set(completed); const blocked = blockedSteps(steps, failed);
  return topologicalOrder(steps.map((s) => ({ ...s, dependsOn: s.dependsOn })))?.filter((id) => { const s = steps.find((x) => x.id === id)!; return !done.has(id) && !blocked.has(id) && !failed.includes(id) && !s.dependsOn.some((d) => failed.includes(d)) && s.dependsOn.every((d) => done.has(d)) && !(s.status && ACTIVE_STATUS.has(s.status) && s.status !== "ready"); }) ?? [];
}

/** Transitive propagation when a dependency reaches FAILED, BLOCKED or CANCELLED. */
export function blockedSteps(steps: readonly PlanStep[], failed: readonly string[]): Set<string> {
  const blocked = new Set(failed); let changed = true;
  while (changed) { changed = false; for (const s of steps) if (!blocked.has(s.id) && s.dependsOn.some((d) => blocked.has(d))) { blocked.add(s.id); changed = true; } }
  for (const id of failed) blocked.delete(id); return blocked;
}
