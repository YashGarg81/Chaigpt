import { prisma } from "@/lib/db";

export type MemoryCategory =
  | "preferences"
  | "projects"
  | "workflows"
  | "technical_decisions"
  | "learning_goals"
  | "instructions";

export interface MemoryEntry {
  id: string;
  userId: string;
  category: MemoryCategory;
  content: string;
  sourceConversationId?: string | null;
  updatedAt: string;
}

const SENSITIVE_MEMORY_RE =
  /\b(password|secret|api[_ -]?key|token|ssn|credit card|private key)\b/i;

/**
 * 7.2: Stores or updates a user-scoped non-sensitive memory, preventing duplicates
 * and rejecting sensitive credential-like content.
 */
export function upsertUserMemory(
  store: MemoryEntry[],
  input: {
    userId: string;
    category: MemoryCategory;
    content: string;
    sourceConversationId?: string | null;
  }
): { accepted: boolean; reason?: string; store: MemoryEntry[] } {
  const clean = input.content.trim().slice(0, 500);
  if (!clean) {
    return { accepted: false, reason: "Memory content is empty", store };
  }
  if (SENSITIVE_MEMORY_RE.test(clean)) {
    return { accepted: false, reason: "Sensitive data cannot be stored in memory", store };
  }

  const existingIdx = store.findIndex(
    (m) =>
      m.userId === input.userId &&
      m.category === input.category &&
      m.content.toLowerCase() === clean.toLowerCase()
  );
  const now = new Date().toISOString();
  if (existingIdx >= 0) {
    const next = [...store];
    next[existingIdx] = { ...next[existingIdx], updatedAt: now };
    return { accepted: true, store: next };
  }

  return {
    accepted: true,
    store: [
      ...store,
      {
        id: crypto.randomUUID(),
        userId: input.userId,
        category: input.category,
        content: clean,
        sourceConversationId: input.sourceConversationId ?? null,
        updatedAt: now,
      },
    ],
  };
}

/**
 * Retrieves user-scoped memories matching a query without leaking other users' data.
 */
export function retrieveRelevantMemories(
  store: MemoryEntry[],
  userId: string,
  query: string,
  limit = 5
): MemoryEntry[] {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 2);
  if (terms.length === 0) return [];

  return store
    .filter((m) => m.userId === userId)
    .map((m) => {
      const lower = m.content.toLowerCase();
      const score = terms.reduce((acc, t) => acc + (lower.includes(t) ? 1 : 0), 0);
      return { m, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.m);
}

/**
 * Deletes a user-owned memory entry by ID.
 */
export function deleteUserMemory(
  store: MemoryEntry[],
  userId: string,
  memoryId: string
): { deleted: boolean; store: MemoryEntry[] } {
  const target = store.find((m) => m.id === memoryId);
  if (!target || target.userId !== userId) {
    return { deleted: false, store };
  }
  return { deleted: true, store: store.filter((m) => m.id !== memoryId) };
}

/**
 * Persists or updates a user-scoped non-sensitive memory in PostgreSQL.
 */
export async function upsertUserMemoryDb(input: {
  userId: string;
  category: MemoryCategory;
  content: string;
  sourceConversationId?: string | null;
}): Promise<{ accepted: boolean; reason?: string; memory?: MemoryEntry }> {
  const clean = input.content.trim().slice(0, 500);
  if (!clean) {
    return { accepted: false, reason: "Memory content is empty" };
  }
  if (SENSITIVE_MEMORY_RE.test(clean)) {
    return { accepted: false, reason: "Sensitive data cannot be stored in memory" };
  }

  const existing = await prisma.userMemory.findFirst({
    where: {
      userId: input.userId,
      category: input.category,
      content: { equals: clean, mode: "insensitive" },
    },
  });

  const row = existing
    ? await prisma.userMemory.update({
        where: { id: existing.id },
        data: {
          sourceConversationId: input.sourceConversationId ?? existing.sourceConversationId,
        },
      })
    : await prisma.userMemory.create({
        data: {
          userId: input.userId,
          category: input.category,
          content: clean,
          sourceConversationId: input.sourceConversationId ?? null,
        },
      });

  return {
    accepted: true,
    memory: {
      id: row.id,
      userId: row.userId,
      category: row.category as MemoryCategory,
      content: row.content,
      sourceConversationId: row.sourceConversationId,
      updatedAt: row.updatedAt.toISOString(),
    },
  };
}

/** Lists all persisted memories for a user. */
export async function listUserMemoriesDb(userId: string, limit = 50): Promise<MemoryEntry[]> {
  const rows = await prisma.userMemory.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    take: Math.min(Math.max(limit, 1), 100),
  });
  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    category: row.category as MemoryCategory,
    content: row.content,
    sourceConversationId: row.sourceConversationId,
    updatedAt: row.updatedAt.toISOString(),
  }));
}

/** Retrieves relevant persisted memories for a user query. */
export async function retrieveRelevantMemoriesDb(
  userId: string,
  query: string,
  limit = 5
): Promise<MemoryEntry[]> {
  const rows = await listUserMemoriesDb(userId, 100);
  return retrieveRelevantMemories(rows, userId, query, limit);
}

/** Deletes a user-owned persisted memory entry by ID. */
export async function deleteUserMemoryDb(userId: string, memoryId: string): Promise<boolean> {
  const result = await prisma.userMemory.deleteMany({
    where: { id: memoryId, userId },
  });
  return result.count > 0;
}
