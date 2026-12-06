import { describe, expect, it } from "bun:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VoiceConversationDialog } from "@/features/voice/components/voice-conversation-dialog";
import { MapsVoiceAssistant } from "@/features/maps/components/maps-voice-assistant";
import { isSttSupported } from "@/features/voice/adapters/stt-adapter";
import { SpeechQueue } from "@/features/voice/adapters/tts-adapter";

describe("Workstream 6 — Voice Intelligence", () => {
  it("reports STT unsupported safely in non-browser environment", () => {
    expect(isSttSupported()).toBe(false);
  });

  it("handles SpeechQueue interrupt safely without browser speechSynthesis", () => {
    const queue = new SpeechQueue();
    expect(() => queue.interrupt()).not.toThrow();
  });

  it("renders VoiceConversationDialog when open and hides when closed", () => {
    const closedHtml = renderToStaticMarkup(
      React.createElement(VoiceConversationDialog, {
        open: false,
        onOpenChange: () => {},
        onSendTranscript: () => {},
        isStreaming: false,
        onStopGeneration: () => {},
      })
    );
    expect(closedHtml).toBe("");

    const openHtml = renderToStaticMarkup(
      React.createElement(VoiceConversationDialog, {
        open: true,
        onOpenChange: () => {},
        onSendTranscript: () => {},
        isStreaming: false,
        onStopGeneration: () => {},
      })
    );
    expect(openHtml).toContain("Voice Conversation");
    expect(openHtml).toContain("Minimize voice panel");
  });

  it("renders MapsVoiceAssistant with accessible Mute toggle and text fallback", () => {
    const html = renderToStaticMarkup(
      React.createElement(MapsVoiceAssistant, {
        onSearchQuery: () => {},
        onNearbySearch: () => {},
      })
    );
    expect(html).toContain("Maps Voice Assistant");
    expect(html).toContain("Voice Search");
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain("Voice command or text fallback");
    expect(html).toContain("Run");
  });
});
