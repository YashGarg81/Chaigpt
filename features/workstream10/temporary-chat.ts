export function shouldPersistMemoryAndSummary(isTemporary?: boolean | null): boolean {
  return !isTemporary;
}
