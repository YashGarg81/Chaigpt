import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import { PROVIDER_POLICIES } from "@/features/tools/utils/provider-policy";
import {
  getAdminAuditLog,
  getProviderOverride,
  setProviderOverride,
} from "@/features/tools/utils/admin-tool-controls";

function isAdminUser(userId: string): boolean {
  const adminIds = (process.env.ADMIN_USER_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return adminIds.includes(userId);
}

function isProviderConfigured(providerId: string): boolean {
  switch (providerId) {
    case "pollinations-images":
      return Boolean(process.env.POLLINATIONS_API_KEY);
    case "tavily":
      return Boolean(process.env.TAVILY_API_KEY);
    case "ola_maps":
      return Boolean(process.env.OLA_MAPS_API_KEY);
    case "alpha_vantage":
      return Boolean(process.env.ALPHA_VANTAGE_API_KEY);
    case "open_meteo":
    case "frankfurter":
      return true;
    default:
      return false;
  }
}

export async function GET() {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "admin");
  if (rateLimited) return rateLimited;

  if (!isAdminUser(userId)) {
    return NextResponse.json({ error: "Forbidden: administrator role required" }, { status: 403 });
  }

  const providers = Object.entries(PROVIDER_POLICIES).map(([id, policy]) => {
    const override = getProviderOverride(id);
    const configured = isProviderConfigured(id);
    const enabled = override?.enabled ?? (id === "ola_maps" ? policy.entitlementVerified : true);
    const status = !configured ? "unconfigured" : enabled ? "operational" : "disabled";
    return {
      id,
      configured,
      enabled,
      status,
      commercialEntitlementVerified: policy.entitlementVerified,
      timeoutMs: override?.timeoutMs ?? policy.timeoutMs,
      maxRetries: override?.maxRetries ?? policy.maxRetries,
    };
  });

  return NextResponse.json({
    providers,
    auditLog: getAdminAuditLog().filter((e) => e.targetType === "provider").slice(0, 20),
  });
}

export async function PATCH(req: Request) {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "admin");
  if (rateLimited) return rateLimited;

  if (!isAdminUser(userId)) {
    return NextResponse.json({ error: "Forbidden: administrator role required" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { id, enabled, timeoutMs, maxRetries } = (body ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || !(id in PROVIDER_POLICIES)) {
    return NextResponse.json({ error: "Unknown provider id" }, { status: 400 });
  }

  const patch: { enabled?: boolean; timeoutMs?: number; maxRetries?: number } = {};
  if (typeof enabled === "boolean") {
    patch.enabled = enabled;
  }
  if (typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs >= 1000 && timeoutMs <= 60000) {
    patch.timeoutMs = Math.round(timeoutMs);
  }
  if (typeof maxRetries === "number" && Number.isInteger(maxRetries) && maxRetries >= 0 && maxRetries <= 5) {
    patch.maxRetries = maxRetries;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "No valid provider fields provided" }, { status: 400 });
  }

  const updated = setProviderOverride(id, patch, userId);
  return NextResponse.json({ id, ...updated });
}
