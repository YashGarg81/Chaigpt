import type { Redis } from "@upstash/redis";

export const GENERATION_KEY_PREFIX = "chat:generation";
export const CANCELLATION_KEY_PREFIX = "chat:cancel";
export const CANCELLATION_EVENTS_KEY_PREFIX = "chat:cancel-events";
export const LOCK_OWNED_LUA = "if redis.call('get', KEYS[1]) == ARGV[1] then return 1 else return 0 end";
export const CANCEL_GENERATION_LUA = `
if redis.call('get', KEYS[1]) ~= ARGV[1] then return 0 end
local raw = redis.call('get', KEYS[2])
if not raw then return 0 end
local generation = cjson.decode(raw)
if generation['id'] ~= ARGV[3] or generation['conversationId'] ~= ARGV[2] or generation['lockToken'] ~= ARGV[1] then return 0 end
if generation['state'] ~= 'active' then return -1 end
generation['state'] = 'cancelling'
redis.call('set', KEYS[2], cjson.encode(generation), 'KEEPTTL')
local event = cjson.encode({ id = ARGV[3], conversationId = ARGV[2], cancelledAt = ARGV[4] })
redis.call('set', KEYS[3], event, 'EX', 180)
redis.call('rpush', KEYS[4], event)
redis.call('ltrim', KEYS[4], -50, -1)
redis.call('expire', KEYS[4], 180)
return 1
`;

export type GenerationState = "active" | "cancelling" | "cancelled" | "completed" | "stale";
export interface GenerationRecord {
  id: string;
  conversationId: string;
  lockKey: string;
  lockToken: string;
  state: GenerationState;
  createdAt: string;
  updatedAt: string;
  initiatedByUserId: string;
}

interface ActiveGeneration { conversationId: string; controller: AbortController }
const activeGenerations = new Map<string, ActiveGeneration>();
export const generationKey = (id: string) => `${GENERATION_KEY_PREFIX}:${id}`;
export const cancellationKey = (id: string) => `${CANCELLATION_KEY_PREFIX}:${id}`;
export const cancellationEventsKey = (conversationId: string) => `${CANCELLATION_EVENTS_KEY_PREFIX}:${conversationId}`;

export function registerLocalGeneration(id: string, conversationId: string, controller: AbortController) {
  activeGenerations.set(id, { conversationId, controller });
}
export function abortLocalGeneration(id: string, conversationId: string): boolean {
  const generation = activeGenerations.get(id);
  if (!generation || generation.conversationId !== conversationId) return false;
  generation.controller.abort();
  return true;
}
export function unregisterLocalGeneration(id: string) { activeGenerations.delete(id); }

export async function cancelGeneration(redis: Redis, input: { id: string; conversationId: string; lockKey: string; lockToken?: string; cancelledAt?: string }) {
  if (!input.lockToken) return 0;
  return redis.eval(CANCEL_GENERATION_LUA, [input.lockKey, generationKey(input.id), cancellationKey(input.id), cancellationEventsKey(input.conversationId)], [input.lockToken, input.conversationId, input.id, input.cancelledAt ?? new Date().toISOString()]) as Promise<number>;
}

export async function readGeneration(redis: Redis, id: string): Promise<GenerationRecord | null> {
  const value = await redis.get<GenerationRecord | string>(generationKey(id));
  if (!value) return null;
  if (typeof value !== "string") return value;
  try { return JSON.parse(value) as GenerationRecord; } catch { return null; }
}

export async function readCancellationEvents(redis: Redis, conversationId: string): Promise<Array<{ id: string; conversationId: string; cancelledAt: string }>> {
  const values = await redis.lrange<string>(cancellationEventsKey(conversationId), 0, -1);
  return values.map((value) => { try { return typeof value === "string" ? JSON.parse(value) : value; } catch { return null; } }).filter((value): value is { id: string; conversationId: string; cancelledAt: string } => Boolean(value && value.id && value.conversationId === conversationId && value.cancelledAt));
}

export async function readCancellation(redis: Redis, id: string): Promise<{ id: string; conversationId: string; cancelledAt: string } | null> {
  const value = await redis.get<{ id: string; conversationId: string; cancelledAt: string } | string>(cancellationKey(id));
  if (!value) return null;
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return null; }
}

const activeGenerationAborts = new Map<string, AbortController>();

export function registerActiveGenerationAbort(
  generationId: string,
  controller: AbortController
): () => void {
  activeGenerationAborts.set(generationId, controller);
  return () => {
    if (activeGenerationAborts.get(generationId) === controller) {
      activeGenerationAborts.delete(generationId);
    }
  };
}

export function abortActiveGeneration(generationId: string): boolean {
  const controller = activeGenerationAborts.get(generationId);
  if (!controller) return false;
  controller.abort();
  activeGenerationAborts.delete(generationId);
  return true;
}
