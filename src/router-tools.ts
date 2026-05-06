/**
 * UluRouter — Router-specific tools + Orchestration
 * These tools are served directly by UluRouter and are NOT proxied.
 */

import { z } from "zod";
import { toolsByBackend, BACKENDS, type BackendId } from "./registry.js";
import { healthCheck, proxyToolCall } from "./proxy.js";

// ─── router_status ────────────────────────────────────────────────

export const routerStatusSchema = z.object({
  detailed: z.boolean().default(false).describe("Include per-backend tool list"),
});

export async function handleRouterStatus(
  args: { detailed?: boolean },
  env: Record<string, string>,
) {
  const grouped = toolsByBackend();
  const backends: Record<string, unknown> = {};

  for (const id of Object.keys(BACKENDS) as BackendId[]) {
    const urlKey = `${id.toUpperCase()}_URL`;
    const base = env[urlKey] || env[`${id}_url`] || "";
    const mcpUrl = base ? `${base}/mcp` : "";
    const health = mcpUrl ? await healthCheck(mcpUrl) : { ok: false, tool_count: 0, latency_ms: 0, error: "No URL configured" };

    backends[id] = {
      label: BACKENDS[id].label,
      url: base,
      status: health.ok ? "healthy" : "unhealthy",
      tool_count: health.tool_count,
      latency_ms: health.latency_ms,
      error: health.error || undefined,
      tools: args.detailed ? grouped[id] : undefined,
    };
  }

  const totalTools = Object.values(backends).reduce(
    (sum, b: any) => sum + (b.tool_count || 0), 0,
  );

  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          router: "UluRouter v1.0.0",
          total_tools: totalTools,
          backend_count: 3,
          backends,
        }, null, 2),
      },
    ],
  };
}

// ─── router_route ─────────────────────────────────────────────────

export const routerRouteSchema = z.object({
  tool: z.string().describe("Tool name to route"),
  args: z.record(z.unknown()).default({}).describe("Arguments for the tool"),
});

export async function handleRouterRoute(
  args: { tool: string; args?: Record<string, unknown> },
  env: Record<string, string>,
) {
  const { resolveBackend } = await import("./registry.js");
  const backendUrl = resolveBackend(args.tool, env);

  if (!backendUrl) {
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            error: `Unknown tool: ${args.tool}`,
            hint: "Use router_status to see all available tools.",
          }),
        },
      ],
      isError: true,
    };
  }

  const result = await proxyToolCall(backendUrl, args.tool, args.args || {});

  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          tool: args.tool,
          backend: result.backend,
          success: result.success,
          latency_ms: result.latency_ms,
          data: result.data,
          error: result.error,
        }, null, 2),
      },
    ],
    isError: !result.success,
  };
}

// ─── router_orchestrate ───────────────────────────────────────────

export const orchestrateWorkflow = z.enum([
  "qa_with_memory",
  "policy_gated_patch",
  "full_pipeline",
]);

export const routerOrchestrateSchema = z.object({
  workflow: orchestrateWorkflow.describe("Which orchestration workflow to run"),
  params: z.record(z.unknown()).default({}).describe("Workflow-specific parameters"),
});

