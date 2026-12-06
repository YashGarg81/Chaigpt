import type { StepStatus } from "./planner";
export const AGENT_TASK_STATES = ["CREATED","PLANNING","READY","RUNNING","AWAITING_APPROVAL","PAUSED","BLOCKED","FAILED","CANCELLED","COMPLETED"] as const;
export type AgentTaskState = (typeof AGENT_TASK_STATES)[number];
export const TERMINAL_AGENT_TASK_STATES = new Set<AgentTaskState>(["FAILED","CANCELLED","COMPLETED"]);
const TASK_TRANSITIONS: Record<AgentTaskState, readonly AgentTaskState[]> = {
 CREATED:["PLANNING","CANCELLED"], PLANNING:["READY","BLOCKED","FAILED","CANCELLED"], READY:["RUNNING","AWAITING_APPROVAL","PAUSED","CANCELLED"],
 RUNNING:["AWAITING_APPROVAL","PAUSED","BLOCKED","FAILED","CANCELLED","COMPLETED"], AWAITING_APPROVAL:["READY","RUNNING","BLOCKED","CANCELLED"],
 PAUSED:["READY","RUNNING","BLOCKED","CANCELLED"], BLOCKED:["READY","FAILED","CANCELLED"], FAILED:[], CANCELLED:[], COMPLETED:[],
};
const STEP_TRANSITIONS: Record<StepStatus, readonly StepStatus[]> = {
 pending:["ready","blocked","cancelled"], ready:["in_progress","awaiting_approval","blocked","cancelled"], in_progress:["awaiting_approval","paused","completed","blocked","failed","cancelled"],
 awaiting_approval:["ready","in_progress","blocked","cancelled"], paused:["ready","in_progress","cancelled","blocked"], completed:[], blocked:["ready","failed","cancelled"], failed:[], cancelled:[],
};
/** FAILED may return only with explicit safe retry; CANCELLED/COMPLETED are absorbing. */
export function canTransitionTask(from: AgentTaskState, to: AgentTaskState, explicitSafeRetry = false): boolean { if (from === to) return false; if (from === "FAILED" && to === "READY" && explicitSafeRetry) return true; return TASK_TRANSITIONS[from].includes(to); }
export function transitionTask(from: AgentTaskState, to: AgentTaskState, explicitSafeRetry = false): AgentTaskState { if (!canTransitionTask(from,to,explicitSafeRetry)) throw new Error(`Invalid agent task transition ${from} -> ${to}`); return to; }
export function canTransitionStep(from: StepStatus, to: StepStatus, explicitSafeRetry = false): boolean { if (from === to) return false; if (from === "failed" && to === "ready" && explicitSafeRetry) return true; return STEP_TRANSITIONS[from].includes(to); }
export function transitionStep(from: StepStatus, to: StepStatus, explicitSafeRetry = false): StepStatus { if (!canTransitionStep(from,to,explicitSafeRetry)) throw new Error(`Invalid agent step transition ${from} -> ${to}`); return to; }
/** Maps pre-B1 persisted Workstream 9 strings without mutating existing rows. */
export function normalizeLegacyTaskState(value: string): AgentTaskState { return ({pending:"CREATED",in_progress:"RUNNING",awaiting_approval:"AWAITING_APPROVAL",completed:"COMPLETED",cancelled:"CANCELLED",failed:"FAILED"} as Record<string,AgentTaskState>)[value] ?? (AGENT_TASK_STATES.includes(value as AgentTaskState) ? value as AgentTaskState : "BLOCKED"); }
