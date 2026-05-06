/**
 * UluRouter — MCP Proxy
 * Forwards tool-call requests to the correct backend MCP server
 * using the Streamable HTTP protocol.
 */

export interface ProxyResult {
  success: boolean;
  data?: unknown;
  error?: string;
  backend?: string;
  latency_ms?: number;
}

/**
 * Forward a tools/list request to a backend and return the parsed result.
 */
export async function fetchToolList(backendUrl: string): Promise<{ tools: unknown[]; latency_ms: number }> {
  const start = Date.now();
  const resp = await fetch(backendUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {},
    }),
  });

  const latency_ms = Date.now() - start;

  if (!resp.ok) {
    throw new Error(`Backend returned ${resp.status}`);
  }

  // Streamable HTTP may return SSE or plain JSON
  const contentType = resp.headers.get("content-type") || "";
  let body: string;

  if (contentType.includes("text/event-stream")) {
    body = await parseSSE(resp);
  } else {
    body = await resp.text();
  }

  const parsed = JSON.parse(body);
  const tools = parsed?.result?.tools || [];
  return { tools, latency_ms };
}

/**
 * Forward a tools/call request to a backend.
 */
export async function proxyToolCall(
  backendUrl: string,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ProxyResult> {
  const start = Date.now();

  try {
    const resp = await fetch(backendUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: crypto.randomUUID(),
        method: "tools/call",
        params: { name: toolName, arguments: args },
      }),
    });

    const latency_ms = Date.now() - start;

    if (!resp.ok) {
      return { success: false, error: `Backend ${resp.status}`, backend: backendUrl, latency_ms };
    }

    const contentType = resp.headers.get("content-type") || "";
    let body: string;

    if (contentType.includes("text/event-stream")) {
      body = await parseSSE(resp);
    } else {
      body = await resp.text();
    }

    const parsed = JSON.parse(body);

    if (parsed.error) {
      return {
        success: false,
        error: parsed.error.message || JSON.stringify(parsed.error),
        backend: backendUrl,
        latency_ms,
      };
    }

    return {
      success: true,
      data: parsed.result,
      backend: backendUrl,
      latency_ms,
    };
  } catch (err: unknown) {
    const latency_ms = Date.now() - start;
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
      backend: backendUrl,
      latency_ms,
    };
  }
}

/**
 * Health-check a backend by sending tools/list.
 */
export async function healthCheck(backendUrl: string): Promise<{
  ok: boolean;
  tool_count: number;
  latency_ms: number;
  error?: string;
}> {
  try {
    const { tools, latency_ms } = await fetchToolList(backendUrl);
    return { ok: true, tool_count: tools.length, latency_ms };
  } catch (err: unknown) {
    return { ok: false, tool_count: 0, latency_ms: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Parse SSE stream and return the first data payload.
 */
async function parseSSE(resp: Response): Promise<string> {
  const text = await resp.text();
  const lines = text.split("\n");
  for (const line of lines) {
    if (line.startsWith("data: ")) {
      return line.slice(6);
    }
  }
  throw new Error("No data line found in SSE response");
}
