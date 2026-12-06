import { z } from "zod";
import { prisma } from "@/lib/db";

/**
 * 7.1: Compatible with @modelcontextprotocol/sdk v1.x (protocol 2024-11-05 / 2025-03-26).
 */
export const MCP_SDK_PROTOCOL_VERSION = "2024-11-05";

export interface McpServerConfig {
  id: string;
  name: string;
  transport: "stdio" | "sse" | "streamable-http";
  endpoint?: string;
  requiredScopes: string[];
  allowlisted: boolean;
}

export interface McpDiscoveredTool {
  serverId: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpAuditRecord {
  id: string;
  userId: string;
  serverId: string;
  toolName: string;
  status: "success" | "denied" | "auth_error" | "connection_error" | "validation_error";
  reason?: string;
  timestamp: string;
}

export class McpConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpConnectionError";
  }
}

export class McpAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpAuthError";
  }
}

/** 7.3 & 7.8: Approved MCP server allowlist. Unlisted servers are rejected. */
export const APPROVED_MCP_SERVERS: Readonly<Record<string, McpServerConfig>> = {
  "chaigpt-docs": {
    id: "chaigpt-docs",
    name: "ChaiGPT Docs MCP",
    transport: "streamable-http",
    requiredScopes: ["docs:read"],
    allowlisted: true,
  },
  "chaigpt-workspace": {
    id: "chaigpt-workspace",
    name: "ChaiGPT Workspace MCP",
    transport: "streamable-http",
    requiredScopes: ["workspace:read"],
    allowlisted: true,
  },
};

export function isServerAllowlisted(serverId: string): boolean {
  const cfg = APPROVED_MCP_SERVERS[serverId];
  return Boolean(cfg && cfg.allowlisted);
}

const PRIVATE_OR_METADATA_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|\[::1\]|::1|\[::ffff:[^\]]+\]|0\.0\.0\.0)$/i;

/**
 * Validates an MCP transport endpoint against SSRF, private networks,
 * localhost, and cloud metadata endpoints.
 */
export function validateMcpEndpoint(endpoint?: string): void {
  if (!endpoint) return;
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new McpAuthError("Invalid MCP endpoint URL");
  }
  if (parsed.protocol !== "https:") {
    throw new McpAuthError("MCP endpoint must use HTTPS");
  }
  if (PRIVATE_OR_METADATA_HOST_RE.test(parsed.hostname)) {
    throw new McpAuthError("MCP endpoint resolves to a blocked private or metadata host");
  }
}

/** 7.5: Converts a discovered MCP tool into an internal tool-registry-compatible definition. */
export function convertMcpToolToRegistryDefinition(tool: McpDiscoveredTool) {
  const safeName = `mcp_${tool.serverId}_${tool.name}`.replace(/[^a-zA-Z0-9_]/g, "_");
  return {
    name: safeName,
    description: `[MCP:${tool.serverId}] ${tool.description}`.slice(0, 300),
    inputSchema: z.record(z.string(), z.unknown()),
    serverId: tool.serverId,
    originalToolName: tool.name,
  };
}

const McpCallInputSchema = z.object({
  userId: z.string().min(1),
  serverId: z.string().min(1),
  toolName: z.string().min(1),
  grantedScopes: z.array(z.string()),
  arguments: z.record(z.string(), z.unknown()),
});

/**
 * 7.2, 7.4, 7.6, 7.7, 7.8: MCP Client Manager with allowlisting, scope checks,
 * input validation, failure handling, and user-scoped audit logging.
 */
export class McpClientManager {
  private readonly auditLogs: McpAuditRecord[] = [];
  private readonly toolsByServer = new Map<string, McpDiscoveredTool[]>();

  registerDiscoveredTools(serverId: string, tools: McpDiscoveredTool[]): void {
    if (!isServerAllowlisted(serverId)) {
      throw new McpAuthError(`MCP server "${serverId}" is not on the allowlist`);
    }
    this.toolsByServer.set(serverId, tools);
  }

  discoverTools(serverId: string): McpDiscoveredTool[] {
    if (!isServerAllowlisted(serverId)) {
      throw new McpAuthError(`MCP server "${serverId}" is not on the allowlist`);
    }
    return this.toolsByServer.get(serverId) ?? [];
  }

