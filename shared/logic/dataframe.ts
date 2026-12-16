import type { Value } from "../core/types";
import { isNode, isObject, list, text } from "./values";

export type DataFrameColumnType = "number" | "boolean" | "date" | "string" | "json";

export interface DataFrameColumn {
  readonly key: string;
  readonly label: string;
  readonly type: DataFrameColumnType;
}

export interface DataFrameColumnStats {
  readonly key: string;
  readonly type: DataFrameColumnType;
  readonly totalCount: number;
  readonly nonNullCount: number;
  readonly nullCount: number;
  readonly uniqueCount: number;
  readonly min?: number;
  readonly max?: number;
  readonly mean?: number;
  /** 6-bin normalized histogram heights in [0, 1] for numeric columns. */
  readonly bins?: readonly number[];
  readonly trueCount?: number;
  readonly falseCount?: number;
  readonly topValue?: string;
  readonly topCount?: number;
}

export type SortDirection = "asc" | "desc";

export interface DataFrameSort {
  readonly key: string;
  readonly direction: SortDirection;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function isPlainRecord(value: unknown): value is Record<string, Value> {
  return isObject(value) && !isNode(value) && !("kind" in value);
}

/** Extracts raw cell value from either an array row or an object row. */
export function getRowCell(row: Value, col: Pick<DataFrameColumn, "key" | "label">, colIndex: number): Value {
  if (Array.isArray(row)) {
    return colIndex < row.length ? row[colIndex]! : null;
  }
  if (isPlainRecord(row)) {
    const rec = row as Record<string, Value>;
    if (Object.hasOwn(rec, col.key)) return rec[col.key]!;
    if (Object.hasOwn(rec, col.label)) return rec[col.label]!;
    return null;
  }
  return colIndex === 0 ? row : null;
}

function inferColumnType(rows: readonly Value[], col: Pick<DataFrameColumn, "key" | "label">, colIndex: number): DataFrameColumnType {
  const sampleLimit = Math.min(rows.length, 200);
  let numCount = 0;
  let boolCount = 0;
  let dateCount = 0;
  let jsonCount = 0;
  let strCount = 0;
  let seen = 0;

  for (let i = 0; i < sampleLimit; i += 1) {
    const val = getRowCell(rows[i]!, col, colIndex);
    if (val === null || val === undefined) continue;
    seen += 1;
    if (typeof val === "number" && Number.isFinite(val)) {
      numCount += 1;
    } else if (typeof val === "boolean") {
      boolCount += 1;
    } else if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed !== "" && ISO_DATE_RE.test(trimmed)) {
        dateCount += 1;
      } else {
        strCount += 1;
      }
    } else if (typeof val === "object") {
      jsonCount += 1;
    }
  }

  if (seen === 0) return "string";
  if (numCount === seen) return "number";
  if (boolCount === seen) return "boolean";
  if (dateCount === seen) return "date";
  if (jsonCount === seen) return "json";
  if (numCount > 0 && numCount >= seen * 0.8 && strCount === 0) return "number";
  if (dateCount > 0 && dateCount >= seen * 0.8) return "date";
  return "string";
}

/**
 * Normalizes explicit columns (`string` or `{ key, label }`) or infers them
 * automatically from `rows` (supporting both object records and positional lists).
 */
