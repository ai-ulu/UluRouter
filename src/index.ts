/**
 * UluRouter v1.0.0 — Unified MCP Gateway
 *
 * Aggregates StackMemory + AutoQA + UluCore behind a single
 * Streamable HTTP MCP endpoint on Cloudflare Workers.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { TOOL_REGISTRY, toolsByBackend, BACKENDS, type BackendId } from "./registry.js";
import {
  handleRouterStatus,
  handleRouterRoute,
  handleRouterOrchestrate,
  routerStatusSchema,
  routerRouteSchema,
  routerOrchestrateSchema,
} from "./router-tools.js";
import { healthCheck, fetchToolList, proxyToolCall } from "./proxy.js";

// ─── Env interface ────────────────────────────────────────────────
interface Env {
  STACKMEMORY_URL: string;
  AUTOQA_URL: string;
  ULUCORE_URL: string;
}

// ─── Build the aggregated tool list from all backends ─────────────
async function buildAggregatedTools(env: Env): Promise<{
  tools: Array<{
    name: string;
    description: string;
    inputSchema: object;
    backend: BackendId;
  }>;
  errors: string[];
}> {
  const grouped = toolsByBackend();
  const tools: Array<{
    name: string;
    description: string;
    inputSchema: object;
    backend: BackendId;
  }> = [];
  const errors: string[] = [];

  for (const id of Object.keys(BACKENDS) as BackendId[]) {
    const urlKey = `${id.toUpperCase()}_URL` as keyof Env;
    const base = env[urlKey];
    if (!base) {
      errors.push(`${id}: no URL configured`);
      continue;
    }

    try {
      const { tools: backendTools } = await fetchToolList(`${base}/mcp`);
      for (const t of backendTools as any[]) {
        tools.push({
          name: t.name,
          description: t.description || `Tool from ${BACKENDS[id].label}`,
          inputSchema: t.inputSchema || { type: "object", properties: {} },
          backend: id,
        });
      }
    } catch (err: unknown) {
      errors.push(`${id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { tools, errors };
}

// ─── Cloudflare Worker export ─────────────────────────────────────
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept",
          "Access-Control-Max-Age": "86400",
        },
      });
    }

    // Health check endpoint
    if (url.pathname === "/health") {
      const backends: Record<string, unknown> = {};
      for (const id of Object.keys(BACKENDS) as BackendId[]) {
        const urlKey = `${id.toUpperCase()}_URL` as keyof Env;
        const base = env[urlKey];
        if (base) {
          backends[id] = await healthCheck(`${base}/mcp`);
        }
      }
      return Response.json({ status: "ok", backends });
    }

    // MCP endpoint
    if (url.pathname === "/mcp") {
      const server = new McpServer({
        name: "UluRouter",
        version: "1.0.0",
      });

      // ── Router-native tools ──────────────────────────────────

      server.tool(
        "router_status",
        "Get health status, latency, and tool counts for all 3 backends (StackMemory, AutoQA, UluCore).",
        { detailed: routerStatusSchema.shape.detailed },
        async (args) => {
          return handleRouterStatus(args, env as unknown as Record<string, string>);
        },
      );

      server.tool(
        "router_route",
        "Route a tool call to the correct backend. Provide a tool name and arguments; UluRouter resolves the backend and proxies the call.",
        { tool: routerRouteSchema.shape.tool, args: routerRouteSchema.shape.args },
        async (args) => {
          return handleRouterRoute(args, env as unknown as Record<string, string>);
        },
      );

      server.tool(
        "router_orchestrate",
        "Run a cross-stack orchestration workflow: qa_with_memory (memory→scan→store), policy_gated_patch (patch→policy gate), full_pipeline (memory→scan→gate→store).",
        { workflow: routerOrchestrateSchema.shape.workflow, params: routerOrchestrateSchema.shape.params },
        async (args) => {
          return handleRouterOrchestrate(args, env as unknown as Record<string, string>);
        },
      );

      // ── Proxy all backend tools ──────────────────────────────
      // Register every backend tool as a passthrough.
      // On call, the handler proxies to the correct backend.

      const envMap = env as unknown as Record<string, string>;

      for (const [toolName, backendId] of Object.entries(TOOL_REGISTRY)) {
        const urlKey = `${backendId.toUpperCase()}_URL`;
        const baseUrl = envMap[urlKey];
        if (!baseUrl) continue;

        const mcpUrl = `${baseUrl}/mcp`;

        // We register the tool with a generic schema; the real schema
        // lives on the backend. The MCP client will get the real schema
        // when it calls tools/list on the backend directly, or when
        // the aggregated list is served.
        server.tool(
          toolName,
          `Proxied from ${BACKENDS[backendId].label}`,
          {},   // generic schema — actual validation is on the backend
          async (args: Record<string, unknown>) => {
            const result = await proxyToolCall(mcpUrl, toolName, args);
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(result.success ? result.data : { error: result.error }, null, 2),
                },
              ],
              isError: !result.success,
            };
          },
        );
      }

      // ── Connect transport ────────────────────────────────────
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });

      await server.connect(transport);

      return transport.handleRequest(request);
    }

    // 404 for everything else
    return new Response("Not Found", { status: 404 });
  },
};
