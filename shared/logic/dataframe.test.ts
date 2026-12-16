import { describe, expect, it } from "vitest";
import {
  computeColumnStats,
  dataFrameToCsv,
  dataFrameToJson,
  filterDataFrameRows,
  formatDataFrameCell,
  matchesColumnFilter,
  paginateDataFrameRows,
  resolveDataFrameColumns,
  sortDataFrameRows,
} from "./dataframe";

const SAMPLE_ROWS = [
  { id: 1, name: "Alpha", score: 92.5, active: true, created: "2026-12-01" },
  { id: 2, name: "Beta", score: 41, active: false, created: "2026-12-03" },
  { id: 3, name: "Gamma", score: null, active: true, created: "2026-12-02" },
  { id: 4, name: "Delta-10", score: 150, active: false, created: "2026-12-04" },
  { id: 5, name: "Delta-2", score: 78, active: true, created: null },
];

describe("dataframe logic", () => {
  it("infers columns and types from object rows and positional lists", () => {
    const cols = resolveDataFrameColumns(undefined, SAMPLE_ROWS);
    expect(cols.map((c) => [c.key, c.type])).toEqual([
      ["id", "number"],
      ["name", "string"],
      ["score", "number"],
      ["active", "boolean"],
      ["created", "date"],
    ]);

    const arrayCols = resolveDataFrameColumns(null, [
      ["a", 10],
      ["b", 20],
    ]);
    expect(arrayCols.map((c) => [c.key, c.type])).toEqual([
      ["Col 1", "string"],
      ["Col 2", "number"],
    ]);
  });

  it("computes numeric histograms, boolean percentages, and unique counts", () => {
    const cols = resolveDataFrameColumns(undefined, SAMPLE_ROWS);
    const scoreStats = computeColumnStats(SAMPLE_ROWS, cols[2]!, 2);
    expect(scoreStats.type).toBe("number");
    expect(scoreStats.nullCount).toBe(1);
    expect(scoreStats.min).toBe(41);
    expect(scoreStats.max).toBe(150);
    expect(scoreStats.bins).toHaveLength(6);
    expect(Math.max(...scoreStats.bins!)).toBe(1);

    const activeStats = computeColumnStats(SAMPLE_ROWS, cols[3]!, 3);
    expect(activeStats.trueCount).toBe(3);
    expect(activeStats.falseCount).toBe(2);
  });

  it("filters globally and per-column with numeric comparisons, ranges, and null checks", () => {
    const cols = resolveDataFrameColumns(undefined, SAMPLE_ROWS);

    expect(matchesColumnFilter(92.5, ">90")).toBe(true);
    expect(matchesColumnFilter(41, ">90")).toBe(false);
    expect(matchesColumnFilter(78, "50..100")).toBe(true);
    expect(matchesColumnFilter(null, "null")).toBe(true);
    expect(matchesColumnFilter(10, "!null")).toBe(true);

    const globalMatches = filterDataFrameRows(SAMPLE_ROWS, cols, "delta");
    expect(globalMatches.map((r) => r.originalIndex)).toEqual([3, 4]);

    const colMatches = filterDataFrameRows(SAMPLE_ROWS, cols, "", { score: ">=90", active: "true" });
    expect(colMatches.map((r) => r.originalIndex)).toEqual([0]);
  });

  it("sorts numbers, dates, and natural strings while keeping nulls last", () => {
    const cols = resolveDataFrameColumns(undefined, SAMPLE_ROWS);
    const all = filterDataFrameRows(SAMPLE_ROWS, cols, "");

    const byScoreAsc = sortDataFrameRows(all, cols, { key: "score", direction: "asc" });
    expect(byScoreAsc.map((r) => r.originalIndex)).toEqual([1, 4, 0, 3, 2]); // row 2 (null) is last

    const byScoreDesc = sortDataFrameRows(all, cols, { key: "score", direction: "desc" });
    expect(byScoreDesc.map((r) => r.originalIndex)).toEqual([3, 0, 4, 1, 2]); // row 2 (null) stays last

    const byNameAsc = sortDataFrameRows(all, cols, { key: "name", direction: "asc" });
    expect(byNameAsc.map((r) => (r.row as { name: string }).name)).toEqual([
      "Alpha",
      "Beta",
      "Delta-2",
      "Delta-10",
      "Gamma",
    ]);
  });

  it("paginates safely and exports filtered views to CSV and JSON", () => {
    const cols = resolveDataFrameColumns(undefined, SAMPLE_ROWS);
    const filtered = filterDataFrameRows(SAMPLE_ROWS, cols, "", { score: "!null" });
    const sorted = sortDataFrameRows(filtered, cols, { key: "score", direction: "desc" });
    const page1 = paginateDataFrameRows(sorted, 0, 2);
    expect(page1.totalPages).toBe(2);
    expect(page1.start).toBe(0);
    expect(page1.end).toBe(2);
    expect(page1.items).toHaveLength(2);

    const clamped = paginateDataFrameRows(sorted, 99, 2);
    expect(clamped.pageIndex).toBe(1);

    const csv = dataFrameToCsv(cols, sorted);
    expect(csv.split("\n")[0]).toBe("id,name,score,active,created");
    expect(csv).toContain("4,Delta-10,150,false,2026-12-04");

    const parsedJson = JSON.parse(dataFrameToJson(cols, sorted)) as { id: number }[];
    expect(parsedJson.map((r) => r.id)).toEqual([4, 1, 5, 2]);

    expect(formatDataFrameCell(1234.5)).toBe("1,234.5");
  });
});
