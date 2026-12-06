import { describe, expect, it } from "bun:test";
import {
  canPerformWorkspaceAction,
  revokeWorkspaceMember,
  type WorkspaceMember,
} from "@/features/collaboration/workspaces/workspace-permissions";
import { authorizeIntegrationCall } from "@/features/integrations/permissions/integration-registry";
import { routeVoiceCommand } from "@/features/voice/orchestration/voice-orchestrator";

describe("Phase 7-E — Voice, Collaboration & Integrations", () => {
  it("7.9: routes spoken commands and flags consequential actions for confirmation", () => {
    expect(routeVoiceCommand("Find nearby coffee shops")).toEqual({
      intent: "nearby",
      needsSpokenConfirmation: false,
    });
    expect(routeVoiceCommand("Give me directions to India Gate").intent).toBe("directions");
    expect(routeVoiceCommand("Delete my saved place").needsSpokenConfirmation).toBe(true);
  });

  it("7.12: enforces workspace membership, roles, and owner-only revocation", () => {
    let members: WorkspaceMember[] = [
      { workspaceId: "w1", userId: "owner-1", role: "owner" },
      { workspaceId: "w1", userId: "viewer-1", role: "viewer" },
    ];
    expect(canPerformWorkspaceAction(members, "w1", "viewer-1", "read")).toBe(true);
    expect(canPerformWorkspaceAction(members, "w1", "viewer-1", "edit")).toBe(false);
    expect(canPerformWorkspaceAction(members, "w1", "outsider", "read")).toBe(false);

    expect(revokeWorkspaceMember(members, "w1", "viewer-1", "owner-1").revoked).toBe(false);
    const res = revokeWorkspaceMember(members, "w1", "owner-1", "viewer-1");
    expect(res.revoked).toBe(true);
    members = res.members;
    expect(canPerformWorkspaceAction(members, "w1", "viewer-1", "read")).toBe(false);
  });

  it("7.16: enforces integration ownership, scopes, and revocation", () => {
    const conn = {
      id: "i1",
      userId: "u1",
      provider: "tavily",
      scopes: ["search:read"],
      revokedAt: null,
    };
    expect(authorizeIntegrationCall(conn, "u1", "search:read").allowed).toBe(true);
    expect(authorizeIntegrationCall(conn, "u2", "search:read").allowed).toBe(false);
    expect(authorizeIntegrationCall(conn, "u1", "admin:write").allowed).toBe(false);
    expect(
      authorizeIntegrationCall({ ...conn, revokedAt: "2026-12-03T00:00:00Z" }, "u1", "search:read")
        .allowed
    ).toBe(false);
  });
});
