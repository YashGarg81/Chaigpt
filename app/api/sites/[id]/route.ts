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

const UpdateSiteSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  sections: z.array(SiteSectionSchema).max(20).optional(),
  nav: z.array(SiteNavItemSchema).max(15).optional(),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "sites");
  if (rateLimited) return rateLimited;

  const { id } = await context.params;
  const site = await prisma.site.findFirst({ where: { id, userId } });
  if (!site) return NextResponse.json({ error: "Site not found" }, { status: 404 });
  return NextResponse.json({ site });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "sites");
  if (rateLimited) return rateLimited;

  const { id } = await context.params;
  const parsed = UpdateSiteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid site update payload" }, { status: 400 });
  }

  const existing = await prisma.site.findFirst({ where: { id, userId } });
  if (!existing) return NextResponse.json({ error: "Site not found" }, { status: 404 });

  const site = await prisma.site.update({
    where: { id: existing.id },
    data: {
      title: parsed.data.title ?? existing.title,
      description: parsed.data.description !== undefined ? parsed.data.description : existing.description,
      sectionsJson: parsed.data.sections ? JSON.stringify(parsed.data.sections) : existing.sectionsJson,
      navJson: parsed.data.nav ? JSON.stringify(parsed.data.nav) : existing.navJson,
    },
  });
  return NextResponse.json({ site });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "sites");
  if (rateLimited) return rateLimited;

  const { id } = await context.params;
  const deleted = await prisma.site.deleteMany({ where: { id, userId } });
  if (deleted.count === 0) return NextResponse.json({ error: "Site not found" }, { status: 404 });
  return NextResponse.json({ deleted: true });
}
