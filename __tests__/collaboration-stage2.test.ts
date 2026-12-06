import { describe, expect, test } from "bun:test";
import { canLeave, canManageMembers, canSendMessage, canView, effectiveRole } from "../features/collaboration/roles";
import { acceptInvitationSchema, changeRoleSchema, createInvitationSchema } from "../features/collaboration/api-schemas";

const conv = { userId: "owner" };
const members = [
  { userId: "owner", role: "OWNER" as const },
  { userId: "editor", role: "EDITOR" as const },
  { userId: "viewer", role: "VIEWER" as const },
  { userId: "removed", role: "EDITOR" as const, removedAt: new Date() },
];

describe("Stage 2 roles (migration-blocked pure; not runtime DB membership)", () => {
  test("owner full; editor send; viewer read-only; removed none", () => {
    expect(effectiveRole(conv, members, "owner")).toBe("OWNER");
    expect(effectiveRole(conv, members, "editor")).toBe("EDITOR");
    expect(effectiveRole(conv, members, "viewer")).toBe("VIEWER");
    expect(effectiveRole(conv, members, "removed")).toBeNull();
    expect(effectiveRole(conv, members, "nobody")).toBeNull();
    expect(canView("VIEWER")).toBe(true); expect(canSendMessage("VIEWER")).toBe(false);
    expect(canSendMessage("EDITOR")).toBe(true); expect(canSendMessage("OWNER")).toBe(true);
    expect(canManageMembers("OWNER")).toBe(true); expect(canManageMembers("EDITOR")).toBe(false);
    expect(canLeave("EDITOR")).toBe(true); expect(canLeave("OWNER")).toBe(false);
  });
  test("no client owner assignment; unauthorized role change schema", () => {
    expect(createInvitationSchema.safeParse({ role: "OWNER" }).success).toBe(false);
    expect(createInvitationSchema.safeParse({ role: "EDITOR", userId: "x" }).success).toBe(false); // strict no client userId
    expect(changeRoleSchema.safeParse({ conversationId: "c", userId: "u", role: "OWNER" }).success).toBe(false);
    expect(acceptInvitationSchema.safeParse({ token: "short" }).success).toBe(false);
  });
});
