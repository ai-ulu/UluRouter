# UluRouter — Unified MCP Gateway

> Single MCP endpoint that aggregates **StackMemory + AutoQA + UluCore** behind one Streamable HTTP URL.

## Architecture

```
┌─────────────┐
│   Client     │  (Claude, Cursor, VS Code, MCP Inspector)
└──────┬───────┘
       │ Streamable HTTP
       ▼
┌─────────────────────────────────────────┐
│           UluRouter (this repo)          │
│                                          │
│  ┌─────────────┐  ┌──────────────────┐   │
│  │ Router Tools │  │ Proxy (43 tools) │   │
│  │ • status     │  │ • 14 StackMemory │   │
│  │ • route      │  │ • 10 AutoQA      │   │
│  │ • orchestrate│  │ • 16 UluCore     │   │
│  └─────────────┘  └──────────────────┘   │
└───────────┬────────────┬────────────────┘
            │            │
    ┌───────▼──┐  ┌──────▼─────┐  ┌──────────┐
    │StackMemory│  │  AutoQA    │  │ UluCore  │
    │ (memory)  │  │ (quality)  │  │(platform)│
    └──────────┘  └────────────┘  └──────────┘
```

## Router-Native Tools

| Tool | Description |
|------|-------------|
| `router_status` | Health check + latency + tool counts for all 3 backends |
| `router_route` | Route any tool call to the correct backend |
| `router_orchestrate` | Cross-stack workflows (see below) |

## Orchestration Workflows

### `qa_with_memory`
StackMemory → pull context → AutoQA scan → store findings back

### `policy_gated_patch`
AutoQA suggest patch → UluCore policy gate (approve/reject/require_approval)

### `full_pipeline`
StackMemory pull → AutoQA scan → UluCore policy gate → store results back

## Quick Start

```bash
pnpm install
pnpm deploy   # deploys to Cloudflare Workers
```

## Environment Variables

| Variable | Example |
|----------|---------|
| `STACKMEMORY_URL` | `https://stackmemory-mcp.pages.dev` |
| `AUTOQA_URL` | `https://autoqa-mcp.pages.dev` |
| `ULUCORE_URL` | `https://ulucore-mcp.pages.dev` |

## Endpoints

| Path | Method | Description |
|------|--------|-------------|
| `/mcp` | GET/POST | Streamable HTTP MCP endpoint |
| `/health` | GET | JSON health check |

## MCP Client Config

```json
{
  "mcpServers": {
    "ulu-router": {
      "url": "https://ulu-router.agi-ulu-com-42.workers.dev/mcp"
    }
  }
}
```

## Stats

- **43 tools** (3 router + 14 StackMemory + 10 AutoQA + 16 UluCore)
- **3 backends**
- **3 orchestration workflows**
- Built on `@modelcontextprotocol/sdk` + Cloudflare Workers
