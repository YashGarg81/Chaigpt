export const MAX_AUDIO_SIZE_BYTES = Number(
  process.env.MAX_AUDIO_UPLOAD_BYTES || 25 * 1024 * 1024
);
export const MAX_AUDIO_DURATION_SECONDS = Number(
  process.env.MAX_AUDIO_DURATION_SECONDS || 7200
);

export const ALLOWED_AUDIO_EXTENSIONS = new Set([
  ".mp3",
  ".wav",
  ".m4a",
  ".aac",
  ".ogg",
  ".flac",
  ".webm",
]);

export const ALLOWED_AUDIO_MIMES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/aac",
  "audio/adts",
  "audio/vnd.dlna.adts",
  "audio/ogg",
  "audio/flac",
  "audio/webm",
]);

export function sanitizeAudioFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "audio";
}

export function detectAudioSignature(bytes: Uint8Array): string | null {
  if (bytes.length < 4) return null;
  // WAV: RIFF....WAVE
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46
  ) {
    return "wav";
  }
  // OGG: OggS
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return "ogg";
  }
  // FLAC: fLaC
  if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
    return "flac";
  }
  // WebM: EBML 1A 45 DF A3
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return "webm";
  }
  // MP3: ID3 or frame sync FF FB / FF F3 / FF F2
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
    (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  ) {
    return "mp3";
  }
  // M4A/MP4: ....ftyp
  if (
    bytes.length >= 8 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return "m4a";
  }
  return null;
}

export function validateAudioUpload(params: {
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
}): { valid: true; sanitizedFilename: string; signature: string } | { valid: false; error: string } {
  const { filename, mimeType, bytes } = params;
  if (!filename || filename.includes("\0")) {
    return { valid: false, error: "Invalid filename." };
  }
  if (bytes.length === 0) {
    return { valid: false, error: "Audio file is empty." };
  }
  if (bytes.length > MAX_AUDIO_SIZE_BYTES) {
    return { valid: false, error: `Audio file exceeds ${MAX_AUDIO_SIZE_BYTES} bytes.` };
  }
  const ext = filename.slice(filename.lastIndexOf(".")).toLowerCase();
  if (!ALLOWED_AUDIO_EXTENSIONS.has(ext)) {
    return { valid: false, error: `Unsupported audio extension: ${ext}` };
  }
  if (!ALLOWED_AUDIO_MIMES.has(mimeType.toLowerCase())) {
    return { valid: false, error: `Unsupported audio MIME type: ${mimeType}` };
  }
  const sig = detectAudioSignature(bytes);
  if (!sig) {
    return { valid: false, error: "Invalid or unrecognized audio file signature." };
  }
  return { valid: true, sanitizedFilename: sanitizeAudioFilename(filename), signature: sig };
}

export function validateAudioDuration(durationSeconds: number | null | undefined): {
  valid: boolean;
  error?: string;
} {
  if (durationSeconds === null || durationSeconds === undefined) return { valid: true };
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return { valid: false, error: "Invalid audio duration." };
  }
  if (durationSeconds > MAX_AUDIO_DURATION_SECONDS) {
    return {
      valid: false,
      error: `Audio duration exceeds maximum ${MAX_AUDIO_DURATION_SECONDS} seconds.`,
    };
  }
  return { valid: true };
}
