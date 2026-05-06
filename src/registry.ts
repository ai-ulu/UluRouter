/**
 * UluRouter — Tool Registry
 * Maps every tool name to its backend MCP server.
 * Uses "router" for local tools handled directly.
 */

export type BackendName = "ulucore" | "stackmemory" | "autoqa" | "router";

export interface BackendConfig {
  name: BackendName;
  label: string;
  url: string;          // filled at runtime from env
  description: string;
  category: string;
  color: string;
}

export const BACKENDS: Record<string, BackendConfig> = {
  ulucore: {
    name: "ulucore",
    label: "UluCore",
    url: "",
    description: "Policy engine, billing, auth, RBAC, webhooks",
    category: "platform",
    color: "#6366f1",
  },
  stackmemory: {
    name: "stackmemory",
    label: "StackMemory",
    url: "",
    description: "Shared memory layer for AI coding workflows",
    category: "memory",
    color: "#8b5cf6",
  },
  autoqa: {
    name: "autoqa",
    label: "AutoQA",
    url: "",
    description: "Autonomous QA — scan, impact, patch, verify, CI summary",
    category: "quality",
    color: "#06b6d4",
  },
};

/**
 * Static tool→backend routing table.
 * These match the ACTUAL tool names deployed on each backend.
 */
export const TOOL_REGISTRY: Record<string, BackendName> = {
  // ─── UluCore (16 tools) ───────────────────────────────────────
  process_action:           "ulucore",
  create_policy:            "ulucore",
  list_policies:            "ulucore",
  update_policy:            "ulucore",
  delete_policy:            "ulucore",
  simulate_policy:          "ulucore",
  get_events:               "ulucore",
  get_metrics:              "ulucore",
  signup:                   "ulucore",
  create_api_key:           "ulucore",
  get_billing_plans:        "ulucore",
  uc_role_management:       "ulucore",
  uc_policy_versioning:     "ulucore",
  uc_webhook_notifications: "ulucore",
  uc_rate_limiting:         "ulucore",
  uc_stripe_integration:    "ulucore",

  // ─── StackMemory (14 tools) ───────────────────────────────────
  search_memories:       "stackmemory",
  store_memory:          "stackmemory",
  update_memory:         "stackmemory",
  delete_memory:         "stackmemory",
  query_memories:        "stackmemory",
  list_memories:         "stackmemory",
  get_memory_graph:      "stackmemory",
  link_memories:         "stackmemory",
  sm_time_query:         "stackmemory",
  sm_memory_summary:     "stackmemory",
  sm_batch_operations:   "stackmemory",
  sm_export_memories:    "stackmemory",
  sm_concept_cluster:    "stackmemory",
  sm_import_memories:    "stackmemory",

  // ─── AutoQA (10 tools) ────────────────────────────────────────
  autoqa_scan_repo:         "autoqa",
  autoqa_patch_file:        "autoqa",
  autoqa_suggest_patch:     "autoqa",
  autoqa_impact_analysis:   "autoqa",
  autoqa_pr_summary:        "autoqa",
  autoqa_targeted_run_plan: "autoqa",
  autoqa_execute_run_plan:  "autoqa",
  autoqa_verify_patch:      "autoqa",
  autoqa_ci_summary:        "autoqa",
  autoqa_web_audit:         "autoqa",

  // ─── Router meta tools (handled locally) ──────────────────────
  router_status:        "router",
  router_list_backends: "router",
  router_health_check:  "router",
  router_orchestrate:   "router",
};

export function getBackendForTool(toolName: string): BackendName | null {
  return TOOL_REGISTRY[toolName] ?? null;
}

export function resolveBackendUrl(toolName: string, env: Record<string, string>): string | null {
  const backendId = getBackendForTool(toolName);
  if (!backendId || backendId === "router") return null;

  const urlKey = `${backendId.toUpperCase()}_URL`;
  const base = env[urlKey];
  if (!base) return null;

  // URL already ends with /mcp or not
  return base.endsWith("/mcp") ? base : `${base}/mcp`;
}

export function toolsByBackend(): Record<string, string[]> {
  const result: Record<string, string[]> = { ulucore: [], stackmemory: [], autoqa: [], router: [] };
  for (const [tool, backend] of Object.entries(TOOL_REGISTRY)) {
    result[backend].push(tool);
  }
  return result;
}
