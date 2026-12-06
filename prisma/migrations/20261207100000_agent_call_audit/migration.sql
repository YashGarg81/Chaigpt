CREATE TABLE "AgentLLMCall" (
  "id" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "model" TEXT,
  "status" TEXT NOT NULL,
  "inputTokens" INTEGER,
  "outputTokens" INTEGER,
  "totalTokens" INTEGER,
  "costUsd" DOUBLE PRECISION,
  "latencyMs" INTEGER,
  "requestId" TEXT,
  "errorCode" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AgentLLMCall_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AgentToolCall" (
  "id" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "stepId" TEXT,
  "toolName" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "argsJson" TEXT,
  "outputJson" TEXT,
  "durationMs" INTEGER,
  "approvedByUserId" TEXT,
  "approvalId" TEXT,
  "sideEffectUncertain" BOOLEAN NOT NULL DEFAULT false,
  "errorCode" TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AgentToolCall_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AgentToolCall_taskId_idempotencyKey_key" ON "AgentToolCall"("taskId", "idempotencyKey");
CREATE INDEX "AgentLLMCall_taskId_createdAt_idx" ON "AgentLLMCall"("taskId", "createdAt");
CREATE INDEX "AgentLLMCall_taskId_role_idx" ON "AgentLLMCall"("taskId", "role");
CREATE INDEX "AgentToolCall_taskId_createdAt_idx" ON "AgentToolCall"("taskId", "createdAt");
CREATE INDEX "AgentToolCall_taskId_status_idx" ON "AgentToolCall"("taskId", "status");
ALTER TABLE "AgentLLMCall" ADD CONSTRAINT "AgentLLMCall_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AgentTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentToolCall" ADD CONSTRAINT "AgentToolCall_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AgentTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentToolCall" ADD CONSTRAINT "AgentToolCall_stepId_fkey" FOREIGN KEY ("stepId") REFERENCES "AgentStep"("id") ON DELETE SET NULL ON UPDATE CASCADE;
