import { spawn } from "node:child_process";
import type { McpServerConfig } from "@getpaseo/protocol/agent-types";
import { handleMcpJsonRpc, type McpDeps } from "../shared/mcp";
import { PLUGIN_VERSION } from "../shared/version";
import { getValidMcpOAuthToken } from "./mcp-oauth";

export interface McpToolTokenSummary {
  readonly name: string;
  readonly description: string;
  readonly tokens: number;
}

export type McpInspectResult =
  | {
      readonly ok: true;
      readonly toolCount: number;
      readonly totalTokens: number;
      readonly tools: McpToolTokenSummary[];
    }
  | { readonly ok: false; readonly error: string };

interface RawMcpTool {
  readonly name?: unknown;
  readonly description?: unknown;
  readonly inputSchema?: unknown;
}

const INSPECT_TIMEOUT_MS = 10_000;
const MAX_INSPECT_BYTES = 2 * 1024 * 1024;

export function estimateMcpToolsTokens(rawTools: readonly RawMcpTool[]): {
  toolCount: number;
  totalTokens: number;
  tools: McpToolTokenSummary[];
} {
  const tools: McpToolTokenSummary[] = [];
  let totalTokens = 0;

  for (const raw of rawTools) {
    if (!raw || typeof raw !== "object") continue;
    const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "unnamed";
    const description = typeof raw.description === "string" ? raw.description.trim() : "";
    const tokens = Math.max(1, Math.ceil(JSON.stringify(raw).length / 4));
    totalTokens += tokens;
    tools.push({ name, description: description.slice(0, 180), tokens });
  }

  tools.sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  return { toolCount: tools.length, totalTokens, tools };
}

function parseJsonRpcResponse(text: string, contentType: string | null): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  if (contentType?.toLowerCase().includes("text/event-stream") || trimmed.startsWith("event:") || trimmed.startsWith("data:")) {
    let last: Record<string, unknown> | null = null;
    for (const line of trimmed.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const parsed = JSON.parse(payload) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          last = parsed as Record<string, unknown>;
        }
      } catch {
        // Skip non-JSON SSE data frames.
      }
    }
    return last;
  }

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Malformed JSON
  }
  return null;
}

async function postMcpRpc(
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  signal: AbortSignal,
): Promise<{ ok: true; sessionId: string | null; payload: Record<string, unknown> | null } | { ok: false; error: string }> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify(body),
    redirect: "manual",
    signal,
  });
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get("location");
    return {
      ok: false,
      error: `Refused redirect (${res.status})${location ? ` to ${location}` : ""} during MCP inspection.`,
    };
  }
  const text = await res.text();
  if (text.length > MAX_INSPECT_BYTES) {
    return { ok: false, error: `MCP response exceeded ${MAX_INSPECT_BYTES}-byte limit.` };
  }
  if (res.status === 401 || res.status === 403) {
    return { ok: false, error: `Authentication required (${res.status}). Sign in or check your Authorization header.` };
  }
  if (!res.ok) {
    return { ok: false, error: `HTTP ${res.status}: ${text.slice(0, 180) || res.statusText}` };
  }
  const sessionId = res.headers.get("mcp-session-id");
  return {
    ok: true,
    sessionId,
    payload: parseJsonRpcResponse(text, res.headers.get("content-type")),
  };
}

