import { describe, expect, it } from "vitest";
import { compile, evaluate, initialState } from "../core";
import { exportNodesToMarkdown, extractCsvFromNodes } from "./export-block";

function evalSpec(spec: string) {
  const compiled = compile(spec);
  expect(compiled.diagnostics).toEqual([]);
  expect(compiled.program).not.toBeNull();
  const program = compiled.program!;
  return evaluate(program, initialState(program)).roots;
}

describe("export-block helpers", () => {
  it("exports evaluated nodes to Markdown reflecting state", () => {
    const roots = evalSpec(`$n = 3
Card("Summary", [Metric("Count", fmt($n))])`);
    const md = exportNodesToMarkdown(roots);
    expect(md).toContain("Summary");
    expect(md).toContain("Count");
    expect(md).toContain("3");
  });

  it("extracts RFC-4180 CSV from Table nodes", () => {
    const roots = evalSpec(`Card("Sales", [
  Table(["Region", "Revenue"], [["US, West", 1200], ["EU", 950]])
])`);
    expect(extractCsvFromNodes(roots)).toBe('Region,Revenue\n"US, West",1200\nEU,950');
  });

  it("extracts CSV from Chart nodes", () => {
    const roots = evalSpec(`Chart("bar", ["Q1", "Q2"], { Revenue: [10, 20], Cost: [5, 8] })`);
    expect(extractCsvFromNodes(roots)).toBe("Label,Revenue,Cost\nQ1,10,5\nQ2,20,8");
  });

  it("returns null for blocks with no tabular or chart data", () => {
    const roots = evalSpec(`Card("Note", [Text("Hello world")])`);
    expect(extractCsvFromNodes(roots)).toBeNull();
  });
});
