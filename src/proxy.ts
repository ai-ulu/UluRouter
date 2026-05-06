/**
 * UluRouter — MCP Proxy
 * Forwards tool-call requests to backend MCP servers
 * via the Streamable HTTP protocol.
 */

export interface ProxyResult {
  success: boolean;
  data?: unknown;
  error?: string;
  backend?: string;
  latency_ms?: number;
}

/**
 * Fetch tool list from a backend server.
 * Handles both SSE and plain JSON responses.
 */
export async function fetchToolsFromBackend(backendUrl: string): Promise<{
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}[]> {
  try {
    const resp = await fetch(backendUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "tools-list",
        method: "tools/list",
        params: {},
      }),
    });

    if (!resp.ok) return [];

    const body = await parseResponseBody(resp);
    const parsed = JSON.parse(body);
    return parsed?.result?.tools ?? [];
  } catch {
    return [];
  }
}

/**
 * Proxy a full MCP request to a backend.
 * Forwards the raw JSON-RPC body and returns the backend's response.
 */
export async function proxyToBackend(
  backendUrl: string,
  request: { jsonrpc: string; id: string | number; method: string; params?: Record<string, unknown> },
): Promise<{ result?: unknown; error?: { code: number; message: string } }> {
  try {
    const resp = await fetch(backendUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
      },
      body: JSON.stringify(request),
    });

    if (!resp.ok) {
      return { error: { code: -32603, message: `Backend error: ${resp.status} ${resp.statusText}` } };
    }

    const body = await parseResponseBody(resp);
    const parsed = JSON.parse(body);

    if (parsed.error) {
      return { error: { code: parsed.error.code || -32603, message: parsed.error.message || "Backend error" } };
    }

    return { result: parsed.result };
  } catch (err: unknown) {
    return { error: { code: -32603, message: `Proxy error: ${err instanceof Error ? err.message : "Unknown"}` } };
  }
}

/**
 * Forward a tools/call request to a backend.
 * Returns structured ProxyResult with latency.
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
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
      },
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

    const body = await parseResponseBody(resp);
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
  const start = Date.now();
  try {
    const tools = await fetchToolsFromBackend(backendUrl);
    return { ok: true, tool_count: tools.length, latency_ms: Date.now() - start };
  } catch (err: unknown) {
    return { ok: false, tool_count: 0, latency_ms: Date.now() - start, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Parse response body — handles both SSE and plain JSON.
 */
async function parseResponseBody(resp: Response): Promise<string> {
  const contentType = resp.headers.get("content-type") || "";

  if (contentType.includes("text/event-stream")) {
    const text = await resp.text();
    const lines = text.split("\n");
    // Return the first data: line that has valid JSON
    for (const line of lines) {
      if (line.startsWith("data: ")) {
        return line.slice(6);
      }
    }
    throw new Error("No data line found in SSE response");
  }

  return await resp.text();
}