  async executeMcpCall(
    rawInput: z.infer<typeof McpCallInputSchema>,
    transportFn: (
      server: McpServerConfig,
      toolName: string,
      args: Record<string, unknown>,
      signal: AbortSignal
    ) => Promise<unknown>,
    options?: { timeoutMs?: number; signal?: AbortSignal; checkRevocation?: boolean }
  ): Promise<unknown> {
    const parsed = McpCallInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      this.recordAudit(rawInput.userId ?? "unknown", rawInput.serverId ?? "unknown", rawInput.toolName ?? "unknown", "validation_error", "Invalid MCP call payload");
      throw new Error("Invalid MCP call payload");
    }

    const { userId, serverId, toolName, grantedScopes, arguments: args } = parsed.data;
    const server = APPROVED_MCP_SERVERS[serverId];
    if (!server || !server.allowlisted) {
      this.recordAudit(userId, serverId, toolName, "denied", "Server not allowlisted");
      throw new McpAuthError(`MCP server "${serverId}" is not allowlisted`);
    }

    validateMcpEndpoint(server.endpoint);

    if (options?.checkRevocation) {
      const conn = await prisma.integrationConnection.findFirst({
        where: { userId, provider: serverId },
        orderBy: { createdAt: "desc" },
      });
      if (conn?.revokedAt) {
        this.recordAudit(userId, serverId, toolName, "auth_error", "Integration connection revoked");
        throw new McpAuthError("MCP integration connection has been revoked");
      }
    }

    const missingScope = server.requiredScopes.find((s) => !grantedScopes.includes(s));
    if (missingScope) {
      this.recordAudit(userId, serverId, toolName, "auth_error", `Missing scope: ${missingScope}`);
      throw new McpAuthError(`Missing required MCP scope: ${missingScope}`);
    }

    const timeoutMs = Math.min(Math.max(options?.timeoutMs ?? 15_000, 100), 60_000);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("MCP call timed out")), timeoutMs);
    const onParentAbort = () => controller.abort(options?.signal?.reason);
    options?.signal?.addEventListener("abort", onParentAbort, { once: true });

    try {
      const result = await transportFn(server, toolName, args, controller.signal);
      const serialized = JSON.stringify(result ?? null);
      if (serialized.length > 256_000) {
        throw new McpConnectionError("MCP response exceeded 256KB size limit");
      }
      this.recordAudit(userId, serverId, toolName, "success");
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : "MCP transport failure";
      this.recordAudit(userId, serverId, toolName, "connection_error", message);
      if (err instanceof McpAuthError || err instanceof McpConnectionError) throw err;
      throw new McpConnectionError(message);
    } finally {
      clearTimeout(timer);
      options?.signal?.removeEventListener("abort", onParentAbort);
    }
  }

  getAuditLogs(userId: string): McpAuditRecord[] {
    return this.auditLogs.filter((entry) => entry.userId === userId);
  }

  /** Queries user-scoped persistent MCP audit records from PostgreSQL. */
  async getPersistedAuditLogs(userId: string, limit = 50): Promise<McpAuditRecord[]> {
    const rows = await prisma.externalApiUsage.findMany({
      where: { userId, service: "mcp" },
      orderBy: { createdAt: "desc" },
      take: Math.min(Math.max(limit, 1), 100),
    });
    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      serverId: row.provider.replace(/^mcp:/, ""),
      toolName: row.operation,
      status: row.status as McpAuditRecord["status"],
      timestamp: row.createdAt.toISOString(),
    }));
  }

  private recordAudit(
    userId: string,
    serverId: string,
    toolName: string,
    status: McpAuditRecord["status"],
    reason?: string
  ) {
    const entry: McpAuditRecord = {
      id: crypto.randomUUID(),
      userId,
      serverId,
      toolName,
      status,
      reason,
      timestamp: new Date().toISOString(),
    };
    this.auditLogs.push(entry);
    if (this.auditLogs.length > 100) {
      this.auditLogs.shift();
    }

    if (typeof prisma?.externalApiUsage?.create === "function") {
      void prisma.externalApiUsage
        .create({
          data: {
            userId,
            requestId: entry.id,
            provider: `mcp:${serverId}`.slice(0, 64),
            service: "mcp",
            operation: toolName.slice(0, 64),
            status,
            costStatus: "UNAVAILABLE",
          },
        })
        .catch(() => {
          // Best-effort persistent audit; never expose DB errors or secrets
        });
    }
  }
}
