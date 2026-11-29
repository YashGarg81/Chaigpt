export type RedisLockState = "acquired" | "contended" | "unavailable";

export function resolveRedisLockState(acquired: string | null): RedisLockState {
  if (acquired === null) return "unavailable";
  if (acquired === "OK") return "acquired";
  return "contended";
}
