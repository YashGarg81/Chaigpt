import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { prisma } from "../lib/db";
import { createAutomationRule, isValidCronExpression, isValidIanaTimezone } from "../features/automation/scheduler/automation-manager";
import { dispatchDueAutomationRuns, ensureAutomationRun, isCronOccurrence, occurrenceKey } from "../features/automation/scheduler/automation-runs";

const enabled = process.env.AUTONOMOUS_AGENTS_QA_DB === "1";
const userId = `f2-qa-${crypto.randomUUID()}`;
const scheduleIds: string[] = [];

describe.skipIf(!enabled)("F2 timezone, DST and occurrence contract", () => {
  beforeAll(async () => {
    await prisma.user.create({ data: { id: userId, clerkId: `clerk-${userId}` } });
  }, 120_000);

  afterAll(async () => {
    if (scheduleIds.length) await prisma.automationRun.deleteMany({ where: { scheduleId: { in: scheduleIds } } });
    if (scheduleIds.length) await prisma.automationSchedule.deleteMany({ where: { id: { in: scheduleIds }, userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  }, 120_000);

  test("validates IANA zones and rejects invalid zones", () => {
    expect(isValidIanaTimezone("Asia/Kolkata")).toBe(true);
    expect(isValidIanaTimezone("Not/A_Timezone")).toBe(false);
    expect(() => createAutomationRule({ userId, name: "bad", schedule: "* * * * *", timezone: "Not/A_Timezone" })).toThrow("Invalid IANA timezone");
  });

  test("validates five-field cron syntax", () => {
    expect(isValidCronExpression("0 9 * * 1-5")).toBe(true);
    expect(isValidCronExpression("0 9 * *")).toBe(false);
    expect(isValidCronExpression("60 9 * * *")).toBe(false);
    expect(isValidCronExpression("0 9 * * MON")).toBe(false);
  });

  test("matches the schedule in the requested IANA timezone", () => {
    expect(isCronOccurrence("0 9 * * *", new Date("2025-01-01T09:00:00Z"), "UTC")).toBe(true);
    expect(isCronOccurrence("0 9 * * *", new Date("2025-01-01T09:00:00Z"), "Asia/Kolkata")).toBe(false);
    expect(isCronOccurrence("0 4 * * *", new Date("2025-01-01T09:00:00Z"), "America/New_York")).toBe(true);
  });

  test("deduplicates DST fall-back repeated local time", () => {
    const first = occurrenceKey("f2-dst", new Date("2024-11-03T05:30:00Z"), "America/New_York");
    const second = occurrenceKey("f2-dst", new Date("2024-11-03T06:30:00Z"), "America/New_York");
    expect(first).toBe("f2-dst:2024-11-03T01:30");
    expect(second).toBe(first);
    expect(isCronOccurrence("30 1 * * *", new Date("2024-11-03T05:30:00Z"), "America/New_York")).toBe(true);
    expect(isCronOccurrence("30 1 * * *", new Date("2024-11-03T06:30:00Z"), "America/New_York")).toBe(true);
  });

  test("omits nonexistent spring-forward local time", () => {
    expect(isCronOccurrence("30 2 * * *", new Date("2024-03-10T07:30:00Z"), "America/New_York")).toBe(false);
    expect(isCronOccurrence("30 3 * * *", new Date("2024-03-10T07:30:00Z"), "America/New_York")).toBe(true);
  });

  test("keeps calendar boundaries deterministic", () => {
    expect(occurrenceKey("f2-boundary", new Date("2025-01-01T00:00:00Z"), "UTC")).toBe("f2-boundary:2025-01-01T00:00");
    expect(occurrenceKey("f2-leap", new Date("2024-02-29T23:59:00Z"), "UTC")).toBe("f2-leap:2024-02-29T23:59");
    expect(isCronOccurrence("59 23 29 2 *", new Date("2024-02-29T23:59:00Z"), "UTC")).toBe(true);
  });

  test("persists one occurrence identity under concurrent inserts", async () => {
    const schedule = await prisma.automationSchedule.create({ data: { userId, name: "f2-unique", schedule: "* * * * *", timezone: "UTC", objective: "f2" } });
    scheduleIds.push(schedule.id);
    const at = new Date("2025-01-01T00:00:00Z");
    const key = occurrenceKey(schedule.id, at, "UTC");
    const runs = await Promise.all(Array.from({ length: 6 }, () => ensureAutomationRun({ scheduleId: schedule.id, occurrenceKey: key, occurrenceAt: at })));
    expect(new Set(runs.map((run) => run.id)).size).toBe(1);
    expect(await prisma.automationRun.count({ where: { scheduleId: schedule.id, occurrenceKey: key } })).toBe(1);
  }, 120_000);

  test("skips missed and adjacent-minute occurrences without backfill", async () => {
    const schedule = await prisma.automationSchedule.create({ data: { userId, name: "f2-no-backfill", schedule: "30 9 * * *", timezone: "UTC", objective: "f2" } });
    scheduleIds.push(schedule.id);
    const buildPlan = async () => ({ version: 1, goal: "f2", constraints: [], limits: { maxSteps: 1, maxDurationMs: 10_000, maxReplans: 0, perStepTimeoutMs: 10_000, perToolTimeoutMs: 10_000, maxRetries: 0 }, steps: [] });
    for (const minute of [31, 32]) {
      await dispatchDueAutomationRuns({ now: new Date(`2025-01-01T09:${minute}:00Z`), workerId: `f2-no-backfill-${minute}`, scheduleIds: [schedule.id], buildPlan });
    }
    expect(await prisma.automationRun.count({ where: { scheduleId: schedule.id } })).toBe(0);
  }, 120_000);
});