export function resolveDataFrameColumns(rawColumns: Value | undefined, rows: readonly Value[]): DataFrameColumn[] {
  const explicit = rawColumns !== undefined && rawColumns !== null ? list(rawColumns) : [];
  const baseCols: { key: string; label: string }[] = [];

  if (explicit.length > 0) {
    for (const item of explicit) {
      if (isPlainRecord(item)) {
        const rec = item as Record<string, Value>;
        const label = text(rec.label ?? rec.key);
        const key = text(rec.key ?? rec.label);
        if (key !== "" || label !== "") baseCols.push({ key: key || label, label: label || key });
      } else {
        const label = text(item);
        baseCols.push({ key: label, label });
      }
    }
  } else {
    const seenKeys = new Set<string>();
    const scanLimit = Math.min(rows.length, 100);
    let maxArrayWidth = 0;

    for (let i = 0; i < scanLimit; i += 1) {
      const row = rows[i];
      if (isPlainRecord(row)) {
        for (const k of Object.keys(row)) {
          if (!seenKeys.has(k)) {
            seenKeys.add(k);
            baseCols.push({ key: k, label: k });
          }
        }
      } else if (Array.isArray(row)) {
        maxArrayWidth = Math.max(maxArrayWidth, row.length);
      }
    }

    if (baseCols.length === 0 && maxArrayWidth > 0) {
      for (let c = 0; c < maxArrayWidth; c += 1) {
        const label = `Col ${c + 1}`;
        baseCols.push({ key: label, label });
      }
    }
  }

  return baseCols.map((c, idx) => ({
    key: c.key,
    label: c.label,
    type: inferColumnType(rows, c, idx),
  }));
}

/** Formats a DataFrame scalar/object cell to clean readable text for display and search. */
export function formatDataFrameCell(value: Value): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return String(value);
    if (Number.isInteger(value)) return value.toLocaleString("en-US");
    const abs = Math.abs(value);
    const maxFrac = abs >= 1000 ? 2 : abs >= 1 ? 4 : 6;
    return value.toLocaleString("en-US", { maximumFractionDigits: maxFrac });
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return value;
  if (isNode(value)) return `[${value.type}]`;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Computes Marimo-style column summary statistics (min/max/mean/histogram, unique counts, nulls). */
export function computeColumnStats(
  rows: readonly Value[],
  col: DataFrameColumn,
  colIndex: number,
): DataFrameColumnStats {
  const totalCount = rows.length;
  let nullCount = 0;
  const freq = new Map<string, number>();
  const nums: number[] = [];
  let trueCount = 0;
  let falseCount = 0;

  for (let i = 0; i < totalCount; i += 1) {
    const val = getRowCell(rows[i]!, col, colIndex);
    if (val === null || val === undefined || (typeof val === "string" && val.trim() === "")) {
      nullCount += 1;
      continue;
    }
    if (typeof val === "number" && Number.isFinite(val)) {
      nums.push(val);
    } else if (typeof val === "boolean") {
      if (val) trueCount += 1;
      else falseCount += 1;
    }
    const key = typeof val === "string" ? val : formatDataFrameCell(val);
    freq.set(key, (freq.get(key) ?? 0) + 1);
  }

  const nonNullCount = totalCount - nullCount;
  const uniqueCount = freq.size;

  let topValue: string | undefined;
  let topCount = 0;
  for (const [k, count] of freq.entries()) {
    if (count > topCount) {
      topCount = count;
      topValue = k;
    }
  }

  if (col.type === "number" && nums.length > 0) {
    let min = nums[0]!;
    let max = nums[0]!;
    let sum = 0;
    for (const n of nums) {
      if (n < min) min = n;
      if (n > max) max = n;
      sum += n;
    }
    const mean = sum / nums.length;
    const binCount = 6;
    const rawBins = Array<number>(binCount).fill(0);
    if (max === min) {
      rawBins[Math.floor(binCount / 2)] = nums.length;
    } else {
      const span = max - min;
      for (const n of nums) {
        const idx = Math.min(binCount - 1, Math.floor(((n - min) / span) * binCount));
        rawBins[idx]! += 1;
      }
    }
    const peak = Math.max(1, ...rawBins);
    const bins = rawBins.map((b) => b / peak);
    return {
      key: col.key,
      type: col.type,
      totalCount,
      nonNullCount,
      nullCount,
      uniqueCount,
      min,
      max,
      mean,
      bins,
    };
  }

  if (col.type === "boolean") {
    return {
      key: col.key,
      type: col.type,
      totalCount,
      nonNullCount,
      nullCount,
      uniqueCount,
      trueCount,
      falseCount,
    };
  }

  return {
    key: col.key,
    type: col.type,
    totalCount,
    nonNullCount,
    nullCount,
    uniqueCount,
    ...(topValue !== undefined ? { topValue, topCount } : {}),
  };
}

