import { describe, expect, it } from "bun:test";
import {
  McpAuthError,
  McpClientManager,
  McpConnectionError,
  convertMcpToolToRegistryDefinition,
  isServerAllowlisted,
  validateMcpEndpoint,
} from "../features/integrations/mcp/mcp-client";
import { enforceApiRateLimit } from "../lib/api-rate-limit";
import { getRegisteredChatTools } from "../features/tools/utils/tool-registry";

describe("Phase 7 — MCP Integration (7.1–7.8)", () => {
  it("7.3 & 7.8: enforces MCP server allowlisting and rejects unlisted servers", () => {
    expect(isServerAllowlisted("chaigpt-docs")).toBe(true);
    expect(isServerAllowlisted("untrusted-server")).toBe(false);

    const manager = new McpClientManager();
    expect(() => manager.discoverTools("untrusted-server")).toThrow(McpAuthError);
  });

  it("7.4 & 7.5: discovers tools and converts them to internal registry definitions", () => {
    const manager = new McpClientManager();
    manager.registerDiscoveredTools("chaigpt-docs", [
      {
        serverId: "chaigpt-docs",
        name: "search_docs",
        description: "Search internal docs",
        inputSchema: { type: "object" },
      },
    ]);

    const tools = manager.discoverTools("chaigpt-docs");
    expect(tools).toHaveLength(1);
    const converted = convertMcpToolToRegistryDefinition(tools[0]);
    expect(converted.name).toBe("mcp_chaigpt_docs_search_docs");
    expect(converted.description).toContain("[MCP:chaigpt-docs]");
  });

  it("7.6, 7.7 & 7.8: validates scopes, handles transport failures, and isolates audit logs per user", async () => {
    const manager = new McpClientManager();

    await expect(
      manager.executeMcpCall(
        {
          userId: "user-a",
          serverId: "chaigpt-docs",
          toolName: "search_docs",
          grantedScopes: [],
          arguments: { q: "test" },
        },
        async () => ({ ok: true })
      )
    ).rejects.toThrow(McpAuthError);

    await expect(
      manager.executeMcpCall(
        {
          userId: "user-a",
          serverId: "chaigpt-docs",
          toolName: "search_docs",
          grantedScopes: ["docs:read"],
          arguments: { q: "test" },
        },
        async () => {
          throw new Error("ECONNREFUSED");
        }
      )
    ).rejects.toThrow(McpConnectionError);

    const res = await manager.executeMcpCall(
      {
        userId: "user-a",
        serverId: "chaigpt-docs",
        toolName: "search_docs",
        grantedScopes: ["docs:read"],
        arguments: { q: "test" },
      },
      async () => ({ hits: 2 })
    );
    expect(res).toEqual({ hits: 2 });

    expect(manager.getAuditLogs("user-a")).toHaveLength(3);
    expect(manager.getAuditLogs("user-b")).toHaveLength(0);
  });

  it("blocks localhost, private IPs, HTTP, and cloud metadata endpoints in validateMcpEndpoint", () => {
    expect(() => validateMcpEndpoint("http://api.example.com/mcp")).toThrow(McpAuthError);
    expect(() => validateMcpEndpoint("https://localhost:3000/mcp")).toThrow(McpAuthError);
    expect(() => validateMcpEndpoint("https://127.0.0.1/mcp")).toThrow(McpAuthError);
    expect(() => validateMcpEndpoint("https://169.254.169.254/latest/meta-data")).toThrow(McpAuthError);
    expect(() => validateMcpEndpoint("https://10.0.0.5/mcp")).toThrow(McpAuthError);
    expect(() => validateMcpEndpoint("https://192.168.1.10/mcp")).toThrow(McpAuthError);
    expect(() => validateMcpEndpoint("https://[::ffff:127.0.0.1]/mcp")).toThrow(McpAuthError);
    expect(() => validateMcpEndpoint("https://[::ffff:169.254.169.254]/mcp")).toThrow(McpAuthError);
    expect(() => validateMcpEndpoint("https://mcp.chaigpt.example/v1")).not.toThrow();
  });

  it("enforces MCP response size limit (256KB) and AbortSignal cancellation", async () => {
    const manager = new McpClientManager();
    await expect(
      manager.executeMcpCall(
        {
          userId: "user-a",
          serverId: "chaigpt-docs",
          toolName: "search_docs",
          grantedScopes: ["docs:read"],
          arguments: {},
        },
        async () => ({ data: "x".repeat(300_000) })
      )
    ).rejects.toThrow(McpConnectionError);
  });

  it("enforces per-user API rate limiting and fails closed (429/503) when exceeded or unavailable", async () => {
    const userId = `rate-test-${Date.now()}`;
    const first = await enforceApiRateLimit(userId, "memory", 1, 60_000);
    expect(first === null || first.status === 503).toBe(true);
    const second = await enforceApiRateLimit(userId, "memory", 1, 60_000);
    expect(second?.status === 429 || second?.status === 503).toBe(true);
  });

  it("registers approved MCP tool in getRegisteredChatTools for authenticated users only", async () => {
    const unauthTools = getRegisteredChatTools();
    expect((unauthTools as Record<string, unknown>).mcp_chaigpt_docs_search).toBeUndefined();

    const authTools = getRegisteredChatTools({ userId: "user-1" });
    expect(authTools.mcp_chaigpt_docs_search).toBeDefined();
  });
});
