ALTER TABLE "ConversationShare"
  ADD COLUMN "encryptedToken" TEXT,
  ADD COLUMN "tokenIv" TEXT,
  ADD COLUMN "tokenAuthTag" TEXT,
  ADD COLUMN "tokenKeyVersion" INTEGER;

