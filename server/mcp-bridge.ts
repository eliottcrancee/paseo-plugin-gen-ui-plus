import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { McpServerConfig } from "@getpaseo/protocol/agent-types";
import { handleMcpJsonRpc, type JsonRpcRequest, type McpDeps, type McpRequestContext } from "../shared/mcp";
import { packagePath } from "./data-source";

const MAX_BODY_BYTES = 128 * 1024;
const MAX_CREDENTIALS = 512;

export type McpCredentialKind = "agent" | "session";

export interface McpCredentialScope {
  readonly agentId?: string | null;
  readonly cwd: string | null;
  readonly storageDir: string | null;
  readonly kind?: McpCredentialKind;
}

export interface StartMcpBridgeOptions {
  /** Override the runtime directory for discovery/grants files, or `null` to disable disk files (useful in tests). */
  readonly runtimeDir?: string | null;
}

export interface McpBridgeHandle {
  readonly url: string;
  readonly discoveryFile: string | null;
  readonly stableStdioScript: string | null;
  /** Issues a unique per-agent/session bearer token bound on the daemon to `scope`. */
  issueCredential(scope: McpCredentialScope): string;
  /** Updates the daemon-side scope bound to an existing token (e.g. once agentId/storageDir is known). */
  bindCredential(token: string, scope: McpCredentialScope): boolean;
  /** Revokes credentials bound to `agentId` (`"session"` on close, `"all"` on archive). */
  revokeAgent(agentId: string, mode?: "session" | "all"): void;
  close(): Promise<void>;
}

interface StoredCredential {
  readonly hash: string;
  readonly agentId: string | null;
  readonly cwd: string | null;
  readonly storageDir: string | null;
  readonly kind: McpCredentialKind;
  readonly createdAt: number;
}

/**
 * Stable per-user directory for the MCP discovery file, hashed credential grants,
 * and stdio shim so resumed sessions survive Paseo daemon restarts and plugin reloads.
 */
function stableRuntimeDir(): string {
  const paseoDir = path.join(os.homedir(), ".paseo");
  if (existsSync(paseoDir)) return paseoDir;
  return os.tmpdir();
}

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function normalizeOptionalPath(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : path.resolve(trimmed);
}

function normalizeOptionalId(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function writeDiscoveryFile(dir: string | null, url: string): string | null {
  if (dir === null) return null;
  try {
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "genui-mcp.json");
    // Discovery file intentionally stores ONLY the live URL and PID — never any bearer token.
    writeFileSync(file, JSON.stringify({ url, pid: process.pid }), { encoding: "utf8", mode: 0o600 });
    return file;
  } catch {
    return null;
  }
}

function grantsFilePath(dir: string | null): string | null {
  return dir === null ? null : path.join(dir, "genui-mcp-grants.json");
}

function loadPersistedGrants(file: string | null): Map<string, StoredCredential> {
  const map = new Map<string, StoredCredential>();
  if (file === null || !existsSync(file)) return map;
  try {
    const raw = readFileSync(file, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return map;
    for (const item of parsed) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.hash !== "string" || !/^[a-f0-9]{64}$/.test(rec.hash)) continue;
      if (rec.kind === "session") continue;
      const kind: McpCredentialKind = "agent";
      const createdAt = typeof rec.createdAt === "number" && Number.isFinite(rec.createdAt) ? rec.createdAt : Date.now();
      map.set(rec.hash, {
        hash: rec.hash,
        agentId: normalizeOptionalId(typeof rec.agentId === "string" ? rec.agentId : null),
        cwd: normalizeOptionalPath(typeof rec.cwd === "string" ? rec.cwd : null),
        storageDir: normalizeOptionalPath(typeof rec.storageDir === "string" ? rec.storageDir : null),
        kind,
        createdAt,
      });
    }
    while (map.size > MAX_CREDENTIALS) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  } catch {
    // Ignore unreadable or malformed grants file
  }
  return map;
}

function persistGrants(file: string | null, credentials: ReadonlyMap<string, StoredCredential>): void {
  if (file === null) return;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    // Persists ONLY SHA-256 digests of long-lived "agent" credentials — never raw tokens,
    // and never ephemeral "session" credentials (which are invalidated on daemon restart).
    const persistent = [...credentials.values()].filter((entry) => entry.kind === "agent");
    writeFileSync(file, JSON.stringify(persistent), { encoding: "utf8", mode: 0o600 });
  } catch {
    // Best-effort persistence across daemon restarts
  }
}

