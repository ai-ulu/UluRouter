/**
 * UluRouter — Router-local tools + Orchestration
 * These tools are served directly by UluRouter and are NOT proxied.
 */

import { z } from "zod";
import { toolsByBackend, BACKENDS, type BackendName } from "./registry.js";
import { healthCheck, proxyToBackend, proxyToolCall } from "./proxy.js";

// ─── Env interface ────────────────────────────────────────────────
export interface Env {
  ULUCORE_URL: string;
  STACKMEMORY_URL: string;
  AUTOQA_URL: string;
}

// ─── Schemas ──────────────────────────────────────────────────────

export const routerStatusSchema = z.object({
  detailed: z.boolean().default(false).describe("Include per-backend tool list"),
});

export const routerOrchestrateSchema = z.object({
  workflow: z.enum(["qa_with_memory", "policy_gated_patch", "full_pipeline"]).describe("Which orchestration workflow to run"),
  repo: z.string().default(".").describe("Repository path (optional)"),
  context: z.string().default("project constraints and recent decisions").describe("Context hint for memory recall (optional)"),
});

// ─── router_status — full system health snapshot ──────────────────

export async function handleRouterStatus(
  args: { detailed?: boolean },
  env: Env,
) {
  const grouped = toolsByBackend();
  const backends: Record<string, unknown> = {};

  for (const id of Object.keys(BACKENDS) as BackendName[]) {
    const urlKey = `${id.toUpperCase()}_URL` as keyof Env;
    const base = env[urlKey];
    const mcpUrl = base ? (base.endsWith("/mcp") ? base : `${base}/mcp`) : "";
    const health = mcpUrl ? await healthCheck(mcpUrl) : { ok: false, tool_count: 0, latency_ms: 0, error: "No URL configured" };

    backends[id] = {
      label: BACKENDS[id].label,
      url: base,
      status: health.ok ? "online" : "offline",
      toolCount: health.tool_count,
      latencyMs: health.latency_ms,
      category: BACKENDS[id].category,
      error: health.error || undefined,
      tools: args.detailed ? grouped[id] : undefined,
    };
  }

  const totalTools = Object.values(backends).reduce(
    (sum, b: any) => sum + (b.toolCount || 0), 0,
  );

  const allOnline = Object.values(backends).every((b: any) => b.status === "online");
  const anyOffline = Object.values(backends).some((b: any) => b.status === "offline");

  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          router: "ulu-router",
          version: "1.0.0",
          overallStatus: allOnline ? "healthy" : anyOffline ? "degraded" : "partial",
          totalTools,
          backendCount: 3,
          backends,
        }, null, 2),
      },
    ],
  };
}

// ─── router_list_backends — shows registered backends ─────────────

export async function handleRouterListBackends(env: Env) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          backends: Object.values(BACKENDS).map((b) => ({
            name: b.name,
            label: b.label,
            url: b.url || "configured at runtime",
            description: b.description,
            category: b.category,
            color: b.color,
          })),
        }, null, 2),
      },
    ],
  };
}

// ─── router_health_check — quick ping ─────────────────────────────

export async function handleRouterHealthCheck() {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          status: "ok",
          router: "ulu-router",
          version: "1.0.0",
          timestamp: new Date().toISOString(),
        }),
      },
    ],
  };
}

// ─── router_orchestrate — cross-stack workflow execution ──────────