/**
 * Matches a single cell against a column filter query.
 * Supports numeric comparisons (`>10`, `>=10`, `<5`, `<=5`, `10..50`, `=42`),
 * null checks (`null`, `!null`), or case-insensitive substring matching.
 */
export function matchesColumnFilter(cell: Value, rawFilter: string): boolean {
  const q = rawFilter.trim();
  if (q === "") return true;
  const lower = q.toLowerCase();

  if (lower === "null" || lower === "is:null") {
    return cell === null || cell === undefined || (typeof cell === "string" && cell.trim() === "");
  }
  if (lower === "!null" || lower === "not:null") {
    return cell !== null && cell !== undefined && !(typeof cell === "string" && cell.trim() === "");
  }

  const rangeMatch = /^(-?\d+(?:\.\d+)?)\.\.(-?\d+(?:\.\d+)?)$/.exec(q);
  if (rangeMatch) {
    const lo = Number(rangeMatch[1]);
    const hi = Number(rangeMatch[2]);
    const num = typeof cell === "number" ? cell : typeof cell === "string" && cell.trim() !== "" ? Number(cell) : NaN;
    return Number.isFinite(num) && num >= Math.min(lo, hi) && num <= Math.max(lo, hi);
  }

  const cmpMatch = /^(<=|>=|<|>|=)\s*(-?\d+(?:\.\d+)?)$/.exec(q);
  if (cmpMatch) {
    const op = cmpMatch[1]!;
    const target = Number(cmpMatch[2]);
    const num = typeof cell === "number" ? cell : typeof cell === "string" && cell.trim() !== "" ? Number(cell) : NaN;
    if (!Number.isFinite(num)) return false;
    switch (op) {
      case ">":
        return num > target;
      case ">=":
        return num >= target;
      case "<":
        return num < target;
      case "<=":
        return num <= target;
      case "=":
        return num === target;
    }
  }

  const formatted = formatDataFrameCell(cell).toLowerCase();
  const rawStr = typeof cell === "string" ? cell.toLowerCase() : "";
  return formatted.includes(lower) || rawStr.includes(lower);
}

export interface IndexedDataFrameRow {
  readonly originalIndex: number;
  readonly row: Value;
}

