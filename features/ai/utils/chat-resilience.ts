export type RedisLockState = "acquired" | "contended" | "unavailable";

export function resolveRedisLockState(acquired: string | null): RedisLockState {
  if (acquired === null) return "unavailable";
  if (acquired === "OK") return "acquired";
  return "contended";
}

export function parseClientChatMessage(value: unknown, maxParts: number) {
  if (!value || typeof value !== "object") return null;
  const { id, role, parts } = value as Record<string, unknown>;
  if (role !== "user" || typeof id !== "string" || !id || id.length > 100 ||
      !Array.isArray(parts) || parts.length === 0 || parts.length > maxParts) return null;

  const textParts: { type: "text"; text: string }[] = [];
  for (const part of parts) {
    if (!part || typeof part !== "object" || part.type !== "text" ||
        typeof part.text !== "string") return null;
    textParts.push({ type: "text", text: part.text });
  }
  return { id, role: "user" as const, parts: textParts };
}

export function prepareChatHistory<T extends { id: string; role: string }>(
  stored: T[],
  incoming: T
) {
  const index = stored.findIndex((message) => message.id === incoming.id);
  if (index < 0) {
    return { messages: [...stored, incoming], supersededIds: [], alreadySaved: false };
  }
  if (stored[index].role !== "user") return null;
  return {
    messages: stored.slice(0, index + 1),
    supersededIds: stored.slice(index + 1).map((message) => message.id),
    alreadySaved: true,
  };
}
