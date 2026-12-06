import { REGISTERED_TOOL_NAMES } from "./tool-registry";

export interface AdminAuditEntry {
  id: string;
  timestamp: string;
  adminUserId: string;
  targetType: "provider" | "tool";
  targetId: string;
  action: string;
  details: Record<string, unknown>;
}

const disabledTools = new Set<string>();
const providerOverrides = new Map<
  string,
  { enabled?: boolean; timeoutMs?: number; maxRetries?: number }
>();
const auditLog: AdminAuditEntry[] = [];

function recordAudit(entry: Omit<AdminAuditEntry, "id" | "timestamp">) {
  auditLog.unshift({
    id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  });
  if (auditLog.length > 50) {
    auditLog.length = 50;
  }
}

export function getAdminAuditLog(): AdminAuditEntry[] {
  return [...auditLog];
}

export function isToolGloballyEnabled(toolName: string): boolean {
  return !disabledTools.has(toolName);
}

export function setToolGloballyEnabled(
  toolName: string,
  enabled: boolean,
  adminUserId: string
): boolean {
  if (!(REGISTERED_TOOL_NAMES as readonly string[]).includes(toolName)) {
    return false;
  }
  if (enabled) {
    disabledTools.delete(toolName);
  } else {
    disabledTools.add(toolName);
  }
  recordAudit({
    adminUserId,
    targetType: "tool",
    targetId: toolName,
    action: enabled ? "enable_tool" : "disable_tool",
    details: { enabled },
  });
  return true;
}

export function listAdminTools(): Array<{ name: string; enabled: boolean }> {
  return REGISTERED_TOOL_NAMES.map((name) => ({
    name,
    enabled: !disabledTools.has(name),
  }));
}

export function getProviderOverride(providerId: string) {
  return providerOverrides.get(providerId);
}

export function setProviderOverride(
  providerId: string,
  patch: { enabled?: boolean; timeoutMs?: number; maxRetries?: number },
  adminUserId: string
) {
  const current = providerOverrides.get(providerId) ?? {};
  const next = {
    ...current,
    ...(typeof patch.enabled === "boolean" ? { enabled: patch.enabled } : {}),
    ...(typeof patch.timeoutMs === "number" ? { timeoutMs: patch.timeoutMs } : {}),
    ...(typeof patch.maxRetries === "number" ? { maxRetries: patch.maxRetries } : {}),
  };
  providerOverrides.set(providerId, next);
  recordAudit({
    adminUserId,
    targetType: "provider",
    targetId: providerId,
    action: "update_provider",
    details: patch,
  });
  return next;
}
