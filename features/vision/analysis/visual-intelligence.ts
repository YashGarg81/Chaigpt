const ALLOWED_IMAGE_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/**
 * 7.7: Validates uploaded image metadata before passing to existing model vision capabilities.
 */
export function validateImageInput(mimeType: string, byteLength: number): {
  valid: boolean;
  reason?: string;
} {
  if (!ALLOWED_IMAGE_MIME.has(mimeType.toLowerCase())) {
    return { valid: false, reason: `Unsupported image type: ${mimeType}` };
  }
  if (byteLength <= 0 || byteLength > MAX_IMAGE_BYTES) {
    return { valid: false, reason: "Image size must be between 1 byte and 10 MB." };
  }
  return { valid: true };
}
