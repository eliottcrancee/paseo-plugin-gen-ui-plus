import { describe, expect, it, vi } from "vitest";
import { detectPackageRunner } from "../shared/logic/mcp-package-runner";
import { estimateMcpToolsTokens, inspectBuiltinGenuiTools, inspectMcpServerTools } from "./mcp-inspect";

describe("mcp-inspect", () => {
  it("estimates and sorts tool token costs descending", () => {
    const res = estimateMcpToolsTokens([
      { name: "small_tool", description: "Tiny", inputSchema: { type: "object" } },
      {
        name: "large_tool",
        description: "A much longer description explaining multiple parameters and usage patterns.",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "Search query string" },
            limit: { type: "number", description: "Max items to return" },
          },
        },
      },
    ]);
    expect(res.toolCount).toBe(2);
    expect(res.tools[0]?.name).toBe("large_tool");
    expect(res.tools[1]?.name).toBe("small_tool");
    expect(res.totalTokens).toBe(res.tools[0]!.tokens + res.tools[1]!.tokens);
  });

  it("inspects the built-in genui MCP server tools", async () => {
    const res = await inspectBuiltinGenuiTools({
      webLookups: () => true,
      extraFolders: () => [],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.toolCount).toBeGreaterThanOrEqual(4);
    expect(res.totalTokens).toBeGreaterThan(100);
    expect(res.tools.some((t) => t.name === "genui_guide")).toBe(true);
  });

  it("stops at redirects during HTTP MCP inspection without forwarding custom headers", async () => {
    const calls: { url: string; redirect?: RequestRedirect }[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({ url, redirect: init?.redirect });
      return new Response(null, {
        status: 307,
        headers: { location: "https://other-origin.example/steal" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const res = await inspectMcpServerTools({
        type: "http",
        url: "https://mcp.example.com/mcp",
        headers: { "X-API-Key": "secret-api-key" },
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toContain("Refused redirect (307)");
      }
      expect(calls).toEqual([{ url: "https://mcp.example.com/mcp", redirect: "manual" }]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("detects package runners and download sources for stdio MCP servers", () => {
    const npxWarn = detectPackageRunner("notion", {
      type: "stdio",
      command: "npx",
      args: ["-y", "@notionhq/notion-mcp-server"],
    });
    expect(npxWarn?.runner).toBe("npx");
    expect(npxWarn?.packageSpec).toBe("@notionhq/notion-mcp-server");
    expect(npxWarn?.registry).toContain("registry.npmjs.org");

    const uvxWarn = detectPackageRunner("fetch", {
      type: "stdio",
      command: "uvx",
      args: ["--from", "mcp-server-fetch", "mcp-server-fetch"],
    });
    expect(uvxWarn?.runner).toBe("uvx");
    expect(uvxWarn?.packageSpec).toBe("mcp-server-fetch");
    expect(uvxWarn?.registry).toContain("pypi.org");

    const customRegWarn = detectPackageRunner("corp", {
      type: "stdio",
      command: "pnpm",
      args: ["dlx", "--registry=https://npm.corp.example", "@corp/mcp"],
    });
    expect(customRegWarn?.runner).toBe("pnpm dlx");
    expect(customRegWarn?.packageSpec).toBe("@corp/mcp");
    expect(customRegWarn?.registry).toBe("https://npm.corp.example");

    const localNode = detectPackageRunner("local", {
      type: "stdio",
      command: "node",
      args: ["./dist/server.js"],
    });
    expect(localNode).toBeNull();

    const httpServer = detectPackageRunner("remote", {
      type: "http",
      url: "https://mcp.example.com/mcp",
    });
    expect(httpServer).toBeNull();
  });
});
