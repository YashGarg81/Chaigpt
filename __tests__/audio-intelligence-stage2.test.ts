import { describe, expect, it } from "bun:test";
import {
  MAX_AUDIO_DURATION_SECONDS,
  sanitizeAudioFilename,
  validateAudioDuration,
} from "../features/audio/utils/validation";

describe("Audio Intelligence — Stage 2 Security & Validation", () => {
  it("enforces audio duration limits and rejects invalid durations", () => {
    expect(validateAudioDuration(120).valid).toBe(true);
    expect(validateAudioDuration(0).valid).toBe(false);
    expect(validateAudioDuration(-5).valid).toBe(false);
    expect(validateAudioDuration(MAX_AUDIO_DURATION_SECONDS + 1).valid).toBe(false);
  });

  it("sanitizes path traversal and unsafe characters in filenames", () => {
    const safe = sanitizeAudioFilename("../../etc/passwd?.wav");
    expect(safe).not.toContain("/");
    expect(safe).not.toContain("?");
  });
});