function syncStableStdioScript(dir: string | null): string | null {
  const source = packagePath("server", "mcp-stdio.mjs");
  if (!existsSync(source)) return null;
  if (dir === null) return source;
  try {
    mkdirSync(dir, { recursive: true });
    const target = path.join(dir, "genui-mcp-stdio.mjs");
    copyFileSync(source, target);
    return target;
  } catch {
    return source;
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function authenticateRequest(
  req: IncomingMessage,
  credentials: ReadonlyMap<string, StoredCredential>,
): StoredCredential | null {
  const header = req.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
  const rawToken = header.slice("Bearer ".length).trim();
  if (rawToken === "") return null;
  const digest = hashToken(rawToken);
  const found = credentials.get(digest);
  if (!found) return null;
  const actual = Buffer.from(digest, "utf8");
  const expected = Buffer.from(found.hash, "utf8");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  return found;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

/**
 * Starts a localhost-only MCP JSON-RPC HTTP server on an ephemeral port.
 * Each agent/session receives a unique random bearer token bound on the daemon
 * to its assigned workspace (`cwd`) and thread storage (`storageDir`). Caller-
 * supplied scope headers are never trusted.
 */
export async function startMcpBridge(
  deps: McpDeps,
  options: StartMcpBridgeOptions = {},
): Promise<McpBridgeHandle> {
  const runtimeDir = options.runtimeDir === undefined ? stableRuntimeDir() : options.runtimeDir;
  const grantsFile = grantsFilePath(runtimeDir);
  const credentials = loadPersistedGrants(grantsFile);

  const issueCredential = (scope: McpCredentialScope): string => {
    const token = randomBytes(24).toString("hex");
    const hash = hashToken(token);
    credentials.set(hash, {
      hash,
      agentId: normalizeOptionalId(scope.agentId),
      cwd: normalizeOptionalPath(scope.cwd),
      storageDir: normalizeOptionalPath(scope.storageDir),
      kind: scope.kind ?? "agent",
      createdAt: Date.now(),
    });
    while (credentials.size > MAX_CREDENTIALS) {
      const oldest = credentials.keys().next().value;
      if (oldest === undefined) break;
      credentials.delete(oldest);
    }
    persistGrants(grantsFile, credentials);
    return token;
  };

  const bindCredential = (token: string, scope: McpCredentialScope): boolean => {
    const hash = hashToken(token);
    const existing = credentials.get(hash);
    if (!existing) return false;
    const nextAgentId = normalizeOptionalId(scope.agentId);
    const nextCwd = normalizeOptionalPath(scope.cwd);
    const nextStorageDir = normalizeOptionalPath(scope.storageDir);
    // Bind-once immutability: never re-point a credential already bound to a different agent, workspace, or storage.
    if (existing.agentId !== null && nextAgentId !== null && existing.agentId !== nextAgentId) return false;
    if (existing.cwd !== null && nextCwd !== null && existing.cwd !== nextCwd) return false;
    if (existing.storageDir !== null && nextStorageDir !== null && existing.storageDir !== nextStorageDir) return false;
    credentials.set(hash, {
      hash,
      agentId: existing.agentId ?? nextAgentId,
      cwd: existing.cwd ?? nextCwd,
      storageDir: existing.storageDir ?? nextStorageDir,
      kind: scope.kind ?? existing.kind,
      createdAt: existing.createdAt,
    });
    persistGrants(grantsFile, credentials);
    return true;
  };

  const revokeAgent = (agentId: string, mode: "session" | "all" = "all"): void => {
    const normalized = normalizeOptionalId(agentId);
    if (normalized === null) return;
    let changed = false;
    for (const [hash, entry] of credentials.entries()) {
      if (entry.agentId !== normalized) continue;
      if (mode === "session" && entry.kind !== "session") continue;
      credentials.delete(hash);
      changed = true;
    }
    if (changed) {
      persistGrants(grantsFile, credentials);
    }
  };

  const server = http.createServer(async (req, res) => {
    if (req.url !== "/mcp") {
      sendJson(res, 404, { error: "Not found" });
      return;
    }

    const bound = authenticateRequest(req, credentials);
    if (!bound) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }

    if (req.method === "GET") {
      sendJson(res, 405, { error: "Use POST for MCP JSON-RPC requests" });
      return;
    }

    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }

    let raw: string;
    try {
      raw = await readBody(req);
    } catch {
      sendJson(res, 413, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Request body too large" },
      });
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      sendJson(res, 400, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      });
      return;
    }

    // Scope always comes from the daemon-side credential binding, never from request headers.
    const ctx: McpRequestContext = {
      cwd: bound.cwd,
      storageDir: bound.storageDir,
    };

    if (Array.isArray(parsed)) {
      const responses = (
        await Promise.all(parsed.map((item) => handleMcpJsonRpc((item ?? {}) as JsonRpcRequest, deps, ctx)))
      ).filter((item): item is NonNullable<typeof item> => item !== null);
      if (responses.length === 0) {
        res.writeHead(202);
        res.end();
        return;
      }
      sendJson(res, 200, responses);
      return;
    }

    const response = await handleMcpJsonRpc((parsed ?? {}) as JsonRpcRequest, deps, ctx);
    if (response === null) {
      res.writeHead(202);
      res.end();
      return;
    }
    sendJson(res, 200, response);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${address.port}/mcp`;
  const discoveryFile = writeDiscoveryFile(runtimeDir, url);
  const stableStdioScript = syncStableStdioScript(runtimeDir);

  return {
    url,
    discoveryFile,
    stableStdioScript,
    issueCredential,
    bindCredential,
    revokeAgent,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

function nvmNodeCandidates(home: string, binName: string): string[] {
  const versionsDir = path.join(home, ".nvm", "versions", "node");
  if (!existsSync(versionsDir)) return [];
  try {
    return readdirSync(versionsDir)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((ver) => path.join(versionsDir, ver, "bin", binName));
  } catch {
    return [];
  }
}

/**
 * Finds a JS runtime (`node` or `bun`) that can execute `server/mcp-stdio.mjs`.
 * - Pure npm/Node or Bun Paseo daemon: `process.execPath` is already `node`/`bun`.
 * - Paseo desktop app / standalone binary (macOS, Linux & Windows): `process.execPath`
 *   points to `paseo` itself, so we search `PATH` and standard OS install locations.
 * - If none is found, `buildMcpServerConfig` falls back to `type: "http"` directly.
 */
export function resolveNodeExecutable(): string | null {
  const execBase = path.basename(process.execPath);
  if (/^(node|bun)(\.exe)?$/i.test(execBase)) {
    return process.execPath;
  }

  const isWin = process.platform === "win32";
  const binName = isWin ? "node.exe" : "node";
  const bunName = isWin ? "bun.exe" : "bun";
  const pathEnv = process.env.PATH ?? process.env.Path ?? "";
  const pathDirs = pathEnv.split(path.delimiter).filter(Boolean);
  const home = os.homedir();

  const platformCandidates: string[] = isWin
    ? [
        path.join(process.env.ProgramFiles ?? "C:\\Program Files", "nodejs", binName),
        ...(process.env["ProgramFiles(x86)"]
          ? [path.join(process.env["ProgramFiles(x86)"], "nodejs", binName)]
          : []),
        ...(process.env.NVM_SYMLINK ? [path.join(process.env.NVM_SYMLINK, binName)] : []),
        ...(process.env.LOCALAPPDATA
          ? [
              path.join(process.env.LOCALAPPDATA, "Programs", "nodejs", binName),
              path.join(process.env.LOCALAPPDATA, "Volta", "bin", binName),
              path.join(process.env.LOCALAPPDATA, "mise", "shims", binName),
            ]
          : []),
        path.join(home, "scoop", "shims", binName),
        path.join(home, ".volta", "bin", binName),
        path.join(home, ".bun", "bin", bunName),
      ]
    : [
        "/opt/homebrew/bin/node",
        "/usr/local/bin/node",
        "/usr/bin/node",
        "/home/linuxbrew/.linuxbrew/bin/node",
        path.join(home, ".volta", "bin", binName),
        path.join(home, ".fnm", "current", "bin", binName),
        path.join(home, ".local", "share", "mise", "shims", binName),
        path.join(home, ".asdf", "shims", binName),
        ...nvmNodeCandidates(home, binName),
        path.join(home, ".bun", "bin", bunName),
      ];

  const candidates = [
    ...pathDirs.map((dir) => path.join(dir, binName)),
    ...platformCandidates,
    ...pathDirs.map((dir) => path.join(dir, bunName)),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Builds the canonical Paseo `McpServerConfig` for an agent session using a
 * daemon-issued per-agent credential bound to that agent's workspace and storage.
 * Prefers `stdio` with a resolved `node` executable (universal across Pi
 * pi-mcp-adapter lazy loading, OpenCode, Claude Code, and Codex) and falls back
 * to `http` if `node` or the bridge script is unavailable.
 */
export function buildMcpServerConfig(bridge: McpBridgeHandle, token: string): McpServerConfig {
  const stdioScript = bridge.stableStdioScript ?? packagePath("server", "mcp-stdio.mjs");
  const nodeBin = resolveNodeExecutable();
  if (nodeBin !== null && existsSync(stdioScript)) {
    const env: Record<string, string> = {
      GENUI_MCP_URL: bridge.url,
      GENUI_MCP_TOKEN: token,
    };
    if (bridge.discoveryFile) env.GENUI_MCP_DISCOVERY_FILE = bridge.discoveryFile;
    return {
      type: "stdio",
      command: nodeBin,
      args: [stdioScript],
      env,
      alwaysLoad: false,
    };
  }

  return {
    type: "http",
    url: bridge.url,
    headers: {
      Authorization: `Bearer ${token}`,
    },
    alwaysLoad: false,
  };
}
