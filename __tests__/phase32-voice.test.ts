import { describe, expect, it } from "bun:test";
import {
  splitIntoSpeechSentences,
  stripMarkdownForSpeech,
} from "../features/voice/utils/speech-text";
import {
  DEFAULT_VOICE_PREFERENCES,
  VOICE_PERSONALITIES,
} from "../features/voice/types/voice";
import { getAvailableVoices, SpeechQueue } from "../features/voice/adapters/tts-adapter";

describe("Phase 32: Real-Time Voice Conversation", () => {
  it("strips markdown, code blocks, and URLs for clean TTS speech", () => {
    const raw = "## API Guide\nUse `fetch()` with [docs](https://example.com).\n```ts\nconst x = 1;\n```";
    const cleaned = stripMarkdownForSpeech(raw);
    expect(cleaned).not.toContain("```");
    expect(cleaned).not.toContain("https://example.com");
    expect(cleaned).toContain("API Guide");
    expect(cleaned).toContain("Code block omitted.");
  });

  it("splits English and Hindi text into ordered sentences", () => {
    const sentences = splitIntoSpeechSentences(
      "API is simple. यह बहुत आसान है। Let's try!"
    );
    expect(sentences).toEqual([
      "API is simple.",
      "यह बहुत आसान है।",
      "Let's try!",
    ]);
  });

  it("defines 5 voice personalities and valid defaults", () => {
    expect(VOICE_PERSONALITIES.length).toBeGreaterThanOrEqual(5);
    expect(DEFAULT_VOICE_PREFERENCES.language).toBe("en-IN");
    expect(DEFAULT_VOICE_PREFERENCES.personalityId).toBe("natural");
  });

  it("increments generationId on interrupt to prevent stale playback", () => {
    const queue = new SpeechQueue();
    const g1 = queue.speak({
      text: "Hello world.",
      language: "en-IN",
      personality: VOICE_PERSONALITIES[0],
    });
    queue.interrupt();
    const g2 = queue.speak({
      text: "New turn.",
      language: "en-IN",
      personality: VOICE_PERSONALITIES[0],
    });
    expect(g2).toBeGreaterThan(g1);
  });

  it("safely returns empty voice list in non-browser environment", () => {
    expect(getAvailableVoices("en-IN")).toEqual([]);
  });

  it("sanitizes </S> and <S> artifacts without corrupting normal text", () => {
    expect(stripMarkdownForSpeech("I 123 </S>")).toBe("I 123");
    expect(stripMarkdownForSpeech("<S>Hello ChaiGPT</S>")).toBe("Hello ChaiGPT");
  });
});
