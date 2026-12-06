import { auth } from "@clerk/nextjs/server";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) { await auth.protect(); const user = await requireUser(); const { id } = await params; const updated = await prisma.researchRun.updateMany({ where: { id, userId: user.id, status: { notIn: ["completed", "cancelled"] } }, data: { status: "cancelled", cancelRequestedAt: new Date() } }); return updated.count ? Response.json({ cancelled: true }) : Response.json({ error: "Not found or already terminal" }, { status: 404 }); }
