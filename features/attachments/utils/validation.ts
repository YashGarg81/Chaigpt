import path from "node:path";

export const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_FILES_PER_MESSAGE = 5;
export const MAX_COMBINED_BYTES_PER_MESSAGE = 50 * 1024 * 1024; // 50 MB

// W4: aggregate per-conversation ceilings so abandoned composer uploads and
// long threads cannot grow attachment storage without bound.
export const MAX_ATTACHMENTS_PER_CONVERSATION = 50;
export const MAX_CONVERSATION_ATTACHMENT_BYTES = 200 * 1024 * 1024; // 200 MB

export const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "text/csv",
  "image/png",
  "image/jpeg",
  "image/webp",
]);

export const EXTENSION_TO_MIME: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  csv: "text/csv",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

export function isImageMime(mimeType: string): boolean {
  return mimeType === "image/png" || mimeType === "image/jpeg" || mimeType === "image/webp";
}

/**
 * W4: aggregate conversation ceiling. Returns a human-readable reason when the
 * next upload would breach it, or null when it fits.
 */
export function getConversationLimitViolation(
  existingCount: number,
  existingBytes: number,
  incomingBytes: number
): string | null {
  const count = Number.isFinite(existingCount) ? existingCount : 0;
  const bytes = Number.isFinite(existingBytes) ? Math.max(0, existingBytes) : 0;
  const incoming = Number.isFinite(incomingBytes)
    ? Math.max(0, incomingBytes)
    : 0;

  if (count + 1 > MAX_ATTACHMENTS_PER_CONVERSATION) {
    return `This conversation cannot hold more than ${MAX_ATTACHMENTS_PER_CONVERSATION} attachments`;
  }
  if (bytes + incoming > MAX_CONVERSATION_ATTACHMENT_BYTES) {
    return `This conversation cannot hold more than ${Math.round(
      MAX_CONVERSATION_ATTACHMENT_BYTES / (1024 * 1024)
    )} MB of attachments`;
  }
  return null;
}

export function exceedsCombinedAttachmentLimit(
  sizes: number[]
): boolean {
  const combinedSize = sizes.reduce(
    (sum, size) => sum + (Number.isFinite(size) ? Math.max(0, Math.floor(size)) : 0),
    0
  );
  return combinedSize > MAX_COMBINED_BYTES_PER_MESSAGE;
}

/** Sanitizes an uploaded filename, rejecting null bytes and path traversal. */
export function sanitizeOriginalFilename(rawName: string): string {
  if (!rawName || rawName.includes("\0")) {
    throw new Error("Invalid filename");
  }
  const base = path.basename(rawName).trim();
  const cleaned = base.replace(/[\x00-\x1F<>:"/\\|?*]/g, "_");
  if (!cleaned || cleaned === "." || cleaned === "..") {
    throw new Error("Invalid filename");
  }
  return cleaned.slice(0, 180);
}

/** Signatures that must never appear behind a plain-text extension. */
const TEXT_EXTENSION_BINARY_SIGNATURES = [
  "%PDF-",
  "PK\u0003\u0004",
  "GIF87a",
  "GIF89a",
  "RIFF",
  "\u0089PNG",
  "\u00ff\u00d8\u00ff",
];

/** Validates file magic bytes against the expected MIME type. */
export function validateMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length === 0) return false;

  switch (mimeType) {
    case "application/pdf":
      return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
    case "image/png":
      return (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47
      );
    case "image/jpeg":
      return (
        buffer.length >= 3 &&
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
      );
    case "image/webp":
      return (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
        buffer.subarray(8, 12).toString("ascii") === "WEBP"
      );
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
    case "text/plain":
    case "text/csv": {
      // Reject binary / null-byte payloads masquerading as text
      const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
      if (sample.includes(0x00)) return false;
      // W4: a text extension must not carry another format's binary signature
      // (e.g. a real PDF renamed to .csv), which would otherwise pass the
      // null-byte check because those formats are ASCII until the binary body.
      const head = buffer.subarray(0, 8).toString("latin1");
      return !TEXT_EXTENSION_BINARY_SIGNATURES.some((sig) => head.startsWith(sig));
    }
    default:
      return false;
  }
}

/** Validates extension, size, and magic-byte signature for an uploaded file. */
export function validateUploadedFile(
  rawName: string,
  buffer: Buffer
): { safeName: string; ext: string; mimeType: string } {
  const safeName = sanitizeOriginalFilename(rawName);
  const ext = path.extname(safeName).slice(1).toLowerCase();

  if (ext === "doc") {
    throw new Error("Legacy .doc format is unsupported. Please convert to .docx or .pdf.");
  }

  const mimeType = EXTENSION_TO_MIME[ext];
  if (!mimeType || !ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new Error(`Unsupported file type: .${ext || "unknown"}`);
  }

  if (buffer.length === 0) {
    throw new Error("Empty files are not allowed");
  }
  if (buffer.length > MAX_FILE_SIZE_BYTES) {
    throw new Error("File exceeds 20 MB limit");
  }

  if (!validateMagicBytes(buffer, mimeType)) {
    throw new Error("File content does not match its extension");
  }

  return { safeName, ext, mimeType };
}
