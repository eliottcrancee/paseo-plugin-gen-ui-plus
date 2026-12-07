#!/usr/bin/env node
// Zero-dependency stdio MCP bridge for paseo-plugin-genui.
// Reads newline-delimited JSON-RPC 2.0 messages from stdin, forwards them to
// the Paseo plugin's localhost MCP bridge, and writes responses to stdout.
// Authenticates with the per-agent/session bearer token injected by the daemon
// (whose workspace and storage roots are bound server-side) and reads only the
// live bridge URL from GENUI_MCP_DISCOVERY_FILE across daemon restarts/reloads.

import { readFileSync } from "node:fs";
import readline from "node:readline";

const discoveryFile = process.env.GENUI_MCP_DISCOVERY_FILE || "";
const sessionUrl = process.env.GENUI_MCP_SESSION_URL || "";
const sessionToken = process.env.GENUI_MCP_SESSION_TOKEN || "";
const fallbackUrl = process.env.GENUI_MCP_URL || "";
const fallbackToken = process.env.GENUI_MCP_TOKEN || "";

const token = sessionToken || fallbackToken;

function readBridgeUrl() {
  if (discoveryFile) {
    try {
      const raw = readFileSync(discoveryFile, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.url === "string" && parsed.url.trim() !== "") {
        return parsed.url.trim();
      }
    } catch {
      // Fall back to env URL if discovery file is unavailable
    }
  }
  return sessionUrl || fallbackUrl || null;
}

function writeResponse(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

async function postToBridge(url, msg) {
  return fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(msg),
  });
}

async function handleLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return;

  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    writeResponse({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error" },
    });
    return;
  }

  const url = readBridgeUrl();
  if (!url || !token) {
    if (msg && msg.id !== undefined) {
      writeResponse({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32603, message: "Gen-UI MCP bridge endpoint is not configured" },
      });
    }
    return;
  }

  try {
    const res = await postToBridge(url, msg);
    if (res.status === 202 || res.status === 204) return;
    const text = await res.text();
    if (!text.trim()) return;
    process.stdout.write(`${text.trim()}\n`);
  } catch (err) {
    // Retry once with refreshed discovery URL in case the bridge restarted on a new port.
    if (discoveryFile) {
      const refreshedUrl = readBridgeUrl();
      if (refreshedUrl && refreshedUrl !== url) {
        try {
          const res = await postToBridge(refreshedUrl, msg);
          if (res.status === 202 || res.status === 204) return;
          const text = await res.text();
          if (text.trim()) process.stdout.write(`${text.trim()}\n`);
          return;
        } catch {
          // Fall through to report original error
        }
      }
    }

    if (msg && msg.id !== undefined) {
      writeResponse({
        jsonrpc: "2.0",
        id: msg.id,
        error: {
          code: -32603,
          message: `Could not reach Paseo Gen-UI MCP bridge: ${err instanceof Error ? err.message : String(err)}`,
        },
      });
    }
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

let queue = Promise.resolve();
rl.on("line", (line) => {
  queue = queue.then(() => handleLine(line));
});
