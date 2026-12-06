-- Additive Phase B/C durable execution. NOT APPLIED to any configured database.
ALTER TABLE "AgentTask" ADD COLUMN "conversationId" TEXT;
ALTER TABLE "AgentTask" ADD COLUMN "idempotencyKey" TEXT;
ALTER TABLE "AgentTask" ADD COLUMN "maxSteps" INTEGER NOT NULL DEFAULT 50;
ALTER TABLE "AgentTask" ADD COLUMN "maxDurationMs" INTEGER NOT NULL DEFAULT 900000;
ALTER TABLE "AgentTask" ADD COLUMN "maxReplans" INTEGER NOT NULL DEFAULT 3;
ALTER TABLE "AgentTask" ADD COLUMN "replanCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentTask" ADD COLUMN "executionRevision" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentTask" ADD COLUMN "eventSequence" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentTask" ADD COLUMN "leaseToken" TEXT;
ALTER TABLE "AgentTask" ADD COLUMN "leaseOwner" TEXT;
ALTER TABLE "AgentTask" ADD COLUMN "leaseExpiresAt" TIMESTAMP(3);
ALTER TABLE "AgentTask" ADD COLUMN "cancelRequestedAt" TIMESTAMP(3);
ALTER TABLE "AgentTask" ADD COLUMN "pausedAt" TIMESTAMP(3);
ALTER TABLE "AgentTask" ADD COLUMN "startedAt" TIMESTAMP(3);
ALTER TABLE "AgentTask" ADD COLUMN "completedAt" TIMESTAMP(3);
ALTER TABLE "AgentTask" ADD COLUMN "checkpointJson" TEXT;
ALTER TABLE "AgentTask" ADD COLUMN "resultJson" TEXT;
ALTER TABLE "AgentTask" ADD COLUMN "errorCode" TEXT;
ALTER TABLE "AgentTask" ADD COLUMN "retainUntil" TIMESTAMP(3);
ALTER TABLE "AgentTask" ADD CONSTRAINT "AgentTask_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "AgentTask_userId_idempotencyKey_key" ON "AgentTask"("userId","idempotencyKey");
CREATE INDEX "AgentTask_conversationId_status_idx" ON "AgentTask"("conversationId","status");
CREATE INDEX "AgentTask_leaseExpiresAt_idx" ON "AgentTask"("leaseExpiresAt");
CREATE INDEX "AgentTask_retainUntil_idx" ON "AgentTask"("retainUntil");

CREATE TABLE "AgentStep" (
 "id" TEXT NOT NULL PRIMARY KEY, "taskId" TEXT NOT NULL, "order" INTEGER NOT NULL,
 "title" TEXT NOT NULL, "description" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'pending',
 "dependsOnStepIds" TEXT NOT NULL DEFAULT '[]', "expectedOutput" TEXT, "requiredTools" TEXT NOT NULL DEFAULT '[]',
 "approvalRequired" BOOLEAN NOT NULL DEFAULT false, "successCriteria" TEXT NOT NULL DEFAULT '[]',
 "attempt" INTEGER NOT NULL DEFAULT 0, "maxAttempts" INTEGER NOT NULL DEFAULT 1, "idempotencyKey" TEXT NOT NULL,
 "inputJson" TEXT, "outputJson" TEXT, "checkpointJson" TEXT, "errorCode" TEXT,
 "startedAt" TIMESTAMP(3), "completedAt" TIMESTAMP(3), "retainUntil" TIMESTAMP(3),
 CONSTRAINT "AgentStep_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AgentTask"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AgentStep_taskId_order_key" ON "AgentStep"("taskId","order");
CREATE UNIQUE INDEX "AgentStep_taskId_idempotencyKey_key" ON "AgentStep"("taskId","idempotencyKey");
CREATE INDEX "AgentStep_taskId_status_order_idx" ON "AgentStep"("taskId","status","order");
CREATE INDEX "AgentStep_retainUntil_idx" ON "AgentStep"("retainUntil");

CREATE TABLE "AgentApproval" (
 "id" TEXT NOT NULL PRIMARY KEY, "taskId" TEXT NOT NULL, "stepId" TEXT,
 "requestedByUserId" TEXT NOT NULL, "approverUserId" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'pending',
 "toolName" TEXT NOT NULL, "actionType" TEXT NOT NULL, "target" TEXT, "actionJson" TEXT NOT NULL,
 "actionSha256" TEXT NOT NULL, "parameterVersion" INTEGER NOT NULL DEFAULT 1, "idempotencyKey" TEXT NOT NULL,
 "expiresAt" TIMESTAMP(3) NOT NULL, "resolvedAt" TIMESTAMP(3), "resolvedByUserId" TEXT, "rejectionReason" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "retainUntil" TIMESTAMP(3),
 CONSTRAINT "AgentApproval_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AgentTask"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 CONSTRAINT "AgentApproval_stepId_fkey" FOREIGN KEY ("stepId") REFERENCES "AgentStep"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AgentApproval_taskId_idempotencyKey_key" ON "AgentApproval"("taskId","idempotencyKey");
CREATE INDEX "AgentApproval_approverUserId_status_expiresAt_idx" ON "AgentApproval"("approverUserId","status","expiresAt");
CREATE INDEX "AgentApproval_taskId_stepId_status_idx" ON "AgentApproval"("taskId","stepId","status");
CREATE INDEX "AgentApproval_retainUntil_idx" ON "AgentApproval"("retainUntil");

CREATE TABLE "AgentTaskEvent" (
 "id" TEXT NOT NULL PRIMARY KEY, "taskId" TEXT NOT NULL, "conversationId" TEXT, "stepId" TEXT,
 "sequence" INTEGER NOT NULL, "type" TEXT NOT NULL, "actorUserId" TEXT, "payload" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "retainUntil" TIMESTAMP(3), "idempotencyKey" TEXT NOT NULL,
 CONSTRAINT "AgentTaskEvent_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AgentTask"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AgentTaskEvent_taskId_sequence_key" ON "AgentTaskEvent"("taskId","sequence");
CREATE UNIQUE INDEX "AgentTaskEvent_taskId_idempotencyKey_key" ON "AgentTaskEvent"("taskId","idempotencyKey");
CREATE INDEX "AgentTaskEvent_taskId_sequence_idx" ON "AgentTaskEvent"("taskId","sequence");
CREATE INDEX "AgentTaskEvent_conversationId_sequence_idx" ON "AgentTaskEvent"("conversationId","sequence");
CREATE INDEX "AgentTaskEvent_taskId_type_sequence_idx" ON "AgentTaskEvent"("taskId","type","sequence");
CREATE INDEX "AgentTaskEvent_retainUntil_idx" ON "AgentTaskEvent"("retainUntil");
