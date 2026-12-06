import { prisma } from "@/lib/db";

export interface AutomationRule {
  id: string;
  userId: string;
  name: string;
  schedule: string;
  timezone: string;
  enabled: boolean;
  authorizationState?: "AUTHORIZED" | "REVOKED";
  authorizationRevision?: number;
  lastRunKey?: string | null;
  objective?: string;
  agent?: string;
  model?: string | null;
  outputMode?: string;
  targetConversationId?: string | null;
  nextRunAt?: Date | null;
  lastRunAt?: Date | null;
  lastRunStatus?: string | null;
}

export function isValidIanaTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function isValidCronExpression(expression: string): boolean {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const ranges = [
    [0, 59],
    [0, 23],
    [1, 31],
    [1, 12],
    [0, 7],
  ] as const;

  return fields.every((field, index) => {
    const [minimum, maximum] = ranges[index];
    if (!field || /[^0-9*,/-]/.test(field)) return false;

    return field.split(",").every((part) => {
      if (!part) return false;
      const [base, stepText, ...extra] = part.split("/");
      if (extra.length > 0) return false;
      if (stepText !== undefined && (!/^\d+$/.test(stepText) || Number(stepText) < 1)) return false;

      if (base === "*") return true;
      if (base.includes("-")) {
        const [startText, endText, ...rangeExtra] = base.split("-");
        if (rangeExtra.length > 0 || !/^\d+$/.test(startText) || !/^\d+$/.test(endText)) return false;
        const start = Number(startText);
        const end = Number(endText);
        return start >= minimum && end <= maximum && start <= end;
      }

      if (!/^\d+$/.test(base)) return false;
      const value = Number(base);
      return value >= minimum && value <= maximum;
    });
  });
}

/** 7.8: Creates a user-scoped automation rule with IANA timezone validation. */
export function createAutomationRule(input: {
  userId: string;
  name: string;
  schedule: string;
  timezone: string;
  objective?: string;
  agent?: string;
  model?: string;
  outputMode?: string;
  targetConversationId?: string;
}): AutomationRule {
  if (!isValidIanaTimezone(input.timezone)) {
    throw new Error("Invalid IANA timezone");
  }
  if (!isValidCronExpression(input.schedule)) {
    throw new Error("Invalid cron syntax");
  }
  return {
    id: crypto.randomUUID(),
    userId: input.userId,
    name: input.name.trim().slice(0, 120),
    schedule: input.schedule.trim().slice(0, 60),
    timezone: input.timezone,
    objective: input.objective?.trim().slice(0, 10_000) ?? "",
    enabled: true,
    lastRunKey: null,
  };
}

/** Pauses or resumes a user-owned automation rule. */
export function toggleAutomationRule(
  rule: AutomationRule,
  userId: string,
  enabled: boolean
): AutomationRule {
  if (rule.userId !== userId) {
    throw new Error("Unauthorized automation access");
  }
  return { ...rule, enabled };
}

/** Persists a new user-scoped automation schedule in PostgreSQL. */
export async function createAutomationRuleDb(input: {
  userId: string;
  name: string;
  schedule: string;
  timezone: string;
  objective?: string;
  agent?: string; model?: string; outputMode?: string; targetConversationId?: string;
}): Promise<AutomationRule> {
  const draft = createAutomationRule(input);
  const row = await prisma.automationSchedule.create({
    data: {
      id: draft.id,
      userId: draft.userId,
      name: draft.name,
      schedule: draft.schedule,
      timezone: draft.timezone,
      objective: draft.objective ?? "",
      agent: input.agent ?? "scheduled-agent", model: input.model, outputMode: input.outputMode ?? "new_chat", targetConversationId: input.targetConversationId,
      enabled: draft.enabled,
      authorizationState: "AUTHORIZED",
      authorizationRevision: 0,
      lastRunKey: draft.lastRunKey ?? null,
    },
  });
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    schedule: row.schedule,
    timezone: row.timezone,
    enabled: row.enabled,
    authorizationState: row.authorizationState as "AUTHORIZED" | "REVOKED",
    authorizationRevision: row.authorizationRevision,
    lastRunKey: row.lastRunKey,
    objective: row.objective,
    agent: row.agent, model: row.model, outputMode: row.outputMode, targetConversationId: row.targetConversationId, nextRunAt: row.nextRunAt, lastRunAt: row.lastRunAt, lastRunStatus: row.lastRunStatus,
  };
}

