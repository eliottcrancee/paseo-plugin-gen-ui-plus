import { toMarkdown } from "../core/markdown";
import type { UiNode, Value } from "../core/types";

function escapeCsvCell(raw: string): string {
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

function formatCellValue(value: Value): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(formatCellValue).join("; ");
  if (typeof value === "object") {
    if ("kind" in value && typeof value.kind === "string" && "props" in value) {
      return toMarkdown([value as UiNode]).replace(/\s+/g, " ").trim();
    }
    if ("value" in value && (value as { value?: unknown }).value !== undefined) {
      return formatCellValue((value as { value: Value }).value);
    }
    if ("label" in value && typeof (value as { label?: unknown }).label === "string") {
      return (value as { label: string }).label;
    }
    return JSON.stringify(value);
  }
  return String(value);
}

function formatCsv(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];
  return lines.join("\n");
}

function tableNodeToCsv(node: UiNode): string | null {
  const rowsRaw = node.props.rows;
  if (!Array.isArray(rowsRaw) || rowsRaw.length === 0) return null;

  let colsRaw = Array.isArray(node.props.columns) ? node.props.columns : [];
  if (colsRaw.length === 0) {
    const first = rowsRaw[0];
    if (first && typeof first === "object" && !Array.isArray(first)) {
      colsRaw = Object.keys(first as Record<string, Value>);
    } else if (Array.isArray(first)) {
      colsRaw = first.map((_, idx) => `Col ${idx + 1}`);
    }
  }
  if (colsRaw.length === 0) return null;

  const headers = colsRaw.map((col) => {
    if (typeof col === "string") return col;
    if (col && typeof col === "object" && !Array.isArray(col)) {
      const rec = col as Record<string, Value>;
      return String(rec.label ?? rec.key ?? "");
    }
    return formatCellValue(col);
  });

  const rows = rowsRaw.map((row) => {
    if (Array.isArray(row)) {
      return headers.map((_, i) => formatCellValue(row[i] ?? null));
    }
    if (row && typeof row === "object") {
      const rec = row as Record<string, Value>;
      return colsRaw.map((col, i) => {
        const key =
          typeof col === "string"
            ? col
            : col && typeof col === "object" && !Array.isArray(col)
              ? String((col as Record<string, Value>).key ?? headers[i] ?? "")
              : headers[i] ?? "";
        const label = headers[i] ?? key;
        return formatCellValue(rec[key] ?? rec[label] ?? null);
      });
    }
    return [formatCellValue(row)];
  });

  return formatCsv(headers, rows);
}

function editableTableNodeToCsv(node: UiNode): string | null {
  const colsRaw = node.props.columns;
  const rawBinding = node.props.value;
  const valRaw =
    rawBinding && typeof rawBinding === "object" && !Array.isArray(rawBinding) && "kind" in rawBinding && rawBinding.kind === "binding"
      ? rawBinding.value
      : rawBinding;
  if (!Array.isArray(colsRaw) || !Array.isArray(valRaw) || colsRaw.length === 0) return null;

  const colDefs = colsRaw.map((col) => {
    if (typeof col === "string") return { key: col, label: col };
    if (col && typeof col === "object" && !Array.isArray(col)) {
      const rec = col as Record<string, Value>;
      const key = String(rec.key ?? "");
      return { key, label: String(rec.label ?? key) };
    }
    const key = formatCellValue(col);
    return { key, label: key };
  });

  const headers = colDefs.map((c) => c.label);
  const rows = valRaw.map((row) => {
    if (row && typeof row === "object" && !Array.isArray(row)) {
      const rec = row as Record<string, Value>;
      return colDefs.map((c) => formatCellValue(rec[c.key] ?? null));
    }
    return colDefs.map(() => "");
  });

  return formatCsv(headers, rows);
}

function chartNodeToCsv(node: UiNode): string | null {
  const labelsRaw = node.props.labels;
  const seriesRaw = node.props.series;
  if (!Array.isArray(labelsRaw) || labelsRaw.length === 0 || !seriesRaw || typeof seriesRaw !== "object" || Array.isArray(seriesRaw)) {
    return null;
  }

  const seriesEntries = Object.entries(seriesRaw as Record<string, Value>);
  if (seriesEntries.length === 0) return null;

  const seriesValues: number[][] = [];
  const seriesNames: string[] = [];
  for (const [name, entry] of seriesEntries) {
    let arr: Value[] | null = null;
    if (Array.isArray(entry)) {
      arr = entry;
    } else if (entry && typeof entry === "object" && "values" in entry && Array.isArray((entry as Record<string, Value>).values)) {
      arr = (entry as { values: Value[] }).values;
    }
    if (!arr) continue;
    seriesNames.push(name);
    seriesValues.push(arr.map((v) => (typeof v === "number" ? v : Number(v))));
  }
  if (seriesNames.length === 0) return null;

  const headers = ["Label", ...seriesNames];
  const rows = labelsRaw.map((label, idx) => [
    formatCellValue(label),
    ...seriesValues.map((vals) => {
      const v = vals[idx];
      return v !== undefined && Number.isFinite(v) ? String(v) : "";
    }),
  ]);
  return formatCsv(headers, rows);
}

function walkNodes(nodes: readonly UiNode[], visitor: (node: UiNode) => void): void {
  for (const node of nodes) {
    visitor(node);
    for (const propVal of Object.values(node.props)) {
      if (Array.isArray(propVal)) {
        for (const item of propVal) {
          if (item && typeof item === "object" && !Array.isArray(item) && "kind" in item && item.kind === "node") {
            walkNodes([item as UiNode], visitor);
          }
        }
      } else if (propVal && typeof propVal === "object" && "kind" in propVal && propVal.kind === "node") {
        walkNodes([propVal as UiNode], visitor);
      }
    }
  }
}

/** Extracts CSV from the first Table, DataFrame, EditableTable, or Chart found in `roots`, or null if none. */
export function extractCsvFromNodes(roots: readonly UiNode[]): string | null {
  let result: string | null = null;
  walkNodes(roots, (node) => {
    if (result !== null) return;
    if (node.type === "Table" || node.type === "DataFrame") {
      result = tableNodeToCsv(node);
    } else if (node.type === "EditableTable") {
      result = editableTableNodeToCsv(node);
    } else if (node.type === "Chart") {
      result = chartNodeToCsv(node);
    }
  });
  return result;
}

/** Renders evaluated Gen-UI nodes into clean Markdown reflecting current interactive state. */
export function exportNodesToMarkdown(roots: readonly UiNode[]): string {
  return toMarkdown(roots).trim();
}
