import { prisma } from "@/lib/db";
import { RealtimeProviderError } from "./types";

export type OwnedGeofence = {
  geofenceId: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  providerStatus: string | null;
  createdAt: string;
  updatedAt: string;
};

export type OwnedGeofenceInput = {
  geofenceId: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  providerStatus: string | null;
};

type OwnershipRecord = {
  id: string;
  userId: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  providerStatus: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type OwnershipStore = {
  findById(id: string): Promise<OwnershipRecord | null>;
  listByUser(userId: string, limit: number): Promise<OwnershipRecord[]>;
  upsert(input: OwnedGeofenceInput & { userId: string }): Promise<OwnershipRecord>;
  remove(id: string): Promise<void>;
};

const prismaStore: OwnershipStore = {
  findById: (id) => prisma.geofenceOwnership.findUnique({ where: { id } }),
  listByUser: (userId, limit) =>
    prisma.geofenceOwnership.findMany({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      take: limit,
    }),
  upsert: async (input) => {
    const data = {
      name: input.name,
      latitude: input.latitude,
      longitude: input.longitude,
      radiusMeters: input.radiusMeters,
      providerStatus: input.providerStatus,
    };
    try {
      return await prisma.geofenceOwnership.create({
        data: {
          id: input.geofenceId,
          userId: input.userId,
          ...data,
        },
      });
    } catch (error) {
      // A provider id is globally unique. If the row already exists, only its
      // original owner may refresh its metadata. Never reassign ownership.
      if ((error as { code?: string } | null)?.code !== "P2002") throw error;
      const updated = await prisma.geofenceOwnership.updateMany({
        where: { id: input.geofenceId, userId: input.userId },
        data,
      });
      if (updated.count !== 1) {
        throw new RealtimeProviderError(
          "INVALID_INPUT",
          "ola-maps",
          "Geofence not found",
          { transient: false }
        );
      }
      const record = await prisma.geofenceOwnership.findUnique({
        where: { id: input.geofenceId },
      });
      if (!record || record.userId !== input.userId) {
        throw new RealtimeProviderError(
          "INVALID_INPUT",
          "ola-maps",
          "Geofence not found",
          { transient: false }
        );
      }
      return record;
    }
  },
  remove: async (id) => {
    await prisma.geofenceOwnership.deleteMany({ where: { id } });
  },
};

let store: OwnershipStore = prismaStore;

/** Test seam: replaces the persistence layer without touching a database. */
export function setGeofenceOwnershipStoreForTests(next: OwnershipStore | null): void {
  store = next ?? prismaStore;
}

function toOwned(record: OwnershipRecord): OwnedGeofence {
  return {
    geofenceId: record.id,
    name: record.name,
    latitude: record.latitude,
    longitude: record.longitude,
    radiusMeters: record.radiusMeters,
    providerStatus: record.providerStatus,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export async function claimGeofence(userId: string, input: OwnedGeofenceInput): Promise<OwnedGeofence> {
  // Fast, explicit guard for every store implementation (including test
  // doubles). The Prisma store repeats this condition atomically below.
  const existing = await store.findById(input.geofenceId);
  if (existing && existing.userId !== userId) {
    throw new RealtimeProviderError(
      "INVALID_INPUT",
      "ola-maps",
      "Geofence not found",
      { transient: false }
    );
  }
  const record = await store.upsert({ ...input, userId });
  return toOwned(record);
}

export async function requireOwnedGeofence(userId: string, geofenceId: string): Promise<OwnedGeofence> {
  const record = await store.findById(geofenceId);
  // A missing record and another user’s record are deliberately indistinguishable.
  if (!record || record.userId !== userId) {
    throw new RealtimeProviderError("INVALID_INPUT", "ola-maps", "Geofence not found", { transient: false });
  }
  return toOwned(record);
}

export async function listOwnedGeofences(userId: string, limit = 50): Promise<OwnedGeofence[]> {
  const records = await store.listByUser(userId, limit);
  return records.map(toOwned);
}

export async function updateOwnedGeofence(userId: string, input: OwnedGeofenceInput): Promise<OwnedGeofence> {
  await requireOwnedGeofence(userId, input.geofenceId);
  return claimGeofence(userId, input);
}

export async function removeOwnedGeofence(userId: string, geofenceId: string): Promise<void> {
  await requireOwnedGeofence(userId, geofenceId);
  await store.remove(geofenceId);
}