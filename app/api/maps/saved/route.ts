import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { readBoundedJson, RequestBodyTooLargeError } from "@/lib/request-body";

export async function GET(req: Request) {
  await auth.protect();
  const user = await requireUser();
  const collection = new URL(req.url).searchParams.get("collection")?.trim();

  const places = await prisma.savedPlace.findMany({
    where: {
      userId: user.id,
      ...(collection ? { collection } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return Response.json({ places });
}

export async function POST(req: Request) {
  await auth.protect();
  const user = await requireUser();

  const rate = await checkRateLimit(`maps:saved:${user.id}`, 30, 60_000);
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
  const name = typeof obj?.name === "string" ? obj.name.trim().slice(0, 120) : "";
  const collection = typeof obj?.collection === "string" ? obj.collection.trim().slice(0, 60) || "Favorites" : "Favorites";
  const placeId = typeof obj?.placeId === "string" ? obj.placeId.trim().slice(0, 160) : null;

  if (!name) {
    return Response.json({ error: "Place name is required" }, { status: 400 });
  }

  const place = await prisma.savedPlace.create({
    data: { userId: user.id, collection, name, placeId },
  });
  return Response.json({ place }, { status: 201 });
}

export async function PATCH(req: Request) {
  await auth.protect();
  const user = await requireUser();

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
  const id = typeof obj?.id === "string" ? obj.id.trim() : "";
  if (!id) return Response.json({ error: "id is required" }, { status: 400 });

  const existing = await prisma.savedPlace.findFirst({ where: { id, userId: user.id } });
  if (!existing) return Response.json({ error: "Saved place not found" }, { status: 404 });

  const data: { name?: string; collection?: string } = {};
  if (typeof obj?.name === "string" && obj.name.trim()) data.name = obj.name.trim().slice(0, 120);
  if (typeof obj?.collection === "string" && obj.collection.trim()) data.collection = obj.collection.trim().slice(0, 60);

  const place = await prisma.savedPlace.update({ where: { id: existing.id }, data });
  return Response.json({ place });
}

export async function DELETE(req: Request) {
  await auth.protect();
  const user = await requireUser();
  const id = new URL(req.url).searchParams.get("id")?.trim();
  if (!id) return Response.json({ error: "id is required" }, { status: 400 });

  const existing = await prisma.savedPlace.findFirst({ where: { id, userId: user.id } });
  if (!existing) return Response.json({ error: "Saved place not found" }, { status: 404 });

  await prisma.savedPlace.delete({ where: { id: existing.id } });
  return Response.json({ deleted: true, id });
}
