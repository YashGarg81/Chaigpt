ALTER TABLE "AutomationSchedule"
  ADD COLUMN "authorizationState" TEXT NOT NULL DEFAULT 'AUTHORIZED',
  ADD COLUMN "authorizationRevision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "authorizationChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "authorizationChangedBy" TEXT;

ALTER TABLE "AutomationRun"
  ADD COLUMN "authorizationRevision" INTEGER NOT NULL DEFAULT 0;
