import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) { await auth.protect(); const user = await requireUser(); const { id } = await params; const run = await prisma.researchRun.findFirst({ where: { id, userId: user.id }, include: { sources: true, reports: { orderBy: { version: "desc" }, take: 1 }, steps: { orderBy: { createdAt: "asc" } } } }); return run ? Response.json(run) : Response.json({ error: "Not found" }, { status: 404 }); }
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) { await auth.protect(); const user = await requireUser(); const { id } = await params; const result = await prisma.researchRun.deleteMany({ where: { id, userId: user.id } }); return result.count ? Response.json({ deleted: true }) : Response.json({ error: "Not found" }, { status: 404 }); }
