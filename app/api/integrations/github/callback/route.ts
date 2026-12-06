import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { prisma } from "@/lib/db";
import { encryptIntegrationToken } from "@/lib/crypto/integration-tokens";

const STATE_COOKIE = "chaigpt_gh_oauth_state";

export async function GET(req: NextRequest) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "integrations");
  if (rateLimited) return rateLimited;

  const { searchParams } = new URL(req.url);
  const code = searchParams.get("code")?.trim();
  const state = searchParams.get("state")?.trim();
  const rawCookie = req.cookies.get(STATE_COOKIE)?.value;

  if (!code || !state || !rawCookie) {
    return NextResponse.json({ error: "Invalid OAuth callback state" }, { status: 400 });
  }

  let parsedCookie: { state: string; codeVerifier: string; userId: string } | null = null;
  try {
    parsedCookie = JSON.parse(rawCookie);
  } catch {
    return NextResponse.json({ error: "Malformed OAuth state" }, { status: 400 });
  }

  if (!parsedCookie || parsedCookie.state !== state || parsedCookie.userId !== userId) {
    return NextResponse.json({ error: "OAuth state mismatch" }, { status: 403 });
  }

  const clientId = process.env.GITHUB_OAUTH_CLIENT_ID?.trim();
  const clientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET?.trim();
  const redirectUri = process.env.GITHUB_OAUTH_REDIRECT_URI?.trim();
  if (!clientId || !clientSecret || !redirectUri) {
    return NextResponse.json({ error: "GitHub OAuth is not configured" }, { status: 503 });
  }

  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
      code_verifier: parsedCookie.codeVerifier,
    }),
    signal: AbortSignal.any([req.signal, AbortSignal.timeout(10_000)]),
  });

  if (!tokenRes.ok) {
    return NextResponse.json({ error: "GitHub token exchange failed" }, { status: 502 });
  }

  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };

  if (!tokenData.access_token) {
    return NextResponse.json({ error: "No access token returned by GitHub" }, { status: 502 });
  }

  const encrypted = encryptIntegrationToken(tokenData.access_token);
  const scopes = tokenData.scope ? tokenData.scope.split(",").map((s) => s.trim()).filter(Boolean) : ["repo:read"];
  const expiresAt = tokenData.expires_in ? new Date(Date.now() + tokenData.expires_in * 1000) : null;

  await prisma.integrationCredential.upsert({
    where: { userId_provider: { userId, provider: "github" } },
    create: {
      userId,
      provider: "github",
      encryptedAccessToken: encrypted.encrypted,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      keyVersion: encrypted.keyVersion,
      scopes,
      expiresAt,
      revokedAt: null,
    },
    update: {
      encryptedAccessToken: encrypted.encrypted,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
      keyVersion: encrypted.keyVersion,
      scopes,
      expiresAt,
      revokedAt: null,
    },
  });

  const res = NextResponse.redirect(new URL("/plugins", req.url));
  res.cookies.delete(STATE_COOKIE);
  return res;
}
