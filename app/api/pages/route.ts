import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { prisma } from "@/lib/db";

const CreatePageSchema = z.object({
  title: z.string().trim().min(1).max(200),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[a-z0-9-]+$/, "Slug must contain lowercase letters, numbers, and hyphens only"),
  content: z.string().max(200_000).optional().default(""),
});

export async function GET() {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "pages");
  if (rateLimited) return rateLimited;

  const pages = await prisma.page.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });
  return NextResponse.json({ pages });
}

export async function POST(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "pages");
  if (rateLimited) return rateLimited;

  const parsed = CreatePageSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid page payload" }, { status: 400 });
  }

  try {
    const page = await prisma.page.create({
      data: {
        userId,
        title: parsed.data.title,
        slug: parsed.data.slug,
        content: parsed.data.content,
      },
    });
    return NextResponse.json({ page }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Page slug already exists" }, { status: 409 });
  }
}
