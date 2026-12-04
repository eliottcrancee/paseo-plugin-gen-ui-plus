import { describe, expect, it } from "vitest";
import { estimateMcpToolsTokens, inspectBuiltinGenuiTools } from "./mcp-inspect";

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
});
