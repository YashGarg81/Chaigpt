import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/api-auth";
import { enforceApiRateLimit } from "@/lib/api-rate-limit";
import {
  getAdminAuditLog,
  listAdminTools,
  setToolGloballyEnabled,
} from "@/features/tools/utils/admin-tool-controls";

function isAdminUser(userId: string): boolean {
  const adminIds = (process.env.ADMIN_USER_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return adminIds.includes(userId);
}

export async function GET() {
  const userId = await getAuthenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(userId, "admin");
  if (rateLimited) return rateLimited;

  if (!isAdminUser(userId)) {
    return NextResponse.json({ error: "Forbidden: administrator role required" }, { status: 403 });
  }

  return NextResponse.json({
    tools: listAdminTools(),
    auditLog: getAdminAuditLog().filter((e) => e.targetType === "tool").slice(0, 20),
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

  const { name, enabled } = (body ?? {}) as Record<string, unknown>;
  if (typeof name !== "string" || typeof enabled !== "boolean") {
    return NextResponse.json({ error: "Invalid tool name or enabled flag" }, { status: 400 });
  }

  const ok = setToolGloballyEnabled(name, enabled, userId);
  if (!ok) {
    return NextResponse.json({ error: "Unknown tool name" }, { status: 404 });
  }

  return NextResponse.json({ name, enabled });
}
