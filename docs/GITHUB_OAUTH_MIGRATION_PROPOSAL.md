# Per-User GitHub OAuth — Migration Proposal (Approval Required)

## Proposed Prisma Model
```prisma
model IntegrationCredential {
  id                    String    @id @default(cuid())
  userId                String
  provider              String
  encryptedAccessToken  String    @db.Text
  encryptedRefreshToken String?   @db.Text
  iv                    String
  authTag               String
  keyVersion            Int       @default(1)
  scopes                String[]
  expiresAt             DateTime?
  revokedAt             DateTime?
  createdAt             DateTime  @default(now())
  updatedAt             DateTime  @updatedAt
  user                  User      @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@unique([userId, provider])
  @@index([userId, revokedAt])
}
```

## Migration SQL (Additive)
```sql
CREATE TABLE "IntegrationCredential" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "encryptedAccessToken" TEXT NOT NULL,
  "encryptedRefreshToken" TEXT,
  "iv" TEXT NOT NULL,
  "authTag" TEXT NOT NULL,
  "keyVersion" INTEGER NOT NULL DEFAULT 1,
  "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "expiresAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "IntegrationCredential_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "IntegrationCredential_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "IntegrationCredential_userId_provider_key" ON "IntegrationCredential"("userId", "provider");
CREATE INDEX "IntegrationCredential_userId_revokedAt_idx" ON "IntegrationCredential"("userId", "revokedAt");
```

- **Compatibility:** Purely additive; existing `IntegrationConnection` rows are unaffected.
- **Status:** Stopped before modifying `prisma/schema.prisma` or Neon; awaiting explicit approval.
