/**
 * UluRouter MCP v1.0
 * Central gateway for UluCore + StackMemory + AutoQA
 *
 * Single MCP endpoint → routes to correct backend
 * Also provides cross-stack orchestration tools
 *
 * Deploy: wrangler deploy
 * Endpoint: https://ulu-router.agi-ulu-com-42.workers.dev/mcp
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { TOOL_REGISTRY, BACKENDS, type BackendName } from "./registry.js";
import {
  handleRouterStatus,
  handleRouterListBackends,
  handleRouterHealthCheck,
  handleRouterOrchestrate,
  routerStatusSchema,
  routerOrchestrateSchema,
  type Env,
} from "./router-tools.js";
import { healthCheck, fetchToolsFromBackend, proxyToolCall } from "./proxy.js";

// ─── Landing page HTML ────────────────────────────────────────────
function renderLandingPage(): Response {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>UluRouter MCP</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif; max-width: 680px; margin: 0 auto; padding: 60px 20px; color: #1a1a1a; background: #fafafa; }
    h1 { font-size: 2rem; font-weight: 700; margin-bottom: 4px; display: flex; align-items: center; gap: 10px; }
    .badge { display: inline-block; background: #16a34a; color: white; padding: 3px 12px; border-radius: 12px; font-size: 0.72rem; font-weight: 600; letter-spacing: 0.02em; }
    .subtitle { color: #71717a; font-size: 0.95rem; margin: 8px 0 32px; line-height: 1.5; }
    .endpoint { background: #18181b; color: #a1f4a1; border-radius: 10px; padding: 14px 18px; font-family: 'SF Mono', 'Fira Code', monospace; font-size: 0.85rem; margin: 16px 0; word-break: break-all; }
    .hint { font-size: 0.82rem; color: #a1a1aa; margin: 8px 0 24px; }
    .hint code { background: #e4e4e7; padding: 1px 6px; border-radius: 4px; font-size: 0.78rem; }
    .stack { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 14px; margin-top: 28px; }
    .card { background: white; border: 1px solid #e4e4e7; border-radius: 12px; padding: 16px; transition: box-shadow 0.2s; }
    .card:hover { box-shadow: 0 4px 12px rgba(0,0,0,0.08); }
    .card-icon { font-size: 1.4rem; margin-bottom: 6px; }
    .card h3 { margin: 0 0 4px; font-size: 0.92rem; font-weight: 600; }
    .card p { margin: 0; font-size: 0.78rem; color: #71717a; line-height: 1.4; }
    .tools { margin-top: 28px; }
    .tools h2 { font-size: 1.1rem; margin-bottom: 12px; }
    .tool-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .tool-item { background: white; border: 1px solid #e4e4e7; border-radius: 8px; padding: 10px 12px; font-size: 0.8rem; }
    .tool-item .name { font-weight: 600; font-family: monospace; color: #6366f1; }
    .tool-item .desc { color: #71717a; font-size: 0.75rem; margin-top: 2px; }
    footer { margin-top: 48px; padding-top: 20px; border-top: 1px solid #e4e4e7; color: #a1a1aa; font-size: 0.78rem; }
    footer a { color: #6366f1; text-decoration: none; }
    @media (max-width: 600px) { .stack { grid-template-columns: 1fr; } .tool-grid { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <h1>🔀 UluRouter MCP</h1>
  <span class="badge">v1.0.0 · LIVE</span>
  <p class="subtitle">Central gateway for the ai-ulu MCP ecosystem.<br>Single endpoint, full stack — UluCore + StackMemory + AutoQA.</p>
  <div class="endpoint">https://ulu-router.agi-ulu-com-42.workers.dev/mcp</div>
  <p class="hint">Add to Claude Desktop with <code>"url": "https://ulu-router.agi-ulu-com-42.workers.dev/mcp"</code></p>

  <div class="stack">
    <div class="card">
      <div class="card-icon">🏛</div>
      <h3>UluCore</h3>
      <p>Policy, billing, auth, RBAC, webhooks</p>
    </div>
    <div class="card">
      <div class="card-icon">🧠</div>
      <h3>StackMemory</h3>
      <p>Shared memory across AI coding tools</p>
    </div>
    <div class="card">
      <div class="card-icon">🔬</div>
      <h3>AutoQA</h3>
      <p>Autonomous QA pipeline via MCP</p>
    </div>
  </div>

  <div class="tools">
    <h2>Router Tools</h2>
    <div class="tool-grid">
      <div class="tool-item"><span class="name">router_status</span><div class="desc">Health + latency for all backends</div></div>
      <div class="tool-item"><span class="name">router_list_backends</span><div class="desc">List registered servers</div></div>
      <div class="tool-item"><span class="name">router_health_check</span><div class="desc">Quick ping</div></div>
      <div class="tool-item"><span class="name">router_orchestrate</span><div class="desc">Cross-stack workflows</div></div>
    </div>
  </div>

  <footer>
    Built by <a href="https://github.com/ai-ulu">ai-ulu</a> · Part of the MCP Toolkit<br>
    UluCore (policy) + StackMemory (memory) + AutoQA (quality) + UluRouter (gateway)
  </footer>
</body>
</html>`;

  return new Response(html, {
    headers: { "Content-Type": "text/html" },
  });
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

    // Health check endpoint (JSON)
    if (url.pathname === "/health") {
      const backends: Record<string, unknown> = {};
      for (const id of Object.keys(BACKENDS) as BackendName[]) {
        const urlKey = `${id.toUpperCase()}_URL` as keyof Env;
        const base = env[urlKey];
        if (base) {
          const mcpUrl = base.endsWith("/mcp") ? base : `${base}/mcp`;
          backends[id] = await healthCheck(mcpUrl);
        }
      }
      return Response.json({
        status: "ok",
        router: "ulu-router",
        version: "1.0.0",
        timestamp: new Date().toISOString(),
        backends,
      });
    }

    // MCP endpoint
    if (url.pathname === "/mcp" || url.pathname === "/mcp/") {
      const server = new McpServer({
        name: "ulu-router",
        version: "1.0.0",
      });

      // ── Router-native tools (handled locally) ────────────────

      server.tool(
        "router_status",
        "Get health status of all backends (UluCore, StackMemory, AutoQA) with latency and tool counts.",
        { detailed: routerStatusSchema.shape.detailed },
        async (args) => {
          return handleRouterStatus(args, env);
        },
      );

      server.tool(
        "router_list_backends",
        "List all registered backend servers with their URLs, descriptions, and categories.",
        {},
        async () => {
          return handleRouterListBackends(env);
        },
      );

      server.tool(
        "router_health_check",
        "Quick ping to verify the router itself is alive.",
        {},
        async () => {
          return handleRouterHealthCheck();
        },
      );

      server.tool(
        "router_orchestrate",
        "Run a cross-stack workflow. qa_with_memory: scan repo + recall context + save findings. policy_gated_patch: suggest patch + policy gate. full_pipeline: full end-to-end flow.",
        {
          workflow: routerOrchestrateSchema.shape.workflow,
          repo: routerOrchestrateSchema.shape.repo,
          context: routerOrchestrateSchema.shape.context,
        },
        async (args) => {
          return handleRouterOrchestrate(args, env);
        },
      );

      // ── Proxy all backend tools ──────────────────────────────
      // Register every backend tool as a passthrough.
      // The real schema lives on the backend; we pass args through.

      for (const [toolName, backendId] of Object.entries(TOOL_REGISTRY)) {
        // Skip router-local tools (already registered above)
        if (backendId === "router") continue;

        const urlKey = `${backendId.toUpperCase()}_URL` as keyof Env;
        const baseUrl = env[urlKey];
        if (!baseUrl) continue;

        const mcpUrl = baseUrl.endsWith("/mcp") ? baseUrl : `${baseUrl}/mcp`;

        server.tool(
          toolName,
          `[${BACKENDS[backendId].label}] ${BACKENDS[backendId].description}`,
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

    // Landing page for root
    return renderLandingPage();
  },
};