export async function handleRouterOrchestrate(
  args: { workflow: string; params?: Record<string, unknown> },
  env: Record<string, string>,
) {
  const p = args.params || {};

  switch (args.workflow) {
    // ── qa_with_memory ──────────────────────────────────────
    case "qa_with_memory": {
      // Step 1: Pull context from StackMemory
      const smUrl = `${env.STACKMEMORY_URL}/mcp`;
      const keyword = (p.keyword as string) || "project";
      const memResult = await proxyToolCall(smUrl, "search_memories", {
        keyword,
        limit: 5,
      });

      // Step 2: Run AutoQA scan with memory context
      const aqUrl = `${env.AUTOQA_URL}/mcp`;
      const target = (p.target as string) || "current-project";
      const qaResult = await proxyToolCall(aqUrl, "autoqa_scan_repo", {
        repo_data: JSON.stringify({ target, context: memResult.success ? memResult.data : "no memory context" }),
      });

      // Step 3: Store QA findings back to StackMemory
      const storeResult = await proxyToolCall(smUrl, "store_memory", {
        content: `AutoQA scan results for ${target}: ${JSON.stringify(qaResult.data)?.slice(0, 500)}`,
        type: "fact",
        tags: ["autoqa", "scan", target],
      });

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              workflow: "qa_with_memory",
              steps: {
                "1_memory_pull": {
                  success: memResult.success,
                  latency_ms: memResult.latency_ms,
                  data: memResult.data,
                  error: memResult.error,
                },
                "2_autoqa_scan": {
                  success: qaResult.success,
                  latency_ms: qaResult.latency_ms,
                  data: qaResult.data,
                  error: qaResult.error,
                },
                "3_store_findings": {
                  success: storeResult.success,
                  latency_ms: storeResult.latency_ms,
                  data: storeResult.data,
                  error: storeResult.error,
                },
              },
            }, null, 2),
          },
        ],
      };
    }

    // ── policy_gated_patch ──────────────────────────────────
    case "policy_gated_patch": {
      // Step 1: AutoQA suggests a patch
      const aqUrl = `${env.AUTOQA_URL}/mcp`;
      const target = (p.target as string) || "current-project";
      const patchResult = await proxyToolCall(aqUrl, "autoqa_suggest_patch", {
        repo_id: target,
        file_path: (p.file_path as string) || "src/index.ts",
        issue_description: (p.issue_description as string) || "security vulnerability detected",
      });

      // Step 2: Run through UluCore policy gate
      const ucUrl = `${env.ULUCORE_URL}/mcp`;
      const gateResult = await proxyToolCall(ucUrl, "process_action", {
        action_type: "deploy",
        resource_id: target,
        user_id: (p.user_id as string) || "router",
        metadata: {
          patch: patchResult.data,
          source: "autoqa",
        },
      });

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              workflow: "policy_gated_patch",
              steps: {
                "1_patch_suggestion": {
                  success: patchResult.success,
                  latency_ms: patchResult.latency_ms,
                  data: patchResult.data,
                  error: patchResult.error,
                },
                "2_policy_gate": {
                  success: gateResult.success,
                  latency_ms: gateResult.latency_ms,
                  data: gateResult.data,
                  error: gateResult.error,
                },
              },
            }, null, 2),
          },
        ],
      };
    }

    // ── full_pipeline ───────────────────────────────────────
    case "full_pipeline": {
      const results: Record<string, unknown> = {};

      // Step 1: Pull memory context
      const smUrl = `${env.STACKMEMORY_URL}/mcp`;
      const keyword = (p.keyword as string) || "project";
      const memResult = await proxyToolCall(smUrl, "search_memories", { keyword, limit: 5 });
      results["1_memory_context"] = {
        success: memResult.success,
        latency_ms: memResult.latency_ms,
        data: memResult.data,
      };

      // Step 2: Run AutoQA scan
      const aqUrl = `${env.AUTOQA_URL}/mcp`;
      const target = (p.target as string) || "current-project";
      const qaResult = await proxyToolCall(aqUrl, "autoqa_scan_repo", {
        repo_data: JSON.stringify({ target, context: memResult.success ? memResult.data : "" }),
      });
      results["2_autoqa_scan"] = {
        success: qaResult.success,
        latency_ms: qaResult.latency_ms,
        data: qaResult.data,
      };

      // Step 3: Policy gate the scan results
      const ucUrl = `${env.ULUCORE_URL}/mcp`;
      const gateResult = await proxyToolCall(ucUrl, "process_action", {
        action_type: "deploy",
        resource_id: target,
        user_id: (p.user_id as string) || "router",
        metadata: { scan: qaResult.data },
      });
      results["3_policy_gate"] = {
        success: gateResult.success,
        latency_ms: gateResult.latency_ms,
        data: gateResult.data,
      };

      // Step 4: Store pipeline results back to memory
      const storeResult = await proxyToolCall(smUrl, "store_memory", {
        content: `Full pipeline for ${target}: scan=${qaResult.success ? "ok" : "fail"}, gate=${gateResult.success ? "approved" : "rejected"}`,
        type: "fact",
        tags: ["pipeline", "autoqa", "ulucore", target],
      });
      results["4_store_results"] = {
        success: storeResult.success,
        latency_ms: storeResult.latency_ms,
        data: storeResult.data,
      };

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              workflow: "full_pipeline",
              steps: results,
            }, null, 2),
          },
        ],
      };
    }

    default:
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              error: `Unknown workflow: ${args.workflow}`,
              available: ["qa_with_memory", "policy_gated_patch", "full_pipeline"],
            }),
          },
        ],
        isError: true,
      };
  }
}
