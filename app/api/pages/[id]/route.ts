import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { prisma } from "@/lib/db";

const UpdatePageSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  content: z.string().max(200_000).optional(),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "pages");
  if (rateLimited) return rateLimited;

  const { id } = await context.params;
  const page = await prisma.page.findFirst({ where: { id, userId } });
  if (!page) return NextResponse.json({ error: "Page not found" }, { status: 404 });
  return NextResponse.json({ page });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "pages");
  if (rateLimited) return rateLimited;

  const { id } = await context.params;
  const parsed = UpdatePageSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid page update payload" }, { status: 400 });
  }

  const existing = await prisma.page.findFirst({ where: { id, userId } });
  if (!existing) return NextResponse.json({ error: "Page not found" }, { status: 404 });

  const page = await prisma.page.update({
    where: { id: existing.id },
    data: {
      title: parsed.data.title ?? existing.title,
      content: parsed.data.content ?? existing.content,
    },
  });
  return NextResponse.json({ page });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "pages");
  if (rateLimited) return rateLimited;

  const { id } = await context.params;
  const deleted = await prisma.page.deleteMany({ where: { id, userId } });
  if (deleted.count === 0) return NextResponse.json({ error: "Page not found" }, { status: 404 });
  return NextResponse.json({ deleted: true });
}
