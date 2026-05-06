/**
 * UluRouter — Tool Registry
 * Maps every tool name to its backend MCP server.
 */

export type BackendId = "stackmemory" | "autoqa" | "ulucore";

export interface BackendConfig {
  id: BackendId;
  label: string;
  url: string;          // base URL without /mcp
  description: string;
}

export const BACKENDS: Record<BackendId, BackendConfig> = {
  stackmemory: {
    id: "stackmemory",
    label: "StackMemory",
    url: "",            // filled at runtime from env
    description: "Persistent memory layer — store, recall, cluster, and link memories.",
  },
  autoqa: {
    id: "autoqa",
    label: "AutoQA",
    url: "",
    description: "Quality assurance layer — scan, lint, test, and patch code.",
  },
  ulucore: {
    id: "ulucore",
    label: "UluCore",
    url: "",
    description: "Platform governance layer — policies, RBAC, billing, webhooks.",
  },
};

/**
 * Static tool→backend routing table.
 * Every tool from every backend is listed here so the router can forward
 * tool-call requests without asking each backend first.
 */
export const TOOL_REGISTRY: Record<string, BackendId> = {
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
  autoqa_scan_repo:       "autoqa",
  autoqa_patch_file:      "autoqa",
  autoqa_suggest_patch:   "autoqa",
  autoqa_impact_analysis: "autoqa",
  autoqa_pr_summary:      "autoqa",
  autoqa_targeted_run_plan: "autoqa",
  autoqa_execute_run_plan:  "autoqa",
  autoqa_verify_patch:    "autoqa",
  autoqa_ci_summary:      "autoqa",
  autoqa_web_audit:       "autoqa",

  // ─── UluCore (16 tools) ───────────────────────────────────────
  process_action:         "ulucore",
  create_policy:          "ulucore",
  list_policies:          "ulucore",
  update_policy:          "ulucore",
  delete_policy:          "ulucore",
  get_events:             "ulucore",
  get_metrics:            "ulucore",
  simulate_policy:        "ulucore",
  signup:                 "ulucore",
  create_api_key:         "ulucore",
  get_billing_plans:      "ulucore",
  uc_role_management:     "ulucore",
  uc_policy_versioning:   "ulucore",
  uc_webhook_notifications: "ulucore",
  uc_rate_limiting:       "ulucore",
  uc_stripe_integration:  "ulucore",
};

/**
 * Resolve a tool name → backend URL (with /mcp suffix).
 */
export function resolveBackend(toolName: string, env: Record<string, string>): string | null {
  const backendId = TOOL_REGISTRY[toolName];
  if (!backendId) return null;

  const urlKey = `${backendId.toUpperCase()}_URL` as string;
  const base = env[urlKey] || env[`${backendId}_url`];
  if (!base) return null;

  return `${base}/mcp`;
}

/**
 * Get all tools grouped by backend.
 */
export function toolsByBackend(): Record<BackendId, string[]> {
  const result: Record<BackendId, string[]> = { stackmemory: [], autoqa: [], ulucore: [] };
  for (const [tool, backend] of Object.entries(TOOL_REGISTRY)) {
    result[backend].push(tool);
  }
  return result;
}