/** Lists persisted automation schedules for a user. */
export async function listAutomationRulesDb(userId: string): Promise<AutomationRule[]> {
  const rows = await prisma.automationSchedule.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    name: row.name,
    schedule: row.schedule,
    timezone: row.timezone,
    enabled: row.enabled,
    authorizationState: row.authorizationState as "AUTHORIZED" | "REVOKED",
    authorizationRevision: row.authorizationRevision,
    lastRunKey: row.lastRunKey,
    objective: row.objective,
    agent: row.agent, model: row.model, outputMode: row.outputMode, targetConversationId: row.targetConversationId, nextRunAt: row.nextRunAt, lastRunAt: row.lastRunAt, lastRunStatus: row.lastRunStatus,
  }));
}

/** Pauses or resumes a user-owned persisted automation schedule. */
export async function toggleAutomationRuleDb(
  userId: string,
  scheduleId: string,
  enabled: boolean
): Promise<AutomationRule | null> {
  const existing = await prisma.automationSchedule.findFirst({
    where: { id: scheduleId, userId },
  });
  if (!existing) return null;
  const updated = await prisma.automationSchedule.update({
    where: { id: existing.id },
    data: { enabled },
  });
  return {
    id: updated.id,
    userId: updated.userId,
    name: updated.name,
    schedule: updated.schedule,
    timezone: updated.timezone,
    enabled: updated.enabled,
    authorizationState: updated.authorizationState as "AUTHORIZED" | "REVOKED",
    authorizationRevision: updated.authorizationRevision,
    lastRunKey: updated.lastRunKey,
    objective: updated.objective,
  };
}

export async function updateAutomationRuleDb(input: {
  userId: string;
  id: string;
  name: string;
  schedule: string;
  timezone: string;
  objective?: string;
  agent?: string;
  model?: string;
  outputMode?: string;
  targetConversationId?: string;
}): Promise<AutomationRule | null> {
  if (!isValidIanaTimezone(input.timezone)) {
    throw new Error("Invalid IANA timezone");
  }
  if (!isValidCronExpression(input.schedule)) {
    throw new Error("Invalid cron syntax");
  }

  const existing = await prisma.automationSchedule.findFirst({
    where: { id: input.id, userId: input.userId },
  });
  if (!existing) return null;

  const updated = await prisma.automationSchedule.update({
    where: { id: existing.id },
    data: {
      name: input.name.trim().slice(0, 120),
      schedule: input.schedule.trim().slice(0, 60),
      timezone: input.timezone,
      ...(input.objective === undefined ? {} : { objective: input.objective.trim().slice(0, 10_000) }),
      ...(input.agent === undefined ? {} : { agent: input.agent }), ...(input.model === undefined ? {} : { model: input.model }), ...(input.outputMode === undefined ? {} : { outputMode: input.outputMode }), ...(input.targetConversationId === undefined ? {} : { targetConversationId: input.targetConversationId }),
      revision: { increment: 1 },
    },
  });
  return {
    id: updated.id,
    userId: updated.userId,
    name: updated.name,
    schedule: updated.schedule,
    timezone: updated.timezone,
    enabled: updated.enabled,
    authorizationState: updated.authorizationState as "AUTHORIZED" | "REVOKED",
    authorizationRevision: updated.authorizationRevision,
    lastRunKey: updated.lastRunKey,
    objective: updated.objective,
    agent: updated.agent, model: updated.model, outputMode: updated.outputMode, targetConversationId: updated.targetConversationId, nextRunAt: updated.nextRunAt, lastRunAt: updated.lastRunAt, lastRunStatus: updated.lastRunStatus,
  };
}

/** Atomically changes durable schedule authorization; only the owner may do so. */
export async function setAutomationAuthorizationDb(
  userId: string,
  scheduleId: string,
  state: "AUTHORIZED" | "REVOKED"
): Promise<AutomationRule | null> {
  const updated = await prisma.automationSchedule.updateMany({
    where: { id: scheduleId, userId },
    data: {
      authorizationState: state,
      authorizationRevision: { increment: 1 },
      authorizationChangedAt: new Date(),
      authorizationChangedBy: userId,
    },
  });
  if (updated.count !== 1) return null;
  const row = await prisma.automationSchedule.findUniqueOrThrow({ where: { id: scheduleId } });
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    schedule: row.schedule,
    timezone: row.timezone,
    enabled: row.enabled,
    authorizationState: row.authorizationState as "AUTHORIZED" | "REVOKED",
    authorizationRevision: row.authorizationRevision,
    lastRunKey: row.lastRunKey,
    objective: row.objective,
  };
}
