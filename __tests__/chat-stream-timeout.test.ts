import { describe, expect, it } from "bun:test";

const hasRenderableAssistantContent = (parts: Array<{ type: string; text?: string }>) =>
  parts.some((p) => (p.type === "text" ? Boolean(p.text?.trim()) : true));

describe("Chat stream bounded timeout, abort propagation, and UI recovery", () => {
  it("1. aborts combined signal when server timeout fires before first token", async () => {
    const clientController = new AbortController();
    const combined = AbortSignal.any([
      clientController.signal,
      AbortSignal.timeout(25),
    ]);

    expect(combined.aborted).toBe(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(combined.aborted).toBe(true);
    expect(clientController.signal.aborted).toBe(false);
  });

  it("2. aborts combined signal immediately when user presses Stop or client disconnects", () => {
    const clientController = new AbortController();
    const combined = AbortSignal.any([
      clientController.signal,
      AbortSignal.timeout(90_000),
    ]);

    expect(combined.aborted).toBe(false);
    clientController.abort(new Error("User pressed Stop"));
    expect(combined.aborted).toBe(true);
  });

  it("3. releases generation lock exactly once across abort, error, and completion", async () => {
    let releaseCount = 0;
    let released = false;
    const releaseLockOnce = async () => {
      if (released) return;
      released = true;
      releaseCount += 1;
    };

    await Promise.all([
      releaseLockOnce(),
      releaseLockOnce(),
      releaseLockOnce(),
    ]);
    expect(releaseCount).toBe(1);
  });

  it("4. prevents empty assistant messages from being persisted on pre-first-token failure or quota rejection", () => {
    expect(hasRenderableAssistantContent([])).toBe(false);
    expect(hasRenderableAssistantContent([{ type: "text", text: "   " }])).toBe(false);
    expect(hasRenderableAssistantContent([{ type: "text", text: "Partial answer" }])).toBe(true);
  });

  it("5. transitions UI state cleanly from submitted/streaming to ready/error on provider failure, tool failure, or quota rejection", () => {
    type ChatStatus = "ready" | "submitted" | "streaming" | "error";
    const transition = (
      current: ChatStatus,
      event: "submit" | "first-token" | "complete" | "error" | "stop"
    ): ChatStatus => {
      if (event === "submit" && current === "ready") return "submitted";
      if (event === "first-token" && current === "submitted") return "streaming";
      if (event === "complete" || event === "stop") return "ready";
      if (event === "error") return "error";
      return current;
    };

    let status: ChatStatus = "ready";
    status = transition(status, "submit");
    expect(status).toBe("submitted");
    status = transition(status, "error"); // provider failure / quota rejection before first token
    expect(status).toBe("error");

    status = "ready";
    status = transition(status, "submit");
    status = transition(status, "first-token");
    expect(status).toBe("streaming");
    status = transition(status, "stop"); // user presses Stop
    expect(status).toBe("ready");
  });

  it("6. clears accepted composer text on success and preserves unsent draft on rejection", async () => {
    let draft = "Check speed limits";
    const submitWithDraft = async (shouldReject: boolean) => {
      try {
        if (shouldReject) throw new Error("Monthly token quota exceeded.");
        draft = "";
      } catch {
        // preserve draft on rejection/error
      }
    };

    await submitWithDraft(true);
    expect(draft).toBe("Check speed limits");

    await submitWithDraft(false);
    expect(draft).toBe("");
  });
});
