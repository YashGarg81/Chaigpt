import { createPrismaClient, prisma } from "@/lib/db";
import { createDurableTask } from "@/features/agents/autonomous/persistence";
import { validatePlan } from "@/features/agents/autonomous/planner";
import { isValidCronExpression } from "./automation-manager";

export type AutomationRunStatus = "PENDING" | "RUNNING" | "COMPLETED" | "FAILED" | "BLOCKED";
const RUNNING = "RUNNING";
export const MAX_AUTOMATION_RUN_ATTEMPTS = 3;
export const MAX_AUTOMATION_RETRY_DELAY_MS = 5 * 60_000;
const AUTOMATION_TRANSACTION_OPTIONS = { maxWait: 3_000, timeout: 6_000 } as const;

export function automationRetryDelayMs(attempt: number): number {
  const normalized = Math.max(1, Math.floor(attempt));
  return Math.min(MAX_AUTOMATION_RETRY_DELAY_MS, 1_000 * 2 ** (normalized - 1));
}

/** Five-field cron matcher evaluated in the schedule's IANA timezone. */
export function isCronOccurrence(expression: string, at: Date, timezone: string): boolean {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, minute: "numeric", hour: "numeric", day: "numeric", month: "numeric", weekday: "short", hour12: false }).formatToParts(at);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const values = [Number(get("minute")), Number(get("hour")), Number(get("day")), Number(get("month")), ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"))];
  return fields.every((field, index) => matchesField(field, values[index]));
}

function matchesField(field: string, value: number): boolean {
  return field.split(",").some((part) => {
    const [base, stepText] = part.split("/");
    const step = stepText ? Number(stepText) : 1;
    if (!Number.isInteger(step) || step < 1) return false;
    if (base === "*") return value % step === 0;
    if (base.includes("-")) { const [start, end] = base.split("-").map(Number); return value >= start && value <= end && (value - start) % step === 0; }
    const exact = Number(base);
    return Number.isInteger(exact) && exact === value;
  });
}

