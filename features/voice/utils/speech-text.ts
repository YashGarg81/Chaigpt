/**
 * Strips markdown formatting, code fences, and URLs so TTS speaks clean prose.
 */
export function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/<\/?s>/gi, "")
    .replace(/```[\s\S]*?```/g, " Code block omitted. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~>-]{1,3}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Splits text into complete sentences for ordered chunked TTS playback.
 */
export function splitIntoSpeechSentences(text: string): string[] {
  const cleaned = stripMarkdownForSpeech(text);
  if (!cleaned) return [];
  return cleaned
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}
