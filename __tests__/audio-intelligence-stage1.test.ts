import { describe, expect, it } from "bun:test";
import { validateAudioUpload } from "../features/audio/utils/validation";
import {
  exportTranscriptJson,
  exportTranscriptSrt,
  exportTranscriptTxt,
  exportTranscriptVtt,
} from "../features/audio/utils/exporters";
import {
  ProviderNotConfiguredError,
  WhisperCompatibleProvider,
} from "../features/audio/services/transcription-provider";

describe("Audio Intelligence — Stage 1", () => {
  it("validates WAV and AAC ADTS magic bytes and rejects spoofed/invalid audio", () => {
    const wavBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00]);
    const ok = validateAudioUpload({
      filename: "meeting.wav",
      mimeType: "audio/wav",
      bytes: wavBytes,
    });
    expect(ok.valid).toBe(true);

    const aacAdts = validateAudioUpload({
      filename: "voice.aac",
      mimeType: "audio/vnd.dlna.adts",
      bytes: new Uint8Array([0xff, 0xf1, 0x50, 0x80]),
    });
    expect(aacAdts.valid).toBe(true);

    const badSig = validateAudioUpload({
      filename: "fake.wav",
      mimeType: "audio/wav",
      bytes: new Uint8Array([0x00, 0x01, 0x02, 0x03]),
    });
    expect(badSig.valid).toBe(false);

    const badExt = validateAudioUpload({
      filename: "script.exe",
      mimeType: "audio/wav",
      bytes: wavBytes,
    });
    expect(badExt.valid).toBe(false);
  });

  it("exports TXT, SRT, VTT, and JSON preserving speakers and timestamps", () => {
    const segments = [
      { speakerLabel: "Speaker 1", startTime: 0, endTime: 4.5, text: "Hello everyone." },
      { speakerLabel: "Speaker 2", startTime: 5, endTime: 9.25, text: "Let's begin." },
    ];
    expect(exportTranscriptTxt(segments)).toContain("Speaker 1: Hello everyone.");
    expect(exportTranscriptSrt(segments)).toContain("00:00:00,000 --> 00:00:04,500");
    expect(exportTranscriptVtt(segments)).toStartWith("WEBVTT");
    expect(exportTranscriptJson({ recordingId: "rec_1", language: "en", segments })).toContain(
      '"recordingId": "rec_1"'
    );
  });

  it("reports explicit capabilities and throws ProviderNotConfiguredError when unconfigured", async () => {
    const prev = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const provider = new WhisperCompatibleProvider();
      expect(provider.supportsDiarization).toBe(false);
      expect(provider.isConfigured()).toBe(false);
      await expect(
        provider.transcribe({
          bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46]),
          filename: "a.wav",
          mimeType: "audio/wav",
        })
      ).rejects.toBeInstanceOf(ProviderNotConfiguredError);
    } finally {
      if (prev !== undefined) process.env.OPENAI_API_KEY = prev;
    }
  });
});
