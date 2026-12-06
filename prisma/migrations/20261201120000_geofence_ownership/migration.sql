-- Phase 4-L: bind Ola Maps geofences to the ChaiGPT user who created them.
-- The Ola API only scopes geofences to a provider projectId, so ownership
-- must be enforced locally before any provider read/write.
CREATE TABLE "GeofenceOwnership" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "radiusMeters" INTEGER NOT NULL,
    "providerStatus" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GeofenceOwnership_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "GeofenceOwnership_userId_idx" ON "GeofenceOwnership"("userId");

ALTER TABLE "GeofenceOwnership" ADD CONSTRAINT "GeofenceOwnership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
