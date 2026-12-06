export function parseTaskCommand(input: string): { title: string; dueAt?: Date } | null {
  const match = input.trim().match(/^(?:add|create)\s+(?:a\s+)?task\s+to\s+(.+?)(?:\s+by\s+(today|tomorrow|monday|friday))?$/i);
  if (!match) return null;
  const due = match[2]?.toLowerCase(); let dueAt: Date | undefined;
  if (due) { dueAt = new Date(); if (due === "tomorrow") dueAt.setDate(dueAt.getDate() + 1); else if (due === "monday") { const offset = (8 - dueAt.getDay()) % 7 || 7; dueAt.setDate(dueAt.getDate() + offset); } else if (due === "friday") { const offset = (12 - dueAt.getDay()) % 7 || 7; dueAt.setDate(dueAt.getDate() + offset); } dueAt.setHours(17, 0, 0, 0); }
  return { title: match[1].trim().slice(0, 300), ...(dueAt ? { dueAt } : {}) };
}
