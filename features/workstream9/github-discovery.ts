import { prisma } from "@/lib/db";

export interface GitHubRepoSummary {
  fullName: string;
  defaultBranch: string;
  private: boolean;
}

export async function getAuthorizedGitHubConnection(userId: string) {
  const conn = await prisma.integrationConnection.findFirst({
    where: {
      userId,
      provider: "github",
      revokedAt: null,
    },
    orderBy: { createdAt: "desc" },
  });
  if (!conn) {
    return { ok: false as const, status: 403, error: "GitHub integration not connected or revoked" };
  }
  if (!conn.scopes.includes("repo:read")) {
    return { ok: false as const, status: 403, error: "Missing required repo:read scope" };
  }
  return { ok: true as const, connection: conn };
}

export function validateRepoFullName(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(trimmed) ? trimmed : null;
}

export function clampPagination(pageRaw: string | null, perPageRaw: string | null) {
  const page = Math.min(20, Math.max(1, Number.parseInt(pageRaw ?? "1", 10) || 1));
  const perPage = Math.min(50, Math.max(1, Number.parseInt(perPageRaw ?? "20", 10) || 20));
  return { page, perPage };
}
