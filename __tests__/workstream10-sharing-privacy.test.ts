import { describe, expect, it } from "bun:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DELETE as accountDelete } from "@/app/api/account/route";
import { PrivacyControlsPanel } from "@/features/workstream10/components/privacy-controls-panel";
import { shouldPersistMemoryAndSummary } from "@/features/workstream10/temporary-chat";

describe("Workstream 10 — Sharing & Privacy", () => {
  it("rejects unauthenticated or unconfirmed account deletion requests", async () => {
    const deleteReq = new Request("http://localhost:3000/api/account", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: "WRONG_CONFIRMATION" }),
    });
    const deleteRes = await accountDelete(deleteReq);
    expect([400, 401, 503]).toContain(deleteRes.status);
  });

  it("renders PrivacyControlsPanel with Export Account Data and Delete Account controls", () => {
    const html = renderToStaticMarkup(React.createElement(PrivacyControlsPanel));
    expect(html).toContain("Privacy &amp; Data Controls");
    expect(html).toContain("Export Account Data");
    expect(html).toContain("Delete Account");
    expect(html).toContain("DELETE_MY_ACCOUNT");
  });

  it("excludes temporary chats from memory and summary persistence", () => {
    expect(shouldPersistMemoryAndSummary(true)).toBe(false);
    expect(shouldPersistMemoryAndSummary(false)).toBe(true);
    expect(shouldPersistMemoryAndSummary(undefined)).toBe(true);
  });
});
