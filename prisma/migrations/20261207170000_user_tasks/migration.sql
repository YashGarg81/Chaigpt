CREATE TABLE "UserTask" ("id" TEXT NOT NULL, "userId" TEXT NOT NULL, "folderId" TEXT, "parentId" TEXT, "title" TEXT NOT NULL, "description" TEXT, "status" TEXT NOT NULL DEFAULT 'todo', "priority" INTEGER NOT NULL DEFAULT 3, "dueAt" TIMESTAMP(3), "timezone" TEXT, "labels" JSONB NOT NULL, "sourceRefs" JSONB NOT NULL, "recurrence" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, "completedAt" TIMESTAMP(3), CONSTRAINT "UserTask_pkey" PRIMARY KEY ("id"));
CREATE INDEX "UserTask_userId_folderId_status_dueAt_idx" ON "UserTask"("userId", "folderId", "status", "dueAt");
CREATE INDEX "UserTask_userId_updatedAt_idx" ON "UserTask"("userId", "updatedAt");
ALTER TABLE "UserTask" ADD CONSTRAINT "UserTask_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserTask" ADD CONSTRAINT "UserTask_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "ConversationFolder"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "UserTask" ADD CONSTRAINT "UserTask_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "UserTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;
