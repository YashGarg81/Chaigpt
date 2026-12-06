import { isImageMime } from "./validation";

export type AttachmentInputKind = "image" | "pdf_binary" | "text" | "skip";

export interface RoutableAttachment {
  mimeType: string;
  extractedText?: string | null;
}

/**
 * W4: Decides how a stored attachment reaches the model.
 *
 * - Images always go as native multimodal bytes (existing model vision).
 * - PDFs with no extractable text (scanned) go as native document bytes.
 * - Everything else with extracted text goes as text.
 * - Anything unreadable is skipped rather than sent as an empty part.
 *
 * Pure decision function so the routing contract is directly testable.
 */
export function classifyAttachmentInput(
  attachment: RoutableAttachment
): AttachmentInputKind {
  if (isImageMime(attachment.mimeType)) return "image";
  if (attachment.mimeType === "application/pdf" && !attachment.extractedText?.trim()) {
    return "pdf_binary";
  }
  if (attachment.extractedText?.trim()) return "text";
  return "skip";
}
