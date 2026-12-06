import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { prisma } from "@/lib/db";
import { decryptIntegrationToken } from "@/lib/crypto/integration-tokens";
import {
  clampPagination,
  validateRepoFullName,
} from "@/features/workstream9/github-discovery";

export async function GET(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "integrations");
  if (rateLimited) return rateLimited;

  const cred = await prisma.integrationCredential.findFirst({
    where: { userId, provider: "github", revokedAt: null },
  });
  if (!cred || !cred.encryptedAccessToken) {
    return NextResponse.json(
      { error: "GitHub OAuth credential not connected or revoked.", code: "GITHUB_NOT_CONNECTED" },
      { status: 403 }
    );
  }
  if (cred.expiresAt && cred.expiresAt.getTime() <= Date.now()) {
    return NextResponse.json(
      { error: "GitHub OAuth credential expired. Please reconnect.", code: "GITHUB_TOKEN_EXPIRED" },
      { status: 401 }
    );
  }

  let token: string;
  try {
    token = decryptIntegrationToken({
      encrypted: cred.encryptedAccessToken,
      iv: cred.iv,
      authTag: cred.authTag,
    });
  } catch {
    return NextResponse.json({ error: "Failed to decrypt GitHub credential." }, { status: 500 });
  }

  const { searchParams } = new URL(req.url);
  const repoParam = searchParams.get("repo");
  const { page, perPage } = clampPagination(searchParams.get("page"), searchParams.get("perPage"));

  if (repoParam !== null) {
    const repo = validateRepoFullName(repoParam);
    if (!repo) {
      return NextResponse.json({ error: "Invalid repository name" }, { status: 400 });
    }
    const res = await fetch(
      `https://api.github.com/repos/${repo}/branches?page=${page}&per_page=${perPage}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "ChaiGPT-App",
        },
        signal: AbortSignal.any([req.signal, AbortSignal.timeout(10_000)]),
      }
    );
    if (!res.ok) {
      return NextResponse.json({ error: "Failed to fetch branches" }, { status: res.status === 404 ? 404 : 502 });
    }
    const branches = (await res.json()) as Array<{ name: string }>;
    return NextResponse.json({ repo, branches: branches.map((b) => b.name), readOnly: true });
  }

  const res = await fetch(
    `https://api.github.com/user/repos?page=${page}&per_page=${perPage}&sort=updated`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "ChaiGPT-App",
      },
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(10_000)]),
    }
  );
  if (!res.ok) {
    return NextResponse.json({ error: "Failed to fetch repositories" }, { status: 502 });
  }
  const repos = (await res.json()) as Array<{
    full_name: string;
    default_branch: string;
    private: boolean;
  }>;
  return NextResponse.json({
    repos: repos.map((r) => ({
      fullName: r.full_name,
      defaultBranch: r.default_branch,
      private: r.private,
    })),
    page,
    perPage,
    readOnly: true,
  });
}
