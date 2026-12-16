import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkSpec } from "../shared/fallback";
import type { McpDeps } from "../shared/mcp";
import { agentStorageDir, loadScopedFile } from "./data-source";
import { buildMcpServerConfig, startMcpBridge, type McpBridgeHandle } from "./mcp-bridge";
import { readSkillForMcp, searchSkillsForMcp } from "./skills";

const tempDirs: string[] = [];
const bridges: McpBridgeHandle[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (bridges.length > 0) {
    const bridge = bridges.pop();
    if (bridge) await bridge.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function createBridgeDeps(homeDir: string): McpDeps {
  return {
    webLookups: () => false,
    extraFolders: () => [],
    examples: async () => ({ ok: true, text: "" }),
    checkUi: (spec, ctx) =>
      checkSpec(
        spec,
        (req) => loadScopedFile(ctx.cwd ?? null, ctx.storageDir ?? null, req.path, req),
        async () => null,
      ),
    skillsSearch: (query, limit, cwd) => searchSkillsForMcp(query, limit, cwd, homeDir),
    skillsRead: (name, cwd) => readSkillForMcp(name, cwd, homeDir),
  };
}

async function postRpc(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

describe("startMcpBridge credential scoping", () => {
  it("rejects unauthenticated and unknown bearer tokens", async () => {
    const homeDir = makeTempDir("genui-home-");
    const bridge = await startMcpBridge(createBridgeDeps(homeDir), { runtimeDir: null });
    bridges.push(bridge);

    const noAuth = await postRpc(bridge.url, { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(noAuth.status).toBe(401);

    const wrongAuth = await postRpc(
      bridge.url,
      { jsonrpc: "2.0", id: 2, method: "ping" },
      { Authorization: "Bearer deadbeef" },
    );
    expect(wrongAuth.status).toBe(401);
  });

  it("isolates file and skill reads per credential and ignores caller-supplied scope headers", async () => {
    const homeDir = makeTempDir("genui-home-");
    const wsA = makeTempDir("genui-ws-a-");
    const wsB = makeTempDir("genui-ws-b-");
    const storageA = makeTempDir("genui-store-a-");
    const storageB = makeTempDir("genui-store-b-");

    writeFileSync(path.join(wsA, "data.json"), JSON.stringify([{ label: "alpha", value: 1 }]), "utf8");
    writeFileSync(path.join(wsB, "secret.json"), JSON.stringify([{ label: "beta-secret", value: 99 }]), "utf8");
    writeFileSync(path.join(storageA, "note.json"), JSON.stringify([{ label: "store-a", value: 7 }]), "utf8");
    writeFileSync(path.join(storageB, "secret.json"), JSON.stringify([{ label: "store-b-secret", value: 42 }]), "utf8");

    mkdirSync(path.join(wsA, ".agents", "skills", "skill-a"), { recursive: true });
    writeFileSync(
      path.join(wsA, ".agents", "skills", "skill-a", "SKILL.md"),
      "---\nname: skill-a\ndescription: Workspace A skill\n---\nInstructions for A.\n",
      "utf8",
    );
    mkdirSync(path.join(wsB, ".agents", "skills", "skill-b"), { recursive: true });
    writeFileSync(
      path.join(wsB, ".agents", "skills", "skill-b", "SKILL.md"),
      "---\nname: skill-b\ndescription: Workspace B secret skill\n---\nSecret instructions for B.\n",
      "utf8",
    );

    const bridge = await startMcpBridge(createBridgeDeps(homeDir), { runtimeDir: null });
    bridges.push(bridge);

    const tokenA = bridge.issueCredential({ agentId: "agent-a", cwd: wsA, storageDir: storageA, kind: "session" });
    const tokenB = bridge.issueCredential({ agentId: "agent-b", cwd: wsB, storageDir: storageB, kind: "session" });
    expect(tokenA).not.toBe(tokenB);

    // Agent A can read its own workspace file and its own thread storage file.
    const ownWsCheck = await postRpc(
      bridge.url,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "genui_check_ui",
          arguments: { spec: 'rows = Load("data.json")\nText(rows[0].label)' },
        },
      },
      { Authorization: `Bearer ${tokenA}` },
    );
    expect(ownWsCheck.status).toBe(200);
    const ownWsResult = ownWsCheck.json.result as { isError?: boolean; content: { text: string }[] };
    expect(ownWsResult.isError).toBe(false);
    expect(ownWsResult.content[0]?.text).toContain("alpha");

    const ownStorageCheck = await postRpc(
      bridge.url,
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "genui_check_ui",
          arguments: { spec: 'rows = Load("$BB_THREAD_STORAGE/note.json")\nText(rows[0].label)' },
        },
      },
      { Authorization: `Bearer ${tokenA}` },
    );
    const ownStorageResult = ownStorageCheck.json.result as { isError?: boolean; content: { text: string }[] };
    expect(ownStorageResult.isError).toBe(false);
    expect(ownStorageResult.content[0]?.text).toContain("store-a");

    // Agent A attempts to spoof X-Genui-Cwd and X-Genui-Storage to point at Agent B's directories.
    const spoofedWsCheck = await postRpc(
      bridge.url,
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "genui_check_ui",
          arguments: { spec: 'rows = Load("secret.json")\nText(rows[0].label)' },
        },
      },
      {
        Authorization: `Bearer ${tokenA}`,
        "X-Genui-Cwd": wsB,
        "X-Genui-Storage": storageB,
      },
    );
    const spoofedWsResult = spoofedWsCheck.json.result as { isError?: boolean; content: { text: string }[] };
    expect(spoofedWsResult.isError).toBe(true);
    expect(spoofedWsResult.content[0]?.text).not.toContain("beta-secret");

    const spoofedStorageCheck = await postRpc(
      bridge.url,
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "genui_check_ui",
          arguments: { spec: 'rows = Load("$BB_THREAD_STORAGE/secret.json")\nText(rows[0].label)' },
        },
      },
      {
        Authorization: `Bearer ${tokenA}`,
        "X-Genui-Cwd": wsB,
        "X-Genui-Storage": storageB,
      },
    );
    const spoofedStorageResult = spoofedStorageCheck.json.result as { isError?: boolean; content: { text: string }[] };
    expect(spoofedStorageResult.isError).toBe(true);
    expect(spoofedStorageResult.content[0]?.text).not.toContain("store-b-secret");

    // Agent A spoofing X-Genui-Cwd cannot search or read Agent B's workspace skills.
    const spoofedSkillRead = await postRpc(
      bridge.url,
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: {
          name: "skills_read",
          arguments: { name: "skill-b" },
        },
      },
      {
        Authorization: `Bearer ${tokenA}`,
        "X-Genui-Cwd": wsB,
      },
    );
    const spoofedSkillResult = spoofedSkillRead.json.result as { isError?: boolean; content: { text: string }[] };
    expect(spoofedSkillResult.isError).toBe(true);
    expect(spoofedSkillResult.content[0]?.text).not.toContain("Secret instructions for B");

    // Agent A can still read its own workspace skill even if spoofed header is sent.
    const ownSkillRead = await postRpc(
      bridge.url,
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: {
          name: "skills_read",
          arguments: { name: "skill-a" },
        },
      },
      {
        Authorization: `Bearer ${tokenA}`,
        "X-Genui-Cwd": wsB,
      },
    );
    const ownSkillResult = ownSkillRead.json.result as { isError?: boolean; content: { text: string }[] };
    expect(ownSkillResult.isError).toBeUndefined();
    expect(ownSkillResult.content[0]?.text).toContain("Instructions for A");
  });

  it("supports late binding of storageDir and selective/full revocation", async () => {
    const homeDir = makeTempDir("genui-home-");
    const ws = makeTempDir("genui-ws-");
    const storage = makeTempDir("genui-store-");
    writeFileSync(path.join(storage, "thread.json"), JSON.stringify([{ ok: "bound-storage" }]), "utf8");

    const bridge = await startMcpBridge(createBridgeDeps(homeDir), { runtimeDir: null });
    bridges.push(bridge);

    // Issued at agent.create before agentId/storageDir is known.
    const agentToken = bridge.issueCredential({ cwd: ws, storageDir: null, kind: "agent" });

    // Before binding storageDir, $BB_THREAD_STORAGE is refused.
    const beforeBind = await postRpc(
      bridge.url,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "genui_check_ui",
          arguments: { spec: 'rows = Load("$BB_THREAD_STORAGE/thread.json")\nText(rows[0].ok)' },
        },
      },
      { Authorization: `Bearer ${agentToken}`, "X-Genui-Storage": storage },
    );
    expect((beforeBind.json.result as { isError?: boolean }).isError).toBe(true);

    // Once agent.created / agent.session_open binds agentId + storageDir, it succeeds.
    expect(bridge.bindCredential(agentToken, { agentId: "agent-1", cwd: ws, storageDir: storage })).toBe(true);
    // Bind-once immutability: cannot rebind an already-bound credential to another agent or storage.
    expect(bridge.bindCredential(agentToken, { agentId: "agent-2", cwd: ws, storageDir: storage })).toBe(false);
    expect(bridge.bindCredential(agentToken, { agentId: "agent-1", cwd: makeTempDir("genui-other-ws-"), storageDir: storage })).toBe(false);
    expect(bridge.bindCredential(agentToken, { agentId: "agent-1", cwd: ws, storageDir: makeTempDir("genui-other-store-") })).toBe(false);
    const afterBind = await postRpc(
      bridge.url,
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "genui_check_ui",
          arguments: { spec: 'rows = Load("$BB_THREAD_STORAGE/thread.json")\nText(rows[0].ok)' },
        },
      },
      { Authorization: `Bearer ${agentToken}` },
    );
    const afterBindResult = afterBind.json.result as { isError?: boolean; content: { text: string }[] };
    expect(afterBindResult.isError).toBe(false);
    expect(afterBindResult.content[0]?.text).toContain("bound-storage");

    // Issue a session token too; revoking "session" revokes only the session token.
    const sessionToken = bridge.issueCredential({
      agentId: "agent-1",
      cwd: ws,
      storageDir: storage,
      kind: "session",
    });
    bridge.revokeAgent("agent-1", "session");

    expect((await postRpc(bridge.url, { jsonrpc: "2.0", id: 3, method: "ping" }, { Authorization: `Bearer ${sessionToken}` })).status).toBe(401);
    expect((await postRpc(bridge.url, { jsonrpc: "2.0", id: 4, method: "ping" }, { Authorization: `Bearer ${agentToken}` })).status).toBe(200);

    // Revoking "all" revokes the agent token too.
    bridge.revokeAgent("agent-1", "all");
    expect((await postRpc(bridge.url, { jsonrpc: "2.0", id: 5, method: "ping" }, { Authorization: `Bearer ${agentToken}` })).status).toBe(401);
  });

  it("never writes tokens to the discovery file and persists only hashed grants across bridge restarts", async () => {
    const homeDir = makeTempDir("genui-home-");
    const runtimeDir = makeTempDir("genui-runtime-");
    const ws = makeTempDir("genui-ws-");
    writeFileSync(path.join(ws, "hello.json"), JSON.stringify([{ msg: "survived-reload" }]), "utf8");

    const bridge1 = await startMcpBridge(createBridgeDeps(homeDir), { runtimeDir });
    bridges.push(bridge1);

    const token = bridge1.issueCredential({ agentId: "agent-reload", cwd: ws, storageDir: null, kind: "agent" });
    const ephemeralSessionToken = bridge1.issueCredential({
      agentId: "agent-reload",
      cwd: ws,
      storageDir: null,
      kind: "session",
    });

    // Discovery file has ONLY url and pid — no token.
    expect(bridge1.discoveryFile).toBe(path.join(runtimeDir, "genui-mcp.json"));
    const discoveryRaw = readFileSync(bridge1.discoveryFile!, "utf8");
    const discovery = JSON.parse(discoveryRaw) as Record<string, unknown>;
    expect(discovery.url).toBe(bridge1.url);
    expect(discovery.token).toBeUndefined();
    expect(discoveryRaw).not.toContain(token);

    // Grants file stores only SHA-256 hash of long-lived "agent" credentials — never raw tokens or "session" entries.
    const grantsRaw = readFileSync(path.join(runtimeDir, "genui-mcp-grants.json"), "utf8");
    expect(grantsRaw).not.toContain(token);
    expect(grantsRaw).not.toContain(ephemeralSessionToken);
    expect(grantsRaw).not.toContain('"session"');

    // Config does not pass GENUI_AGENT_CWD or X-Genui-Cwd.
    const cfg = buildMcpServerConfig(bridge1, token);
    if (cfg.type === "stdio") {
      expect(cfg.env?.GENUI_MCP_TOKEN).toBe(token);
      expect(cfg.env?.GENUI_AGENT_CWD).toBeUndefined();
    } else if (cfg.type === "http") {
      expect(cfg.headers?.Authorization).toBe(`Bearer ${token}`);
      expect(cfg.headers?.["X-Genui-Cwd"]).toBeUndefined();
    }

    // Restart the bridge against the same runtimeDir; the existing token still authenticates with its bound scope.
    await bridge1.close();
    const bridge2 = await startMcpBridge(createBridgeDeps(homeDir), { runtimeDir });
    bridges.push(bridge2);

    const check = await postRpc(
      bridge2.url,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "genui_check_ui",
          arguments: { spec: 'rows = Load("hello.json")\nText(rows[0].msg)' },
        },
      },
      { Authorization: `Bearer ${token}` },
    );
    expect(check.status).toBe(200);
    const result = check.json.result as { isError?: boolean; content: { text: string }[] };
    expect(result.isError).toBe(false);
    expect(result.content[0]?.text).toContain("survived-reload");

    // Ephemeral session tokens are NOT persisted across bridge restarts.
    const staleSession = await postRpc(
      bridge2.url,
      { jsonrpc: "2.0", id: 2, method: "ping" },
      { Authorization: `Bearer ${ephemeralSessionToken}` },
    );
    expect(staleSession.status).toBe(401);
  });

  it("stdio shim prefers GENUI_MCP_SESSION_TOKEN and forwards requests using daemon-bound scope", async () => {
    const homeDir = makeTempDir("genui-home-");
    const runtimeDir = makeTempDir("genui-runtime-");
    const ws = makeTempDir("genui-ws-");
    const storage = makeTempDir("genui-store-");
    writeFileSync(path.join(storage, "stdio.json"), JSON.stringify([{ ok: "from-stdio-session" }]), "utf8");

    const bridge = await startMcpBridge(createBridgeDeps(homeDir), { runtimeDir });
    bridges.push(bridge);

    const agentToken = bridge.issueCredential({ cwd: ws, storageDir: null, kind: "agent" });
    const sessionToken = bridge.issueCredential({
      agentId: "agent-stdio",
      cwd: ws,
      storageDir: storage,
      kind: "session",
    });

    const child = spawn(process.execPath, [bridge.stableStdioScript!], {
      env: {
        ...process.env,
        GENUI_MCP_URL: bridge.url,
        GENUI_MCP_TOKEN: agentToken,
        GENUI_MCP_DISCOVERY_FILE: bridge.discoveryFile!,
        GENUI_MCP_SESSION_URL: bridge.url,
        GENUI_MCP_SESSION_TOKEN: sessionToken,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    const responseLine = await new Promise<string>((resolve, reject) => {
      let buf = "";
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error("Timed out waiting for stdio MCP response"));
      }, 5000);
      child.stdout.on("data", (chunk: Buffer) => {
        buf += chunk.toString("utf8");
        const nl = buf.indexOf("\n");
        if (nl !== -1) {
          clearTimeout(timer);
          resolve(buf.slice(0, nl));
        }
      });
      child.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 9,
          method: "tools/call",
          params: {
            name: "genui_check_ui",
            arguments: { spec: 'rows = Load("$BB_THREAD_STORAGE/stdio.json")\nText(rows[0].ok)' },
          },
        })}\n`,
      );
    });

    child.stdin.end();
    child.kill();

    const parsed = JSON.parse(responseLine) as {
      id: number;
      result: { isError?: boolean; content: { text: string }[] };
    };
    expect(parsed.id).toBe(9);
    expect(parsed.result.isError).toBe(false);
    expect(parsed.result.content[0]?.text).toContain("from-stdio-session");
  });

  it("blocks reading another agent's thread storage via absolute /tmp/opencode/genui-storage path", async () => {
    const wsA = makeTempDir("genui-ws-a-");
    const uniqueSuffix = `${process.pid}-${Date.now()}`;
    const storageA = agentStorageDir(`test-a-${uniqueSuffix}`);
    const storageB = agentStorageDir(`test-b-${uniqueSuffix}`);
    tempDirs.push(storageA, storageB);

    mkdirSync(storageA, { recursive: true });
    mkdirSync(storageB, { recursive: true });
    writeFileSync(path.join(storageA, "mine.json"), JSON.stringify([{ ok: "mine" }]), "utf8");
    writeFileSync(path.join(storageB, "other.json"), JSON.stringify([{ secret: "other-agent" }]), "utf8");

    const own = await loadScopedFile(wsA, storageA, path.join(storageA, "mine.json"));
    expect(own.ok).toBe(true);

    const cross = await loadScopedFile(wsA, storageA, path.join(storageB, "other.json"));
    expect(cross.ok).toBe(false);
  });
});
