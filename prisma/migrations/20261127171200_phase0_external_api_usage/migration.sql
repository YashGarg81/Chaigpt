-- CreateTable
CREATE TABLE "ExternalApiUsage" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "conversationId" TEXT,
    "requestId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "httpStatus" INTEGER,
    "latencyMs" INTEGER,
    "usageUnits" INTEGER NOT NULL DEFAULT 1,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION,
    "costStatus" TEXT NOT NULL DEFAULT 'UNAVAILABLE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalApiUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExternalApiUsage_userId_createdAt_idx" ON "ExternalApiUsage"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ExternalApiUsage_provider_createdAt_idx" ON "ExternalApiUsage"("provider", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalApiUsage_requestId_provider_operation_key" ON "ExternalApiUsage"("requestId", "provider", "operation");
