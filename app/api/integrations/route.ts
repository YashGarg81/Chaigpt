import { getAuthenticatedUserId } from "@/lib/api-auth";
import { NextResponse } from "next/server";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  listIntegrationConnectionsDb,
  revokeIntegrationConnectionDb,
} from "@/features/integrations/permissions/integration-registry";

const SUPPORTED_INTEGRATIONS = [
  { provider: "github", label: "GitHub", defaultScopes: ["repo:read", "issues:read"] },
  { provider: "notion", label: "Notion", defaultScopes: ["pages:read"] },
  { provider: "linear", label: "Linear", defaultScopes: ["issues:read"] },
] as const;

const CreateIntegrationSchema = z.object({
  provider: z.enum(["github", "notion", "linear"]),
  scopes: z.array(z.string().min(1).max(60)).min(1).max(10),
});

const RevokeIntegrationSchema = z.object({
  id: z.string().min(1),
});

export async function GET() {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "integrations");
  if (rateLimited) return rateLimited;

  const connections = await listIntegrationConnectionsDb(userId);
  const githubCred = await prisma.integrationCredential.findFirst({
    where: { userId, provider: "github" },
    select: { scopes: true, expiresAt: true, revokedAt: true, encryptedAccessToken: true },
  });
  const githubOAuth = githubCred && githubCred.encryptedAccessToken && !githubCred.revokedAt
    ? {
        connected: true,
        expired: Boolean(githubCred.expiresAt && githubCred.expiresAt.getTime() <= Date.now()),
        scopes: githubCred.scopes,
      }
    : { connected: false, expired: false, scopes: [] as string[] };

  return NextResponse.json({
    connections,
    supported: SUPPORTED_INTEGRATIONS,
    githubOAuth,
    githubOAuthAvailable: Boolean(
      process.env.GITHUB_OAUTH_CLIENT_ID?.trim() &&
      process.env.GITHUB_OAUTH_CLIENT_SECRET?.trim() &&
      process.env.GITHUB_OAUTH_REDIRECT_URI?.trim()
    ),
  });
}

export async function POST(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "integrations");
  if (rateLimited) return rateLimited;

  const parsed = CreateIntegrationSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid integration payload" }, { status: 400 });
  }

  const normalizedScopes = [...new Set(parsed.data.scopes.map((scope) => scope.trim()).filter(Boolean))];
  if (normalizedScopes.length === 0) {
    return NextResponse.json({ error: "At least one integration scope is required" }, { status: 400 });
  }

  const existing = await prisma.integrationConnection.findFirst({
    where: { userId, provider: parsed.data.provider, revokedAt: null },
  });
  if (existing) {
    return NextResponse.json({
      error: "An active scope record already exists for this provider",
      connection: existing,
    }, { status: 409 });
  }

  const connection = await prisma.integrationConnection.create({
    data: {
      userId,
      provider: parsed.data.provider,
      scopes: normalizedScopes,
    },
  });

  return NextResponse.json({ connection }, { status: 201 });
}

export async function DELETE(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "integrations");
  if (rateLimited) return rateLimited;

  const parsed = RevokeIntegrationSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid integration id" }, { status: 400 });
  }

  const revoked = await revokeIntegrationConnectionDb(userId, parsed.data.id);
  if (!revoked) {
    return NextResponse.json({ error: "Integration not found or already revoked" }, { status: 404 });
  }

  return NextResponse.json({ revoked: true });
}