/** Filters `rows` by global search text and per-column filter expressions, preserving original row indices. */
export function filterDataFrameRows(
  rows: readonly Value[],
  columns: readonly DataFrameColumn[],
  search: string,
  columnFilters: Readonly<Record<string, string>> = {},
): IndexedDataFrameRow[] {
  const needle = search.trim().toLowerCase();
  const activeColFilters = columns
    .map((col, idx) => ({ col, idx, query: (columnFilters[col.key] ?? "").trim() }))
    .filter((entry) => entry.query !== "");

  const out: IndexedDataFrameRow[] = [];
  for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
    const row = rows[rIdx]!;

    if (activeColFilters.length > 0) {
      let ok = true;
      for (const f of activeColFilters) {
        if (!matchesColumnFilter(getRowCell(row, f.col, f.idx), f.query)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
    }

    if (needle !== "") {
      let matched = false;
      for (let cIdx = 0; cIdx < columns.length; cIdx += 1) {
        const cell = getRowCell(row, columns[cIdx]!, cIdx);
        if (cell === null || cell === undefined) continue;
        const raw = typeof cell === "string" ? cell.toLowerCase() : "";
        if (raw.includes(needle) || formatDataFrameCell(cell).toLowerCase().includes(needle)) {
          matched = true;
          break;
        }
      }
      if (!matched) continue;
    }

    out.push({ originalIndex: rIdx, row });
  }
  return out;
}

function compareCells(a: Value, b: Value, type: DataFrameColumnType): number {
  const aEmpty = a === null || a === undefined || (typeof a === "string" && a.trim() === "");
  const bEmpty = b === null || b === undefined || (typeof b === "string" && b.trim() === "");
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1; // Nulls always sort last
  if (bEmpty) return -1;

  if (type === "number" || (typeof a === "number" && typeof b === "number")) {
    const na = typeof a === "number" ? a : Number(a);
    const nb = typeof b === "number" ? b : Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  }

  if (type === "boolean" || (typeof a === "boolean" && typeof b === "boolean")) {
    const ba = a === true ? 1 : a === false ? 0 : -1;
    const bb = b === true ? 1 : b === false ? 0 : -1;
    if (ba !== bb) return ba - bb;
  }

  if (type === "date") {
    const ta = Date.parse(String(a));
    const tb = Date.parse(String(b));
    if (Number.isFinite(ta) && Number.isFinite(tb)) return ta - tb;
  }

  return formatDataFrameCell(a).localeCompare(formatDataFrameCell(b), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

/** Sorts filtered DataFrame rows by `sort`, keeping nulls last and preserving stability via `originalIndex`. */
export function sortDataFrameRows(
  rows: readonly IndexedDataFrameRow[],
  columns: readonly DataFrameColumn[],
  sort: DataFrameSort | null,
): IndexedDataFrameRow[] {
  if (!sort) return [...rows];
  const colIndex = columns.findIndex((c) => c.key === sort.key);
  if (colIndex === -1) return [...rows];
  const col = columns[colIndex]!;
  const dir = sort.direction === "desc" ? -1 : 1;

  return [...rows].sort((left, right) => {
    const la = getRowCell(left.row, col, colIndex);
    const rb = getRowCell(right.row, col, colIndex);
    const aEmpty = la === null || la === undefined || (typeof la === "string" && la.trim() === "");
    const bEmpty = rb === null || rb === undefined || (typeof rb === "string" && rb.trim() === "");
    if (aEmpty && bEmpty) return left.originalIndex - right.originalIndex;
    if (aEmpty) return 1;
    if (bEmpty) return -1;
    const cmp = compareCells(la, rb, col.type);
    if (cmp !== 0) return cmp * dir;
    return left.originalIndex - right.originalIndex;
  });
}

/** Returns a safe page slice along with clamped `pageIndex` and `totalPages`. */
export function paginateDataFrameRows<T>(
  rows: readonly T[],
  requestedPage: number,
  pageSize: number,
): {
  readonly items: readonly T[];
  readonly pageIndex: number;
  readonly totalPages: number;
  readonly start: number;
  readonly end: number;
} {
  const safeSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(rows.length / safeSize));
  const pageIndex = Math.max(0, Math.min(requestedPage, totalPages - 1));
  const start = pageIndex * safeSize;
  const end = Math.min(rows.length, start + safeSize);
  return {
    items: rows.slice(start, end),
    pageIndex,
    totalPages,
    start,
    end,
  };
}

function escapeCsvCell(raw: string): string {
  if (/[",\r\n]/.test(raw)) return `"${raw.replace(/"/g, '""')}"`;
  return raw;
}

/** Serializes the visible columns and rows (unformatted raw values) to RFC-4180 CSV. */
export function dataFrameToCsv(columns: readonly DataFrameColumn[], rows: readonly IndexedDataFrameRow[]): string {
  const header = columns.map((c) => escapeCsvCell(c.label)).join(",");
  const lines = rows.map(({ row }) =>
    columns
      .map((col, idx) => {
        const val = getRowCell(row, col, idx);
        if (val === null || val === undefined) return "";
        if (typeof val === "string") return escapeCsvCell(val);
        if (typeof val === "number" || typeof val === "boolean") return String(val);
        return escapeCsvCell(formatDataFrameCell(val));
      })
      .join(","),
  );
  return [header, ...lines].join("\n");
}

/** Serializes the visible columns and rows to pretty JSON records. */
export function dataFrameToJson(columns: readonly DataFrameColumn[], rows: readonly IndexedDataFrameRow[]): string {
  const records = rows.map(({ row }) =>
    Object.fromEntries(columns.map((col, idx) => [col.key, getRowCell(row, col, idx)])),
  );
  return JSON.stringify(records, null, 2);
}
