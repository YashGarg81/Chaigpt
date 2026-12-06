import { getAuthenticatedUserId } from "@/lib/api-auth";
import { NextResponse } from "next/server";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  createWorkspaceDb,
  listUserWorkspacesDb,
} from "@/features/collaboration/workspaces/workspace-permissions";

const CreateWorkspaceSchema = z.object({
  name: z.string().min(1).max(100),
});

const UpdateWorkspaceSchema = z.object({
  workspaceId: z.string().min(1),
  action: z.enum(["invite", "revoke", "change_role"]),
  targetUserId: z.string().min(1),
  role: z.enum(["owner", "editor", "viewer"]).optional(),
});

export async function GET() {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "workspaces");
  if (rateLimited) return rateLimited;

  const workspaces = await listUserWorkspacesDb(userId);
  return NextResponse.json({ workspaces });
}

export async function POST(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "workspaces");
  if (rateLimited) return rateLimited;

  const parsed = CreateWorkspaceSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid workspace payload" }, { status: 400 });
  }

  const workspace = await createWorkspaceDb(userId, parsed.data.name);
  return NextResponse.json({ workspace }, { status: 201 });
}

export async function PATCH(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "workspaces");
  if (rateLimited) return rateLimited;

  const parsed = UpdateWorkspaceSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid workspace update payload" }, { status: 400 });
  }

  const actor = await prisma.workspaceMember.findUnique({
    where: {
      workspaceId_userId: {
        workspaceId: parsed.data.workspaceId,
        userId,
      },
    },
  });
  if (!actor || actor.role !== "owner") {
    return NextResponse.json({ error: "Forbidden: owner role required" }, { status: 403 });
  }

  if (parsed.data.action === "invite") {
    const member = await prisma.workspaceMember.upsert({
      where: {
        workspaceId_userId: {
          workspaceId: parsed.data.workspaceId,
          userId: parsed.data.targetUserId,
        },
      },
      update: { role: parsed.data.role ?? "viewer" },
      create: {
        workspaceId: parsed.data.workspaceId,
        userId: parsed.data.targetUserId,
        role: parsed.data.role ?? "viewer",
      },
    });
    return NextResponse.json({ member });
  }

  if (parsed.data.action === "change_role") {
    if (!parsed.data.role) {
      return NextResponse.json({ error: "Missing role" }, { status: 400 });
    }
    const updated = await prisma.workspaceMember.updateMany({
      where: {
        workspaceId: parsed.data.workspaceId,
        userId: parsed.data.targetUserId,
      },
      data: { role: parsed.data.role },
    });
    if (updated.count === 0) {
      return NextResponse.json({ error: "Member not found" }, { status: 404 });
    }
    return NextResponse.json({ updated: true });
  }

  // revoke (cannot revoke owner)
  const deleted = await prisma.workspaceMember.deleteMany({
    where: {
      workspaceId: parsed.data.workspaceId,
      userId: parsed.data.targetUserId,
      role: { not: "owner" },
    },
  });
  if (deleted.count === 0) {
    return NextResponse.json({ error: "Member not found or cannot revoke owner" }, { status: 404 });
  }
  return NextResponse.json({ revoked: true });
}
