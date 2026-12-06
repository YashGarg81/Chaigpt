import crypto from "node:crypto";

export const SHARE_IDEMPOTENCY_PENDING_TTL_SECONDS = 60;
export const SHARE_IDEMPOTENCY_COMPLETED_TTL_SECONDS = 24 * 60 * 60;

export const PENDING_PREFIX = "pending:";
export const DONE_PREFIX = "done:";
export const CREATED_PREFIX = "created:";

/** Atomically mark DB committed but not completed, preserving owner + conversation id. */
export const RECORD_CREATED_LUA =
  "if redis.call('get', KEYS[1]) == ARGV[1] then redis.call('set', KEYS[1], ARGV[2], 'EX', tonumber(ARGV[3])) return 1 else return 0 end";

/** Atomic compare-and-delete: only release a lock if we still own it. */
export const RELEASE_PENDING_LUA =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

/** Atomically mark completed only if we still own the pending lock. */
export const COMPLETE_LUA =
  "if redis.call('get', KEYS[1]) == ARGV[1] then redis.call('set', KEYS[1], ARGV[2], 'EX', tonumber(ARGV[3])) return 1 else return 0 end";

export function newPendingToken(): string {
  return `${PENDING_PREFIX}${crypto.randomUUID()}`;
}

export function doneValue(conversationId: string): string {
  return `${DONE_PREFIX}${conversationId}`;
}

export function createdValue(ownerToken: string, conversationId: string): string {
  return `${CREATED_PREFIX}${ownerToken}:${conversationId}`;
}

export function isCreated(v: unknown): boolean {
  return typeof v === "string" && v.startsWith(CREATED_PREFIX);
}

export function createdConversationId(v: unknown): string | null {
  if (typeof v !== "string" || !v.startsWith(CREATED_PREFIX)) return null;
  const rest = v.slice(CREATED_PREFIX.length);
  const idx = rest.lastIndexOf(":");
  return idx >= 0 ? rest.slice(idx + 1) || null : null;
}

export function isPending(v: unknown): boolean {
  return typeof v === "string" && v.startsWith(PENDING_PREFIX);
}

export function completedConversationId(v: unknown): string | null {
  if (typeof v !== "string") return null;
  if (v.startsWith(DONE_PREFIX)) return v.slice(DONE_PREFIX.length) || null;
  return null;
}

// Minimal Redis surface used (so it can be tested without a live server).
export interface RedisLike {
  set(key: string, value: string, opts?: { nx?: boolean; ex?: number }): Promise<unknown>;
  get(key: string): Promise<unknown>;
  eval(script: string, keys: string[], args: Array<string | number>): Promise<unknown>;
}
