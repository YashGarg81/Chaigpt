/**
 * Neutralizes CSV formula injection (cells starting with =, +, -, @, tab, or CR).
 */
export function sanitizeCsvCell(value: string): string {
  const trimmed = value.replace(/\r?\n/g, " ");
  if (/^[=+\-@\t\r]/.test(trimmed)) {
    return `'${trimmed}`;
  }
  return trimmed;
}

export interface AuthorizedFileChunk {
  fileId: string;
  userId: string;
  filename: string;
  content: string;
}

/** 7.6: Builds an owner-scoped multi-file context with explicit filename citations. */
export function buildMultiFileContext(
  files: AuthorizedFileChunk[],
  userId: string,
  maxChars = 12_000
): { contextText: string; citedFiles: string[] } {
  const owned = files.filter((f) => f.userId === userId && f.content.trim().length > 0);
  const citedFiles: string[] = [];
  const parts: string[] = [];
  let total = 0;

  for (const f of owned) {
    const block = `[File: ${f.filename}]\n${f.content.trim()}`;
    if (total + block.length > maxChars) break;
    parts.push(block);
    citedFiles.push(f.filename);
    total += block.length;
  }

  return {
    contextText: parts.join("\n\n"),
    citedFiles,
  };
}
