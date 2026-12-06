CREATE TABLE "SchedulerHeartbeat" ("id" TEXT NOT NULL, "workerId" TEXT NOT NULL, "state" TEXT NOT NULL, "lastTickAt" TIMESTAMP(3) NOT NULL, "activeClaims" INTEGER NOT NULL DEFAULT 0, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "SchedulerHeartbeat_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "SchedulerHeartbeat_workerId_key" ON "SchedulerHeartbeat"("workerId");
