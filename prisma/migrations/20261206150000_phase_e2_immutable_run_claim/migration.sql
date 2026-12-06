-- Phase E2 immutable materialization claim fencing (additive; preserves existing rows)
ALTER TABLE "AutomationRun" ADD COLUMN "materializedBy" TEXT;
ALTER TABLE "AutomationRun" ADD COLUMN "materializedExecutionRevision" INTEGER;
