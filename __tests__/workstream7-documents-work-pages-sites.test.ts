import { describe, expect, it } from "bun:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sanitizePreviewHtml, sanitizePreviewUrl } from "@/features/workstream7/preview-sanitizer";
import { Workstream7Studio } from "@/features/workstream7/components/workstream7-studio";

describe("Workstream 7 — Documents, Work, Pages & Sites", () => {
  it("sanitizes preview URLs and strips script/event-handler injection", () => {
    expect(sanitizePreviewUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizePreviewUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizePreviewUrl("https://example.com/docs")).toBe("https://example.com/docs");
    expect(sanitizePreviewUrl("#main")).toBe("#main");

    const dirty = '<h1 onclick="alert(1)">Hello</h1><script>alert(2)</script><a href="javascript:evil()">x</a>';
    const clean = sanitizePreviewHtml(dirty);
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("onclick=");
    expect(clean).not.toContain("javascript:evil()");
    expect(clean).toContain("<h1");
  });

  it("renders Workstream7Studio with all 4 sections", () => {
    const html = renderToStaticMarkup(React.createElement(Workstream7Studio));
    expect(html).toContain("Studio: Documents, Work, Pages &amp; Sites");
    expect(html).toContain("documents");
    expect(html).toContain("work");
    expect(html).toContain("pages");
    expect(html).toContain("sites");
  });
});