export async function handleRouterOrchestrate(
  args: { workflow: string; repo?: string; context?: string },
  env: Env,
) {
  const repo = args.repo || ".";
  const contextHint = args.context || "project constraints and recent decisions";

  switch (args.workflow) {
    // ── qa_with_memory ──────────────────────────────────────
    case "qa_with_memory": {
      const steps: { step: string; result: unknown; status: string }[] = [];

      // Step 1: Recall existing project context from StackMemory
      const memoryResult = await proxyToBackend(`${env.STACKMEMORY_URL}/mcp`, {
        jsonrpc: "2.0",
        id: "orch-1",
        method: "tools/call",
        params: {
          name: "search_memories",
          arguments: { keyword: contextHint, limit: 5 },
        },
      });
      steps.push({ step: "recall_context", result: memoryResult.result, status: memoryResult.error ? "error" : "ok" });

      // Step 2: Run AutoQA scan with that context
      const scanResult = await proxyToBackend(`${env.AUTOQA_URL}/mcp`, {
        jsonrpc: "2.0",
        id: "orch-2",
        method: "tools/call",
        params: {
          name: "autoqa_scan_repo",
          arguments: {
            repo_data: JSON.stringify({ repo, context: memoryResult.result }),
          },
        },
      });
      steps.push({ step: "scan_repo", result: scanResult.result, status: scanResult.error ? "error" : "ok" });

      // Step 3: Save scan findings back to StackMemory
      const saveResult = await proxyToBackend(`${env.STACKMEMORY_URL}/mcp`, {
        jsonrpc: "2.0",
        id: "orch-3",
        method: "tools/call",
        params: {
          name: "store_memory",
          arguments: {
            content: JSON.stringify(scanResult.result)?.slice(0, 800),
            type: "fact",
            tags: ["autoqa", "scan", repo],
          },
        },
      });
      steps.push({ step: "save_findings", result: saveResult.result, status: saveResult.error ? "error" : "ok" });

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ workflow: "qa_with_memory", steps, completedAt: new Date().toISOString() }, null, 2),
          },
        ],
      };
    }

    // ── policy_gated_patch ──────────────────────────────────
    case "policy_gated_patch": {
      const steps: { step: string; result: unknown; status: string }[] = [];

      // Step 1: AutoQA suggest patch
      const patchResult = await proxyToBackend(`${env.AUTOQA_URL}/mcp`, {
        jsonrpc: "2.0",
        id: "orch-1",
        method: "tools/call",
        params: { name: "autoqa_suggest_patch", arguments: { repo_id: repo } },
      });
      steps.push({ step: "suggest_patch", result: patchResult.result, status: patchResult.error ? "error" : "ok" });

      // Step 2: UluCore policy gate — should we apply?
      const policyResult = await proxyToBackend(`${env.ULUCORE_URL}/mcp`, {
        jsonrpc: "2.0",
        id: "orch-2",
        method: "tools/call",
        params: {
          name: "simulate_policy",
          arguments: {
            action_type: "patch_apply",
            resource_id: repo,
            user_id: "router",
            metadata: { patch: patchResult.result, source: "autoqa" },
          },
        },
      });
      steps.push({ step: "policy_gate", result: policyResult.result, status: policyResult.error ? "error" : "ok" });

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ workflow: "policy_gated_patch", steps, completedAt: new Date().toISOString() }, null, 2),
          },
        ],
      };
    }

    // ── full_pipeline ───────────────────────────────────────
    case "full_pipeline": {
      const steps: { step: string; result: unknown; status: string }[] = [];

      // Step 1: Recall context from StackMemory
      const memoryResult = await proxyToBackend(`${env.STACKMEMORY_URL}/mcp`, {
        jsonrpc: "2.0",
        id: "fp-1",
        method: "tools/call",
        params: { name: "search_memories", arguments: { keyword: contextHint, limit: 5 } },
      });
      steps.push({ step: "recall_context (StackMemory)", result: memoryResult.result, status: memoryResult.error ? "error" : "ok" });

      // Step 2: Run AutoQA scan
      const scanResult = await proxyToBackend(`${env.AUTOQA_URL}/mcp`, {
        jsonrpc: "2.0",
        id: "fp-2",
        method: "tools/call",
        params: {
          name: "autoqa_scan_repo",
          arguments: { repo_data: JSON.stringify({ repo, context: memoryResult.result }) },
        },
      });
      steps.push({ step: "scan_repo (AutoQA)", result: scanResult.result, status: scanResult.error ? "error" : "ok" });

      // Step 3: Impact analysis
      const impactResult = await proxyToBackend(`${env.AUTOQA_URL}/mcp`, {
        jsonrpc: "2.0",
        id: "fp-3",
        method: "tools/call",
        params: { name: "autoqa_impact_analysis", arguments: { repo_id: repo } },
      });
      steps.push({ step: "impact_analysis (AutoQA)", result: impactResult.result, status: impactResult.error ? "error" : "ok" });

      // Step 4: Policy gate
      const policyResult = await proxyToBackend(`${env.ULUCORE_URL}/mcp`, {
        jsonrpc: "2.0",
        id: "fp-4",
        method: "tools/call",
        params: {
          name: "simulate_policy",
          arguments: {
            action_type: "deploy",
            resource_id: repo,
            user_id: "router",
            metadata: { scan: scanResult.result, impact: impactResult.result },
          },
        },
      });
      steps.push({ step: "policy_gate (UluCore)", result: policyResult.result, status: policyResult.error ? "error" : "ok" });

      // Step 5: Save to memory
      const saveResult = await proxyToBackend(`${env.STACKMEMORY_URL}/mcp`, {
        jsonrpc: "2.0",
        id: "fp-5",
        method: "tools/call",
        params: {
          name: "store_memory",
          arguments: {
            content: `Full pipeline for ${repo}: scan=${scanResult.error ? "error" : "ok"}, policy=${policyResult.error ? "error" : "ok"}`,
            type: "fact",
            tags: ["pipeline", "autoqa", "ulucore", repo],
          },
        },
      });
      steps.push({ step: "save_findings (StackMemory)", result: saveResult.result, status: saveResult.error ? "error" : "ok" });

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ workflow: "full_pipeline", steps, completedAt: new Date().toISOString() }, null, 2),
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
