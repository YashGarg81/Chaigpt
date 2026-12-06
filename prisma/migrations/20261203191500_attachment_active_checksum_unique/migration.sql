-- Soft-delete any pre-existing duplicate active attachments (keeping the newest row)
UPDATE "Attachment" a
SET "deletedAt" = NOW()
FROM (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY "ownerId", "conversationId", "checksum"
           ORDER BY "createdAt" DESC, id DESC
         ) AS rn
  FROM "Attachment"
  WHERE "deletedAt" IS NULL
) ranked
WHERE a.id = ranked.id AND ranked.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS "Attachment_owner_conv_checksum_active_key"
ON "Attachment" ("ownerId", "conversationId", "checksum")
WHERE "deletedAt" IS NULL;
