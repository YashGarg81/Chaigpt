import { prisma } from "@/lib/db";

export interface IntegrationConnection {
  id: string;
  userId: string;
  provider: string;
  scopes: string[];
  revokedAt?: string | null;
}

/** 7.16: Enforces explicit user ownership, scoped permissions, and revocation. */
export function authorizeIntegrationCall(
  conn: IntegrationConnection,
  userId: string,
  requiredScope: string
): { allowed: boolean; reason?: string } {
  if (conn.userId !== userId) {
    return { allowed: false, reason: "Unauthorized integration owner" };
  }
  if (conn.revokedAt) {
    return { allowed: false, reason: "Integration connection has been revoked" };
  }
  if (!conn.scopes.includes(requiredScope)) {
    return { allowed: false, reason: `Missing required scope: ${requiredScope}` };
  }
  return { allowed: true };
}

/** Lists persisted integration connections for a user. */
export async function listIntegrationConnectionsDb(userId: string): Promise<IntegrationConnection[]> {
  const rows = await prisma.integrationConnection.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    provider: row.provider,
    scopes: row.scopes,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
  }));
}

/** Revokes a user-owned integration connection. */
export async function revokeIntegrationConnectionDb(userId: string, connectionId: string): Promise<boolean> {
  const result = await prisma.integrationConnection.updateMany({
    where: { id: connectionId, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return result.count > 0;
}
