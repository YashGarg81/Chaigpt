import { prisma } from "@/lib/db";

export type WorkspaceRole = "owner" | "editor" | "viewer";

export interface WorkspaceMember {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
}

/** 7.12: Enforces workspace membership and role-based permissions. */
export function canPerformWorkspaceAction(
  members: WorkspaceMember[],
  workspaceId: string,
  userId: string,
  action: "read" | "edit" | "manage"
): boolean {
  const member = members.find((m) => m.workspaceId === workspaceId && m.userId === userId);
  if (!member) return false;
  if (action === "read") return true;
  if (action === "edit") return member.role === "owner" || member.role === "editor";
  return member.role === "owner";
}

/** Owner-only member revocation. */
export function revokeWorkspaceMember(
  members: WorkspaceMember[],
  workspaceId: string,
  actorUserId: string,
  targetUserId: string
): { revoked: boolean; members: WorkspaceMember[] } {
  if (!canPerformWorkspaceAction(members, workspaceId, actorUserId, "manage")) {
    return { revoked: false, members };
  }
  return {
    revoked: true,
    members: members.filter(
      (m) => !(m.workspaceId === workspaceId && m.userId === targetUserId && m.role !== "owner")
    ),
  };
}

/** Creates a persistent workspace with the creator as owner. */
export async function createWorkspaceDb(ownerId: string, name: string) {
  const cleanName = name.trim().slice(0, 100) || "Untitled Workspace";
  return prisma.workspace.create({
    data: {
      name: cleanName,
      members: {
        create: {
          userId: ownerId,
          role: "owner",
        },
      },
    },
    include: { members: true },
  });
}

/** Lists workspaces where the user is a member. */
export async function listUserWorkspacesDb(userId: string) {
  return prisma.workspace.findMany({
    where: { members: { some: { userId } } },
    include: { members: true },
    orderBy: { createdAt: "desc" },
  });
}
