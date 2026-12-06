-- CreateEnum
CREATE TYPE "ImageGenerationKind" AS ENUM ('TEXT_TO_IMAGE', 'IMAGE_EDIT', 'BACKGROUND_EDIT', 'VARIATION');

-- CreateEnum
CREATE TYPE "ImageGenerationStatus" AS ENUM ('QUEUED', 'PROCESSING', 'SUCCEEDED', 'PARTIAL', 'FAILED', 'DELETED');

-- CreateEnum
CREATE TYPE "ImageGenerationOutputStatus" AS ENUM ('PENDING', 'READY', 'FAILED', 'DELETED');

-- CreateTable
CREATE TABLE "ImageGeneration" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "ImageGenerationKind" NOT NULL,
    "status" "ImageGenerationStatus" NOT NULL DEFAULT 'PROCESSING',
    "prompt" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "quality" TEXT NOT NULL,
    "outputFormat" TEXT NOT NULL,
    "background" TEXT NOT NULL,
    "variationCount" INTEGER NOT NULL,
    "settingsJson" JSONB NOT NULL,
    "sourceAttachmentId" TEXT,
    "sourceStorageKey" TEXT,
    "providerRequestId" TEXT,
    "errorCode" TEXT,
    "groupId" TEXT,
    "parentId" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ImageGeneration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImageGenerationOutput" (
    "id" TEXT NOT NULL,
    "generationId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "checksum" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "status" "ImageGenerationOutputStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ImageGenerationOutput_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ImageGenerationOutput_storageKey_key" ON "ImageGenerationOutput"("storageKey");
CREATE INDEX "ImageGeneration_userId_deletedAt_createdAt_idx" ON "ImageGeneration"("userId", "deletedAt", "createdAt");
CREATE INDEX "ImageGeneration_userId_status_createdAt_idx" ON "ImageGeneration"("userId", "status", "createdAt");
CREATE INDEX "ImageGeneration_groupId_createdAt_idx" ON "ImageGeneration"("groupId", "createdAt");
CREATE INDEX "ImageGeneration_parentId_idx" ON "ImageGeneration"("parentId");
CREATE INDEX "ImageGenerationOutput_generationId_position_idx" ON "ImageGenerationOutput"("generationId", "position");
CREATE INDEX "ImageGenerationOutput_ownerId_deletedAt_createdAt_idx" ON "ImageGenerationOutput"("ownerId", "deletedAt", "createdAt");

-- AddForeignKey
ALTER TABLE "ImageGeneration" ADD CONSTRAINT "ImageGeneration_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ImageGeneration" ADD CONSTRAINT "ImageGeneration_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "ImageGeneration"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ImageGenerationOutput" ADD CONSTRAINT "ImageGenerationOutput_generationId_fkey" FOREIGN KEY ("generationId") REFERENCES "ImageGeneration"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ImageGenerationOutput" ADD CONSTRAINT "ImageGenerationOutput_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
