import crypto from "node:crypto";
import path from "node:path";

export const MAX_IMAGE_PROMPT_CHARS = 2000;
export const MAX_SOURCE_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_OUTPUT_IMAGE_BYTES = 30 * 1024 * 1024;
export const MAX_VARIATIONS = 4;
export const DAILY_IMAGE_GENERATION_LIMIT = 20;

export type ImageGenerationKindInput =
  | "TEXT_TO_IMAGE"
  | "IMAGE_EDIT"
  | "BACKGROUND_EDIT"
  | "VARIATION";

export type ImageStudioInput = {
  kind: ImageGenerationKindInput;
  prompt: string;
  size: "1024x1024" | "1024x1536" | "1536x1024";
  quality: "low" | "medium" | "high";
  outputFormat: "png" | "webp";
  background: "auto" | "opaque" | "transparent";
  variationCount: number;
  sourceAttachmentId?: string;
  parentId?: string;
};

export function parseImageStudioInput(raw: Record<string, unknown>): {
  data: ImageStudioInput;
} | { error: string } {
  const kind = typeof raw.kind === "string" ? raw.kind : "TEXT_TO_IMAGE";
  if (!["TEXT_TO_IMAGE", "IMAGE_EDIT", "BACKGROUND_EDIT", "VARIATION"].includes(kind)) {
    return { error: "Unsupported image operation" };
  }
  const prompt = typeof raw.prompt === "string" ? raw.prompt.trim() : "";
  if (!prompt) return { error: "Prompt is required" };
  if (prompt.length > MAX_IMAGE_PROMPT_CHARS) {
    return { error: `Prompt exceeds ${MAX_IMAGE_PROMPT_CHARS} characters` };
  }

  const size = raw.size ?? "1024x1024";
  if (!["1024x1024", "1024x1536", "1536x1024"].includes(String(size))) {
    return { error: "Unsupported output size" };
  }
  const quality = raw.quality ?? "medium";
  if (!["low", "medium", "high"].includes(String(quality))) {
    return { error: "Unsupported quality" };
  }
  const outputFormat = raw.outputFormat ?? "png";
  if (!["png", "webp"].includes(String(outputFormat))) {
    return { error: "Unsupported output format" };
  }
  const background = raw.background ?? "auto";
  if (!["auto", "opaque", "transparent"].includes(String(background))) {
    return { error: "Unsupported background setting" };
  }

  const variationCount = typeof raw.variationCount === "number"
    ? Math.floor(raw.variationCount)
    : 1;
  if (!Number.isInteger(variationCount) || variationCount < 1 || variationCount > MAX_VARIATIONS) {
    return { error: `Variations must be from 1 to ${MAX_VARIATIONS}` };
  }

  const sourceAttachmentId = typeof raw.sourceAttachmentId === "string"
    ? raw.sourceAttachmentId.trim()
    : undefined;
  const parentId = typeof raw.parentId === "string"
    ? raw.parentId.trim()
    : undefined;

  return {
    data: {
      kind: kind as ImageGenerationKindInput,
      prompt,
      size: size as ImageStudioInput["size"],
      quality: quality as ImageStudioInput["quality"],
      outputFormat: outputFormat as ImageStudioInput["outputFormat"],
      background: background as ImageStudioInput["background"],
      variationCount,
      sourceAttachmentId: sourceAttachmentId || undefined,
      parentId: parentId || undefined,
    },
  };
}

export function validateSourceImageName(rawName: string, buffer: Buffer): {
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  ext: "png" | "jpg" | "webp";
} {
  if (!buffer.length) throw new Error("Source image is empty");
  if (buffer.length > MAX_SOURCE_IMAGE_BYTES) throw new Error("Source image exceeds 20 MB");

  const ext = path.extname(rawName).slice(1).toLowerCase();
  if (ext === "png" || ext === "jpg" || ext === "jpeg") {
    if (ext === "png" && buffer.length >= 8 &&
      buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      return { mimeType: "image/png", ext: "png" };
    }
    if (ext !== "png" && buffer.length >= 3 &&
      buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return { mimeType: "image/jpeg", ext: ext === "jpeg" ? "jpg" : "jpg" };
    }
  }
  if (ext === "webp" && buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    return { mimeType: "image/webp", ext: "webp" };
  }
  throw new Error("Source must be a valid PNG, JPEG or WebP image");
}

export function validateGeneratedImage(buffer: Buffer): {
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  checksum: string;
} {
  if (!buffer.length) throw new Error("Generated image is empty");
  if (buffer.length > MAX_OUTPUT_IMAGE_BYTES) throw new Error("Generated image exceeds 30 MB");

  let mimeType: "image/png" | "image/jpeg" | "image/webp";
  if (buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    mimeType = "image/png";
  } else if (buffer.length >= 3 &&
    buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    mimeType = "image/jpeg";
  } else if (buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    mimeType = "image/webp";
  } else {
    throw new Error("Provider returned invalid PNG, JPEG or WebP output");
  }

  return {
    mimeType,
    checksum: crypto.createHash("sha256").update(buffer).digest("hex"),
  };
}

export function imageGenerationStorageKey(ownerId: string, generationId: string, name: string): string {
  const safeName = name.replace(/[^a-zA-Z0-9.-]/g, "-").slice(0, 120) || "image";
  return `image-generations/${ownerId}/${generationId}/${safeName}`;
}
