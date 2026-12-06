import crypto from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { buildShareableLocationPayload } from "@/features/maps/utils/phase6-intelligence";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { readBoundedJson, RequestBodyTooLargeError } from "@/lib/request-body";

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token")?.trim();
  if (!token) return Response.json({ error: "token is required" }, { status: 400 });

  const entry = await prisma.sharedLocation.findUnique({
    where: { tokenHash: hashToken(token) },
  });

  if (!entry || entry.revokedAt !== null || entry.expiresAt.getTime() <= Date.now()) {
    return Response.json({ error: "Share link not found or expired" }, { status: 404 });
  }

  return Response.json({
    location: {
      title: entry.title,
      ...(entry.placeId ? { placeId: entry.placeId } : {}),
      ...(entry.latitude !== null && entry.longitude !== null
        ? { latitude: entry.latitude, longitude: entry.longitude }
        : {}),
      expiresAt: entry.expiresAt.toISOString(),
    },
  });
}

export async function POST(req: Request) {
  await auth.protect();
  const user = await requireUser();

  const rate = await checkRateLimit(`maps:share:${user.id}`, 20, 60_000);
  if (rate.unavailable) return Response.json({ error: "Service unavailable" }, { status: 503 });
  if (!rate.allowed) return Response.json({ error: "Too many requests" }, { status: 429 });

  let body: unknown;
  try {
    body = await readBoundedJson(req, 8 * 1024);
  } catch (err) {
    if (err instanceof RequestBodyTooLargeError) {
      return Response.json({ error: "Request body too large" }, { status: 413 });
    }
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const obj = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  const title = typeof obj?.title === "string" ? obj.title.trim() : "";
  if (!title) return Response.json({ error: "title is required" }, { status: 400 });

  const ttlMinutes = Math.min(10_080, Math.max(5, Number(obj?.ttlMinutes ?? 60)));
  const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);
  const rawToken = crypto.randomBytes(24).toString("hex");
  const payload = buildShareableLocationPayload({
    title,
    placeId: typeof obj?.placeId === "string" ? obj.placeId : undefined,
    latitude: typeof obj?.latitude === "number" ? obj.latitude : undefined,
    longitude: typeof obj?.longitude === "number" ? obj.longitude : undefined,
    expiresAt: expiresAt.toISOString(),
  });

  await prisma.sharedLocation.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(rawToken),
      title: payload.title,
      placeId: payload.placeId ?? null,
      latitude: payload.latitude ?? null,
      longitude: payload.longitude ?? null,
      expiresAt,
    },
  });

  return Response.json(
    { token: rawToken, shareUrl: `/api/maps/share?token=${rawToken}`, location: payload },
    { status: 201 }
  );
}

export async function DELETE(req: Request) {
  await auth.protect();
  const user = await requireUser();
  const token = new URL(req.url).searchParams.get("token")?.trim();
  if (!token) return Response.json({ error: "token is required" }, { status: 400 });

  const existing = await prisma.sharedLocation.findFirst({
    where: { tokenHash: hashToken(token), userId: user.id, revokedAt: null },
  });
  if (!existing) return Response.json({ error: "Share link not found" }, { status: 404 });

  await prisma.sharedLocation.update({
    where: { id: existing.id },
    data: { revokedAt: new Date() },
  });
  return Response.json({ revoked: true, token });
}
