import { prisma } from "@/lib/db";

export const SHAREABLE_MESSAGE_ROLES = new Set(["user", "assistant"] as const);
type ShareableRole = "user" | "assistant";

export interface SanitizedSharedMessage {
  id?: string;
  role: ShareableRole;
  content: string;
  createdAt?: string;
  attachments?: Array<{ originalName: string; mimeType: string; sizeBytes: number }>;
}

function safeContent(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/**
 * Strict allowlist. Unknown roles are OMITTED, never converted to `user`.
 * Internal parts/metadata are stripped. Only safe visible text + optional safe
 * attachment metadata are kept. Role filtering cannot infer original role for
 * legacy collapsed snapshots; caller re-checks source DB role when possible.
 */
export function sanitizeSharedMessage(m: unknown): SanitizedSharedMessage | null {
  if (!m || typeof m !== "object") return null;
  const o = m as Record<string, unknown>;
  const role = o.role;
  if (role !== "user" && role !== "assistant") return null; // system/tool/unknown -> drop
  const content = safeContent(o.content);
  const id = typeof o.id === "string" ? o.id : undefined;
  const createdAt = typeof o.createdAt === "string" ? o.createdAt : undefined;
  const attachments = Array.isArray(o.attachments)
    ? (o.attachments as Array<Record<string, unknown>>)
        .filter((a) => a && typeof a.originalName === "string" && typeof a.mimeType === "string")
        .map((a) => ({
          originalName: String(a.originalName).slice(0, 255),
          mimeType: String(a.mimeType).slice(0, 255),
          sizeBytes: typeof a.sizeBytes === "number" ? a.sizeBytes : 0,
        }))
    : undefined;
  return { ...(id ? { id } : {}), role, content, ...(createdAt ? { createdAt } : {}), ...(attachments ? { attachments } : {}) };
}

export function sanitizeSharedSnapshot(input: unknown): {
  title: string;
  branchId: string;
  messages: SanitizedSharedMessage[];
} {
  const o = (input ?? {}) as Record<string, unknown>;
  const title = typeof o.title === "string" ? o.title : "Shared Conversation";
  const branchId = typeof o.branchId === "string" ? o.branchId : "main";
  const messages = Array.isArray(o.messages)
    ? o.messages.map(sanitizeSharedMessage).filter((m): m is SanitizedSharedMessage => m !== null)
    : [];
  return { title, branchId, messages };
}

/** Re-read source `Message.role` to drop legacy collapsed SYSTEM/TOOL rows. */
export async function filterSnapshotBySourceRoles(
  conversationId: string,
  snapshot: unknown
): Promise<ReturnType<typeof sanitizeSharedSnapshot>> {
  const clean = sanitizeSharedSnapshot(snapshot);
  const ids = clean.messages.map((m) => m.id).filter((id): id is string => Boolean(id));
  if (ids.length === 0) return { ...clean, messages: [] };
  const rows = await prisma.message.findMany({
    where: { conversationId, id: { in: ids } },
    select: { id: true, role: true, supersededAt: true },
  });
  const roleById = new Map(rows.map((r) => [r.id, { role: r.role, supersededAt: r.supersededAt }]));
  const messages = clean.messages.filter((m) => {
    if (!m.id) return false; // cannot verify original role -> omit
    const src = roleById.get(m.id);
    if (!src) return false; // cannot verify -> omit
    if (src.supersededAt) return false;
    return src.role === "USER" || src.role === "ASSISTANT"; // Prisma enum
  });
  return { ...clean, messages };
}

export async function isSourceConversationActive(conversationId: string): Promise<boolean> {
  const conv = await prisma.conversation.findFirst({
    where: { id: conversationId, deletedAt: null },
    select: { id: true },
  });
  return Boolean(conv);
}
