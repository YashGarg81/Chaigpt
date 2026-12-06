-- Phase E1 durable automation occurrence tracking (additive; preserves existing schedules)
ALTER TABLE "AutomationSchedule" ADD COLUMN "objective" TEXT NOT NULL DEFAULT '';
ALTER TABLE "AutomationSchedule" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "AutomationRun" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "occurrenceKey" TEXT NOT NULL,
    "occurrenceAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "claimOwner" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "executionRevision" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "lastError" TEXT,
    "claimedAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "agentTaskId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AutomationRun_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AutomationRun_agentTaskId_key" ON "AutomationRun"("agentTaskId");
CREATE UNIQUE INDEX "AutomationRun_scheduleId_occurrenceKey_key" ON "AutomationRun"("scheduleId", "occurrenceKey");
CREATE INDEX "AutomationRun_status_nextAttemptAt_leaseExpiresAt_idx" ON "AutomationRun"("status", "nextAttemptAt", "leaseExpiresAt");
CREATE INDEX "AutomationRun_scheduleId_occurrenceAt_idx" ON "AutomationRun"("scheduleId", "occurrenceAt");

ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "AutomationSchedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_agentTaskId_fkey" FOREIGN KEY ("agentTaskId") REFERENCES "AgentTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;
