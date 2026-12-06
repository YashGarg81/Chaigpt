import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { prisma } from "@/lib/db";

const SiteSectionSchema = z.object({
  id: z.string().min(1).max(64),
  heading: z.string().trim().min(1).max(160),
  body: z.string().max(20_000),
});

const SiteNavItemSchema = z.object({
  label: z.string().trim().min(1).max(80),
  href: z.string().trim().min(1).max(200),
});

const CreateSiteSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(500).optional(),
  sections: z.array(SiteSectionSchema).max(20).optional().default([]),
  nav: z.array(SiteNavItemSchema).max(15).optional().default([]),
});

export async function GET() {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "sites");
  if (rateLimited) return rateLimited;

  const sites = await prisma.site.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });
  return NextResponse.json({ sites });
}

export async function POST(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "sites");
  if (rateLimited) return rateLimited;

  const parsed = CreateSiteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid site payload" }, { status: 400 });
  }

  const site = await prisma.site.create({
    data: {
      userId,
      title: parsed.data.title,
      description: parsed.data.description ?? null,
      sectionsJson: JSON.stringify(parsed.data.sections),
      navJson: JSON.stringify(parsed.data.nav),
    },
  });
  return NextResponse.json({ site }, { status: 201 });
}