async function inspectHttpMcpServer(
  config: Extract<McpServerConfig, { type: "http" | "sse" }>,
): Promise<McpInspectResult> {
  try {
    const parsed = new URL(config.url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { ok: false, error: `Unsupported MCP server URL protocol "${parsed.protocol}".` };
    }
  } catch {
    return { ok: false, error: `Invalid MCP server URL: "${config.url}".` };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), INSPECT_TIMEOUT_MS);

  try {
    const headers: Record<string, string> = { ...(config.headers ?? {}) };
    const hasAuth = Object.keys(headers).some((k) => k.toLowerCase() === "authorization");
    if (!hasAuth) {
      const token = await getValidMcpOAuthToken(config.url).catch(() => null);
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }

    const initRes = await postMcpRpc(
      config.url,
      headers,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "paseo-gen-ui-plus", version: PLUGIN_VERSION },
        },
      },
      controller.signal,
    );
    if (!initRes.ok) return initRes;

    if (initRes.sessionId) {
      headers["Mcp-Session-Id"] = initRes.sessionId;
    }

    // Best-effort initialized notification (some servers require it before tools/list).
    await fetch(config.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      redirect: "manual",
      signal: controller.signal,
    }).catch(() => undefined);

    const listRes = await postMcpRpc(
      config.url,
      headers,
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      controller.signal,
    );
    if (!listRes.ok) return listRes;

    const err = listRes.payload?.error as { message?: unknown } | undefined;
    if (err && typeof err === "object") {
      return { ok: false, error: typeof err.message === "string" ? err.message : "MCP tools/list failed." };
    }
    const result = listRes.payload?.result as { tools?: RawMcpTool[] } | undefined;
    const rawTools = Array.isArray(result?.tools) ? result.tools : [];
    return { ok: true, ...estimateMcpToolsTokens(rawTools) };
  } catch (err) {
    if (controller.signal.aborted) {
      return { ok: false, error: `Timed out after ${INSPECT_TIMEOUT_MS / 1000}s.` };
    }
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

async function inspectStdioMcpServer(
  config: Extract<McpServerConfig, { type: "stdio" }>,
): Promise<McpInspectResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: McpInspectResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch {
        // Ignore kill failures.
      }
      resolve(result);
    };

    const child = spawn(config.command, [...(config.args ?? [])], {
      env: { ...process.env, ...(config.env ?? {}) },
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stderrBuf = "";
    let stdoutBuf = "";
    let listSent = false;

    const timer = setTimeout(() => {
      finish({ ok: false, error: `Timed out after ${INSPECT_TIMEOUT_MS / 1000}s waiting for stdio MCP server.` });
    }, INSPECT_TIMEOUT_MS);

    child.on("error", (err) => {
      finish({ ok: false, error: `Failed to start "${config.command}": ${err.message}` });
    });

    child.on("exit", (code) => {
      if (!settled) {
        const detail = stderrBuf.trim().slice(0, 180);
        finish({ ok: false, error: `Server exited (code ${code ?? "unknown"})${detail ? `: ${detail}` : ""}` });
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderrBuf.length < 1024) stderrBuf += chunk.toString("utf8");
    });

    const sendLine = (msg: Record<string, unknown>) => {
      try {
        child.stdin?.write(`${JSON.stringify(msg)}\n`);
      } catch {
        // Ignore write error if process already closed.
      }
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf8");
      if (stdoutBuf.length > MAX_INSPECT_BYTES) {
        finish({ ok: false, error: `MCP stdio output exceeded ${MAX_INSPECT_BYTES}-byte limit.` });
        return;
      }
      let idx = stdoutBuf.indexOf("\n");
      while (idx !== -1) {
        const line = stdoutBuf.slice(0, idx).trim();
        stdoutBuf = stdoutBuf.slice(idx + 1);
        idx = stdoutBuf.indexOf("\n");
        if (!line) continue;
        let parsed: Record<string, unknown>;
        try {
          const obj = JSON.parse(line) as unknown;
          if (!obj || typeof obj !== "object" || Array.isArray(obj)) continue;
          parsed = obj as Record<string, unknown>;
        } catch {
          continue;
        }
        if (parsed.id === 1 && !listSent) {
          listSent = true;
          sendLine({ jsonrpc: "2.0", method: "notifications/initialized" });
          sendLine({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
        } else if (parsed.id === 2) {
          const err = parsed.error as { message?: unknown } | undefined;
          if (err && typeof err === "object") {
            finish({ ok: false, error: typeof err.message === "string" ? err.message : "MCP tools/list failed." });
            return;
          }
          const result = parsed.result as { tools?: RawMcpTool[] } | undefined;
          const rawTools = Array.isArray(result?.tools) ? result.tools : [];
          finish({ ok: true, ...estimateMcpToolsTokens(rawTools) });
          return;
        }
      }
    });

    sendLine({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "paseo-gen-ui-plus", version: PLUGIN_VERSION },
      },
    });
  });
}

export async function inspectMcpServerTools(config: McpServerConfig): Promise<McpInspectResult> {
  if (config.type === "stdio") {
    return inspectStdioMcpServer(config);
  }
  return inspectHttpMcpServer(config);
}

export async function inspectBuiltinGenuiTools(deps: McpDeps): Promise<McpInspectResult> {
  const res = await handleMcpJsonRpc(
    { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
    deps,
    { cwd: null, storageDir: null },
  );
  const result = (res as { result?: { tools?: RawMcpTool[] } } | null)?.result;
  const rawTools = Array.isArray(result?.tools) ? result.tools : [];
  return { ok: true, ...estimateMcpToolsTokens(rawTools) };
}
