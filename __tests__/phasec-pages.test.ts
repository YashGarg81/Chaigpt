import { describe, expect, it } from "bun:test";
import { filterAttachmentItems } from "@/features/attachments/components/attachment-library";
import { getGitHubAuthorizationLabel } from "@/features/integrations/components/integrations-view";
import {
  createAutomationRule,
  isValidCronExpression,
  toggleAutomationRule,
} from "@/features/automation/scheduler/automation-manager";

const attachment = (
  id: string,
  originalName: string,
  mimeType: string
) => ({
  id,
  originalName,
  mimeType,
  sizeBytes: 120,
  fileExtension: originalName.split(".").at(-1) ?? "",
  processingStatus: "READY",
  messageId: null,
  createdAt: "2026-12-01T00:00:00.000Z",
});

describe("Phase C page behavior", () => {
  it("filters conversation attachments by category, filename and MIME type", () => {
    const files = [
      attachment("image", "Tea Garden.png", "image/png"),
      attachment("pdf", "Project Notes.pdf", "application/pdf"),
      attachment("text", "Transcript.txt", "text/plain"),
    ];

    expect(filterAttachmentItems(files, "images", "", false).map((item) => item.id)).toEqual(["image"]);
    expect(filterAttachmentItems(files, "all", "project", false).map((item) => item.id)).toEqual(["pdf"]);
    expect(filterAttachmentItems(files, "all", "image/png", true).map((item) => item.id)).toEqual(["image"]);
    expect(filterAttachmentItems(files, "audio", "", false)).toEqual([]);
  });

  it("reports GitHub OAuth states without treating saved scope records as authorization", () => {
    expect(getGitHubAuthorizationLabel({ connected: false, expired: false, scopes: [] })).toBe("No active OAuth credential");
    expect(getGitHubAuthorizationLabel({ connected: true, expired: true, scopes: ["repo"] })).toBe("Stored OAuth credential expired");
    expect(getGitHubAuthorizationLabel({ connected: true, expired: false, scopes: ["repo"] })).toBe("Stored OAuth credential (not expired)");
  });

  it("keeps scheduled actions within the existing saved-configuration lifecycle", () => {
    const rule = createAutomationRule({
      userId: "owner",
      name: "Daily notes",
      schedule: "0 9 * * *",
      timezone: "Asia/Kolkata",
    });
    expect(rule.enabled).toBe(true);
    expect(toggleAutomationRule(rule, "owner", false).enabled).toBe(false);
    expect(() => toggleAutomationRule(rule, "other-user", true)).toThrow("Unauthorized");
    expect(rule).not.toHaveProperty("runHistory");
  });

  it("validates five-field cron expressions and rejects malformed schedules", () => {
    expect(isValidCronExpression("0 9 * * *")).toBe(true);
    expect(isValidCronExpression("*/15 * * * *")).toBe(true);
    expect(isValidCronExpression("9 * * *")).toBe(false);
    expect(isValidCronExpression("60 9 * * *")).toBe(false);
    expect(isValidCronExpression("0 24 * * *")).toBe(false);
  });
});