export function occurrenceKey(scheduleId: string, at: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(at);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${scheduleId}:${value("year")}-${value("month")}-${value("day")}T${value("hour")}:${value("minute")}`;
}

/** Finds the next matching minute without relying on the host timezone. */
export function nextCronOccurrence(expression: string, after: Date, timezone: string, maxMinutes = 366 * 24 * 60): Date | null {
  if (!isValidCronExpression(expression)) return null;
  const candidate = new Date(after);
  candidate.setSeconds(0, 0);
  candidate.setMinutes(candidate.getMinutes() + 1);
  for (let index = 0; index < maxMinutes; index += 1) {
    if (isCronOccurrence(expression, candidate, timezone)) return new Date(candidate);
    candidate.setMinutes(candidate.getMinutes() + 1);
  }
  return null;
}

export function nextCronOccurrences(expression: string, after: Date, timezone: string, count = 5): Date[] {
  const results: Date[] = []; let cursor = after;
  for (let i = 0; i < count; i += 1) { const next = nextCronOccurrence(expression, cursor, timezone); if (!next) break; results.push(next); cursor = next; }
  return results;
}

export async function ensureAutomationRun(input: { scheduleId: string; occurrenceKey: string; occurrenceAt: Date; authorizationRevision?: number }) {
  try { return await prisma.automationRun.create({ data: input }); }
  catch (error) {
    const target = typeof error === "object" && error !== null && "meta" in error ? (error as { meta?: { target?: unknown } }).meta?.target : undefined;
    const targetText = Array.isArray(target) ? target.join(",") : String(target ?? "");
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002" && /scheduleId.*occurrenceKey|occurrenceKey.*scheduleId/i.test(targetText)) return prisma.automationRun.findUniqueOrThrow({ where: { scheduleId_occurrenceKey: { scheduleId: input.scheduleId, occurrenceKey: input.occurrenceKey } } });
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      const canonical = await prisma.automationRun.findUnique({ where: { scheduleId_occurrenceKey: { scheduleId: input.scheduleId, occurrenceKey: input.occurrenceKey } } });
      if (canonical) return canonical;
    }
    throw error;
  }
}

/** Atomic occurrence claim. Only enabled, unchanged schedules can be claimed. */
export async function claimAutomationRun(input: { runId: string; userId: string; workerId: string; scheduleRevision: number; authorizationRevision?: number; leaseMs?: number }) {
  const leaseMs = Math.max(5_000, Math.min(input.leaseMs ?? 60_000, 300_000));
  const now = new Date(); const expires = new Date(now.getTime() + leaseMs);
  const updated = await prisma.automationRun.updateMany({
    where: { id: input.runId, status: { in: ["PENDING", "RUNNING"] }, OR: [{ status: "PENDING", nextAttemptAt: null }, { status: "PENDING", nextAttemptAt: { lte: now } }, { status: "RUNNING", leaseExpiresAt: { lte: now } }], authorizationRevision: input.authorizationRevision, schedule: { userId: input.userId, enabled: true, authorizationState: "AUTHORIZED", authorizationRevision: input.authorizationRevision, revision: input.scheduleRevision } },
    data: { status: RUNNING, claimOwner: input.workerId, leaseExpiresAt: expires, claimedAt: now, attempts: { increment: 1 }, executionRevision: { increment: 1 } },
  });
  if (updated.count !== 1) return null;
  return prisma.automationRun.findFirstOrThrow({ where: { id: input.runId, claimOwner: input.workerId }, include: { schedule: true } });
}

/** Creates or reuses exactly one task for a claimed run using the run id as idempotency key. */
export async function materializeAutomationRun(input: { runId: string; userId: string; workerId: string; executionRevision: number; plan: unknown; availableTools?: readonly string[] }) {
  const preflightClient = createPrismaClient();
  let run: { id: string; scheduleId: string; authorizationRevision: number } | null;
  try {
    run = await preflightClient.automationRun.findFirst({ where: { id: input.runId, claimOwner: input.workerId, executionRevision: input.executionRevision, status: RUNNING, leaseExpiresAt: { gt: new Date() } }, select: { id: true, scheduleId: true, authorizationRevision: true } });
  } finally {
    await preflightClient.$disconnect();
  }
  if (!run) throw new Error("AUTOMATION_RUN_STALE");
  const schedule = await prisma.automationSchedule.findFirst({ where: { id: run.scheduleId, userId: input.userId, enabled: true, authorizationState: "AUTHORIZED", authorizationRevision: run.authorizationRevision } });
  if (!schedule) throw new Error("SCHEDULE_AUTHORIZATION_REVOKED");
  if (!schedule.objective.trim()) throw new Error("SCHEDULE_OBJECTIVE_REQUIRED");
  const task = await createDurableTask({ userId: input.userId, agent: "scheduled-agent", plan: input.plan, availableTools: input.availableTools, idempotencyKey: `automation-run:${run.id}` });
  const linked = await prisma.$transaction(async tx => tx.automationRun.updateMany({
    where: { id: run.id, claimOwner: input.workerId, executionRevision: input.executionRevision, status: RUNNING, leaseExpiresAt: { gt: new Date() }, agentTaskId: null },
    data: { agentTaskId: task.id, materializedBy: input.workerId, materializedExecutionRevision: input.executionRevision, startedAt: new Date() }
  }), AUTOMATION_TRANSACTION_OPTIONS);
  if (linked.count === 1) return task;
  const existing = await prisma.automationRun.findUniqueOrThrow({ where: { id: run.id }, include: { agentTask: true } });
  if (existing.agentTask) return existing.agentTask;
  const recovered = await recoverAutomationRunMaterialization({ runId: run.id, userId: input.userId, workerId: input.workerId, executionRevision: input.executionRevision, authorizationRevision: run.authorizationRevision, taskId: task.id });
  if (recovered) return recovered;
  throw new Error("AUTOMATION_RUN_STALE");
}
/** Re-links an idempotently recovered task only under the exact current run claim. */
export async function recoverAutomationRunMaterialization(input: { runId: string; userId: string; workerId: string; executionRevision: number; taskId: string; authorizationRevision?: number }) {
  const linked = await prisma.automationRun.updateMany({
    where: { id: input.runId, claimOwner: input.workerId, executionRevision: input.executionRevision, authorizationRevision: input.authorizationRevision, status: RUNNING, leaseExpiresAt: { gt: new Date() }, agentTaskId: null, schedule: { userId: input.userId, enabled: true, authorizationState: "AUTHORIZED", authorizationRevision: input.authorizationRevision } },
    data: { agentTaskId: input.taskId, materializedBy: input.workerId, materializedExecutionRevision: input.executionRevision, startedAt: new Date() }
  });
  if (linked.count === 1) return prisma.agentTask.findUniqueOrThrow({ where: { id: input.taskId } });
  return null;
}

/** Recovers tasks created before a dispatcher crashed before linking the run. */
export async function recoverOrphanedAutomationRuns(input: { limit?: number } = {}) {
  const now = new Date();
  const candidates = await prisma.automationRun.findMany({
    where: { status: RUNNING, agentTaskId: null, leaseExpiresAt: { lte: now } },
    include: { schedule: { select: { userId: true, enabled: true, authorizationState: true, authorizationRevision: true } } },
    orderBy: { updatedAt: "asc" },
    take: Math.max(1, Math.min(input.limit ?? 50, 100)),
  });
  let recovered = 0;
  for (const run of candidates) {
    const task = await prisma.agentTask.findFirst({ where: { userId: run.schedule.userId, idempotencyKey: `automation-run:${run.id}` }, select: { id: true } });
    if (!task) continue;
    const linked = await prisma.automationRun.updateMany({
      where: { id: run.id, status: RUNNING, agentTaskId: null, executionRevision: run.executionRevision, authorizationRevision: run.authorizationRevision, claimOwner: run.claimOwner, leaseExpiresAt: { lte: new Date() }, schedule: { enabled: true, authorizationState: "AUTHORIZED", authorizationRevision: run.schedule.authorizationRevision } },
      data: { agentTaskId: task.id, materializedBy: run.claimOwner, materializedExecutionRevision: run.executionRevision, startedAt: run.startedAt ?? new Date() },
    });
    recovered += linked.count;
  }
  return recovered;
}

export async function completeAutomationRun(input: { runId: string; workerId: string; executionRevision: number; status: Exclude<AutomationRunStatus, "PENDING" | "RUNNING">; error?: string }) {
  return prisma.automationRun.updateMany({ where: { id: input.runId, claimOwner: input.workerId, executionRevision: input.executionRevision, status: RUNNING, leaseExpiresAt: { gt: new Date() } }, data: { status: input.status, completedAt: new Date(), lastError: input.error?.slice(0, 4000) ?? null, leaseExpiresAt: null } });
}

/** Atomically schedules a bounded retry; ambiguous/non-retryable outcomes must not call this. */
export async function retryAutomationRun(input: { runId: string; workerId: string; executionRevision: number; error: string; retryable: boolean; uncertain?: boolean; persistTerminal?: boolean }) {
  if (!input.retryable || input.uncertain) {
    const status = input.uncertain ? "BLOCKED" : "FAILED";
    if (input.persistTerminal === false) return { retried: false, terminal: true, reason: input.uncertain ? "UNCERTAIN_OUTCOME" : "NON_RETRYABLE" };
    const terminal = await prisma.automationRun.updateMany({
      where: { id: input.runId, claimOwner: input.workerId, executionRevision: input.executionRevision, status: RUNNING, leaseExpiresAt: { gt: new Date() } },
      data: { status, completedAt: new Date(), lastError: input.error.slice(0, 4000), leaseExpiresAt: null, claimOwner: null },
    });
    return { retried: false, terminal: terminal.count === 1, reason: input.uncertain ? "UNCERTAIN_OUTCOME" : "NON_RETRYABLE" };
  }
  const now = new Date();
  const run = await prisma.automationRun.findFirst({ where: { id: input.runId, claimOwner: input.workerId, executionRevision: input.executionRevision, status: RUNNING, leaseExpiresAt: { gt: now } }, select: { attempts: true } });
  if (!run) return { retried: false, terminal: false, reason: "STALE_WORKER" };
  if (run.attempts >= MAX_AUTOMATION_RUN_ATTEMPTS) {
    const terminal = await prisma.automationRun.updateMany({ where: { id: input.runId, claimOwner: input.workerId, executionRevision: input.executionRevision, status: RUNNING, leaseExpiresAt: { gt: new Date() } }, data: { status: "FAILED", completedAt: new Date(), lastError: input.error.slice(0, 4000), leaseExpiresAt: null, claimOwner: null } });
    return { retried: false, terminal: terminal.count === 1, reason: "ATTEMPTS_EXHAUSTED" };
  }
  const nextAttemptAt = new Date(now.getTime() + automationRetryDelayMs(run.attempts));
  const updated = await prisma.automationRun.updateMany({ where: { id: input.runId, claimOwner: input.workerId, executionRevision: input.executionRevision, status: RUNNING, leaseExpiresAt: { gt: new Date() } }, data: { status: "PENDING", nextAttemptAt, lastError: input.error.slice(0, 4000), leaseExpiresAt: null, claimOwner: null } });
  return { retried: updated.count === 1, terminal: false, nextAttemptAt };
}

/** Reconciles the scheduled run linked to a canonical AgentTask terminal outcome. */
export async function reconcileAutomationRunForTask(input: { taskId: string; status: "COMPLETED" | "FAILED" | "BLOCKED"; error?: string }) {
  const run = await prisma.automationRun.findFirst({
    where: { agentTaskId: input.taskId },
    select: { id: true, status: true, claimOwner: true, executionRevision: true, materializedBy: true, materializedExecutionRevision: true }
  });
  if (!run) return false;
  if (run.status === input.status) return true;
  if (run.status !== "RUNNING" || !run.claimOwner || !run.materializedBy || run.materializedExecutionRevision === null) return false;
  if (run.claimOwner !== run.materializedBy || run.executionRevision !== run.materializedExecutionRevision) return false;
  const result = await completeAutomationRun({ runId: run.id, workerId: run.materializedBy, executionRevision: run.materializedExecutionRevision, status: input.status, error: input.error });
  return result.count === 1 || Boolean(await prisma.automationRun.findFirst({ where: { id: run.id, status: input.status, agentTaskId: input.taskId }, select: { id: true } }));
}

/** Explicit repair path for a terminal task whose original run lease was reclaimed. */
export async function repairAutomationRunForTerminalTask(taskId: string) {
  return prisma.$transaction(async tx => {
    const task = await tx.agentTask.findUnique({ where: { id: taskId }, select: { id: true, status: true, errorCode: true } });
    if (!task || !["COMPLETED", "FAILED", "BLOCKED", "CANCELLED"].includes(task.status)) return false;
    const status = task.status === "COMPLETED" ? "COMPLETED" : task.status === "BLOCKED" ? "BLOCKED" : "FAILED";
    const result = await tx.automationRun.updateMany({
      // Repair is only allowed after the current run lease is gone. An active
      // original worker must win its own terminal transition.
      where: { agentTaskId: task.id, status: "RUNNING", claimOwner: { not: null }, executionRevision: { gt: 0 }, OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: new Date() } }] },
      data: { status, completedAt: new Date(), lastError: task.errorCode ?? null, leaseExpiresAt: null }
    });
    return result.count === 1 || Boolean(await tx.automationRun.findFirst({ where: { agentTaskId: task.id, status }, select: { id: true } }));
  }, AUTOMATION_TRANSACTION_OPTIONS);
}

export async function blockAutomationRun(input: { runId: string; scheduleRevision: number; error: string }) {
  return prisma.automationRun.updateMany({ where: { id: input.runId, status: "PENDING", schedule: { revision: input.scheduleRevision } }, data: { status: "BLOCKED", completedAt: new Date(), lastError: input.error.slice(0, 4000) } });
}

export type ScheduledPlanFactory = (input: { scheduleId: string; scheduleRevision: number; userId: string; objective: string }) => Promise<unknown>;

export async function dispatchDueAutomationRuns(input: { now?: Date; workerId: string; limit?: number; scheduleIds?: readonly string[]; buildPlan: ScheduledPlanFactory; availableTools?: readonly string[] }) {
  await recoverOrphanedAutomationRuns({ limit: input.limit });
  const now = input.now ?? new Date();
  const schedules = await prisma.automationSchedule.findMany({ where: { enabled: true, authorizationState: "AUTHORIZED", objective: { not: "" }, ...(input.scheduleIds ? { id: { in: [...input.scheduleIds] } } : {}) }, orderBy: { createdAt: "asc" }, take: Math.max(1, Math.min(input.limit ?? 50, 100)) });
  let discovered = 0; let claimed = 0;
  for (const schedule of schedules) {
    if (!isValidCronExpression(schedule.schedule) || !isCronOccurrence(schedule.schedule, now, schedule.timezone)) continue;
    const key = occurrenceKey(schedule.id, now, schedule.timezone);
    const run = await ensureAutomationRun({ scheduleId: schedule.id, occurrenceKey: key, occurrenceAt: now, authorizationRevision: schedule.authorizationRevision });
    discovered++;
    if (run.status !== "PENDING") continue;
    let rawPlan: unknown;
    try {
      rawPlan = await input.buildPlan({ scheduleId: schedule.id, scheduleRevision: schedule.revision, userId: schedule.userId, objective: schedule.objective });
      const validated = validatePlan(rawPlan, input.availableTools);
      if (!validated.valid) { await blockAutomationRun({ runId: run.id, scheduleRevision: schedule.revision, error: validated.errors.join("; ") }); continue; }
      rawPlan = validated.plan;
    } catch (error) {
      await blockAutomationRun({ runId: run.id, scheduleRevision: schedule.revision, error: error instanceof Error ? error.message : "Scheduled planning failed" });
      continue;
    }
    const claim = await claimAutomationRun({ runId: run.id, userId: schedule.userId, workerId: input.workerId, scheduleRevision: schedule.revision, authorizationRevision: schedule.authorizationRevision });
    if (!claim) continue;
    claimed++;
    try {
      await materializeAutomationRun({ runId: run.id, userId: schedule.userId, workerId: input.workerId, executionRevision: claim.executionRevision, plan: rawPlan, availableTools: input.availableTools });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Scheduled task materialization failed";
      const permanent = /SCHEDULE_AUTHORIZATION_REVOKED|SCHEDULE_TOOL_|SCHEDULE_PLAN_|SCHEDULE_OBJECTIVE_REQUIRED|APPROVAL_/i.test(message);
      if (permanent) await completeAutomationRun({ runId: run.id, workerId: input.workerId, executionRevision: claim.executionRevision, status: "BLOCKED", error: message });
      else await retryAutomationRun({ runId: run.id, workerId: input.workerId, executionRevision: claim.executionRevision, retryable: true, error: message });
    }
  }
  return { discovered, claimed };
}

/** Creates one explicitly requested occurrence without pretending it is a cron tick. */
export async function runAutomationNow(input: { scheduleId: string; userId: string; workerId: string; buildPlan: ScheduledPlanFactory; availableTools?: readonly string[] }) {
  const schedule = await prisma.automationSchedule.findFirst({ where: { id: input.scheduleId, userId: input.userId, enabled: true, authorizationState: "AUTHORIZED", objective: { not: "" } } });
  if (!schedule) throw new Error("SCHEDULE_NOT_FOUND_OR_NOT_AUTHORIZED");
  const now = new Date();
  const run = await ensureAutomationRun({ scheduleId: schedule.id, occurrenceKey: `manual:${crypto.randomUUID()}`, occurrenceAt: now, authorizationRevision: schedule.authorizationRevision });
  let plan = await input.buildPlan({ scheduleId: schedule.id, scheduleRevision: schedule.revision, userId: schedule.userId, objective: schedule.objective });
  const validated = validatePlan(plan, input.availableTools);
  if (!validated.valid) {
    await blockAutomationRun({ runId: run.id, scheduleRevision: schedule.revision, error: validated.errors.join("; ") });
    throw new Error(`SCHEDULE_PLAN_INVALID: ${validated.errors.join("; ")}`);
  }
  plan = validated.plan;
  const claim = await claimAutomationRun({ runId: run.id, userId: schedule.userId, workerId: input.workerId, scheduleRevision: schedule.revision, authorizationRevision: schedule.authorizationRevision });
  if (!claim) throw new Error("AUTOMATION_RUN_CLAIM_FAILED");
  const task = await materializeAutomationRun({ runId: run.id, userId: schedule.userId, workerId: input.workerId, executionRevision: claim.executionRevision, plan, availableTools: input.availableTools });
  return { runId: run.id, taskId: task.id };
}
