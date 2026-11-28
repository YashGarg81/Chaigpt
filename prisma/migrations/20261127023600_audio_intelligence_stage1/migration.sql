-- CreateTable
CREATE TABLE "AudioRecording" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "originalFilename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "durationSeconds" INTEGER,
    "detectedLanguage" TEXT,
    "processingStatus" TEXT NOT NULL DEFAULT 'UPLOADED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AudioRecording_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AudioTranscript" (
    "id" TEXT NOT NULL,
    "recordingId" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "transcriptText" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL DEFAULT 'PROVIDER',
    "isOriginal" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AudioTranscript_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AudioTranscriptSegment" (
    "id" TEXT NOT NULL,
    "transcriptId" TEXT NOT NULL,
    "speakerLabel" TEXT,
    "startTime" DOUBLE PRECISION NOT NULL,
    "endTime" DOUBLE PRECISION NOT NULL,
    "text" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,

    CONSTRAINT "AudioTranscriptSegment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AudioTranslation" (
    "id" TEXT NOT NULL,
    "recordingId" TEXT NOT NULL,
    "sourceTranscriptId" TEXT NOT NULL,
    "targetLanguage" TEXT NOT NULL,
    "translatedText" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AudioTranslation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AudioAnalysis" (
    "id" TEXT NOT NULL,
    "recordingId" TEXT NOT NULL,
    "analysisType" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AudioAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AudioProcessingJob" (
    "id" TEXT NOT NULL,
    "recordingId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "errorCode" TEXT,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AudioProcessingJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AudioRecording_storageKey_key" ON "AudioRecording"("storageKey");
CREATE INDEX "AudioRecording_userId_createdAt_idx" ON "AudioRecording"("userId", "createdAt");
CREATE INDEX "AudioTranscript_recordingId_isOriginal_idx" ON "AudioTranscript"("recordingId", "isOriginal");
CREATE INDEX "AudioTranscriptSegment_transcriptId_sequence_idx" ON "AudioTranscriptSegment"("transcriptId", "sequence");
CREATE INDEX "AudioTranslation_recordingId_targetLanguage_idx" ON "AudioTranslation"("recordingId", "targetLanguage");
CREATE INDEX "AudioAnalysis_recordingId_analysisType_idx" ON "AudioAnalysis"("recordingId", "analysisType");
CREATE INDEX "AudioProcessingJob_recordingId_status_idx" ON "AudioProcessingJob"("recordingId", "status");

-- AddForeignKey
ALTER TABLE "AudioRecording" ADD CONSTRAINT "AudioRecording_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AudioTranscript" ADD CONSTRAINT "AudioTranscript_recordingId_fkey" FOREIGN KEY ("recordingId") REFERENCES "AudioRecording"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AudioTranscriptSegment" ADD CONSTRAINT "AudioTranscriptSegment_transcriptId_fkey" FOREIGN KEY ("transcriptId") REFERENCES "AudioTranscript"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AudioTranslation" ADD CONSTRAINT "AudioTranslation_recordingId_fkey" FOREIGN KEY ("recordingId") REFERENCES "AudioRecording"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AudioAnalysis" ADD CONSTRAINT "AudioAnalysis_recordingId_fkey" FOREIGN KEY ("recordingId") REFERENCES "AudioRecording"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AudioProcessingJob" ADD CONSTRAINT "AudioProcessingJob_recordingId_fkey" FOREIGN KEY ("recordingId") REFERENCES "AudioRecording"("id") ON DELETE CASCADE ON UPDATE CASCADE;
