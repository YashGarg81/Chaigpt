import { isImageMime, validateMagicBytes } from "@/features/attachments/utils/validation";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export function validateOlaImageBuffer(input: {
  status: number;
  contentType: string | null;
  contentLength?: string | null;
  contentRange?: string | null;
  buf: Buffer;
}): { buf: Buffer; contentType: string } {
  const contentType = input.contentType?.split(";")[0].trim().toLowerCase();
  if (input.status !== 200 || input.contentRange) {
    throw new Error("Ola Maps returned an unsupported image response");
  }
  if (!contentType || !isImageMime(contentType)) {
    throw new Error("Ola Maps returned an unsupported image response");
  }
  if (Number(input.contentLength) > MAX_IMAGE_BYTES) {
    throw new Error("Ola Maps image exceeds the size limit");
  }
  if (input.buf.length > MAX_IMAGE_BYTES) {
    throw new Error("Ola Maps image exceeds the size limit");
  }
  if (!input.buf.length) throw new Error("Ola Maps returned an empty image");
  if (!validateMagicBytes(input.buf, contentType)) {
    throw new Error("Ola Maps image does not match its media type");
  }
  return { buf: input.buf, contentType };
}

export async function readOlaImage(response: Response) {
  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (!response.body) throw new Error("Ola Maps returned no image body");

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (response.status !== 200 || response.headers.has("content-range") ||
        !contentType || !isImageMime(contentType)) {
      throw new Error("Ola Maps returned an unsupported image response");
    }
    if (Number(response.headers.get("content-length")) > MAX_IMAGE_BYTES) {
      throw new Error("Ola Maps image exceeds the size limit");
    }
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_IMAGE_BYTES) throw new Error("Ola Maps image exceeds the size limit");
      chunks.push(value);
    }
    if (!size) throw new Error("Ola Maps returned an empty image");
    const buf = Buffer.concat(chunks, size);
    if (!validateMagicBytes(buf, contentType)) {
      throw new Error("Ola Maps image does not match its media type");
    }
    return { buf, contentType };
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
