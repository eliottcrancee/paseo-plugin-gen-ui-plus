import { Icon, Modal, TextInput, copyText, useToast } from "@getpaseo/plugin/client/react-native";
import { InlineMarkdown } from "../markdown";
import {
  buildChartHtml,
  buildStandaloneChartSvg,
  CHART_TYPES,
  chartColor,
  normalizeLineDash,
  type ChartAnnotationSpec,
  type ChartSpecInfo,
} from "../../shared/logic/chartHtml";
import {
  computeColumnStats,
  dataFrameToCsv,
  dataFrameToJson,
  filterDataFrameRows,
  formatDataFrameCell,
  getRowCell,
  paginateDataFrameRows,
  resolveDataFrameColumns,
  sortDataFrameRows,
  type DataFrameColumn,
  type DataFrameColumnStats,
  type DataFrameColumnType,
  type DataFrameSort,
  type IndexedDataFrameRow,
} from "../../shared/logic/dataframe";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Modal as RNModal, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { calendarLayout, calendarStats, dayLabel, readDays } from "../../shared/logic/calendarMath";
import { formatShare, funnelStages, percentages, pieSlices } from "../../shared/logic/chartMath";
import {
  canRenderWebIframe,
  createSandboxedIframeController,
  measureElementWidth,
  themeVarsKey,
  type SandboxedIframeController,
} from "../web";
import { buildTree, defaultExpanded, timelineEntries, visibleRows } from "../../shared/logic/content-model";
import {
  addMonths,
  dayKey,
  initialMonth,
  localToday,
  monthKey,
  monthWeeks,
  parseEvents,
  parseMonth,
} from "../../shared/logic/explain-logic";
import {
  asRecord,
  finiteNumber,
  formatNumber,
  isNode,
  isObject,
  list,
  optionalText,
  text,
  tone,
  type Props,
  type Tone,
} from "../../shared/logic/values";
import type { Value } from "../../shared/core/types";
import { ErrorLine, RenderNode } from "../node-renderer";
import { InTableContext, propsKey, toneColor, usePersistedState, useUiRuntime } from "../runtime";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

function columnTypeBadge(type: DataFrameColumnType): string {
  switch (type) {
    case "number":
      return "#";
    case "boolean":
      return "✓";
    case "date":
      return "◷";
    case "json":
      return "{}";
    default:
      return "Aa";
  }
}

function compactStatNumber(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  if (Number.isInteger(n)) return n.toLocaleString("en-US");
  return n.toLocaleString("en-US", { maximumFractionDigits: abs >= 10 ? 1 : 2 });
}

function ColumnSummaryCell({
  stats,
  theme,
}: {
  stats: DataFrameColumnStats | undefined;
  theme: ReturnType<typeof useUiRuntime>["theme"];
}) {
  if (!stats) return null;

  if (stats.type === "number" && stats.bins && stats.min !== undefined && stats.max !== undefined) {
    return (
      <View style={{ gap: 3, marginTop: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 14 }}>
          {stats.bins.map((h, i) => (
            <View
              key={i}
              style={{
                flex: 1,
                height: Math.max(2, Math.round(h * 14)),
                borderRadius: 1.5,
                backgroundColor: theme.colors.accent,
                opacity: 0.35 + h * 0.65,
              }}
            />
          ))}
        </View>
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 10, fontFamily: "monospace" }}>
          {compactStatNumber(stats.min)}..{compactStatNumber(stats.max)} · μ{compactStatNumber(stats.mean)}
        </Text>
      </View>
    );
  }

  if (stats.type === "boolean") {
    const total = Math.max(1, (stats.trueCount ?? 0) + (stats.falseCount ?? 0));
    const truePct = Math.round(((stats.trueCount ?? 0) / total) * 100);
    return (
      <View style={{ gap: 3, marginTop: 4 }}>
        <View
          style={{
            height: 5,
            borderRadius: 3,
            backgroundColor: theme.colors.surface1,
            overflow: "hidden",
            flexDirection: "row",
          }}
        >
          <View style={{ width: `${truePct}%`, height: "100%", backgroundColor: theme.colors.statusSuccess }} />
        </View>
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
          {truePct}% true{stats.nullCount > 0 ? ` · ${stats.nullCount} null` : ""}
        </Text>
      </View>
    );
  }

  return (
    <View style={{ gap: 2, marginTop: 4 }}>
      <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
        {stats.uniqueCount.toLocaleString("en-US")} unique
        {stats.nullCount > 0 ? ` · ${stats.nullCount} null` : ""}
      </Text>
      {stats.topValue !== undefined ? (
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 9.5, opacity: 0.85 }}>
          top: {stats.topValue} ({stats.topCount})
        </Text>
      ) : null}
    </View>
  );
}

function DataFrameTableContent({
  columns,
  visibleCols,
  pagedItems,
  pageStart,
  colWidth,
  sort,
  onToggleSort,
  showSummary,
  statsByKey,
  showColFilters,
  columnFilters,
  onChangeColFilter,
  onSelectRow,
  maxHeight,
  compact,
  theme,
}: {
  columns: readonly DataFrameColumn[];
  visibleCols: readonly { col: DataFrameColumn; index: number }[];
  pagedItems: readonly IndexedDataFrameRow[];
  pageStart: number;
  colWidth: number;
  sort: DataFrameSort | null;
  onToggleSort: (key: string) => void;
  showSummary: boolean;
  statsByKey: ReadonlyMap<string, DataFrameColumnStats>;
  showColFilters: boolean;
  columnFilters: Readonly<Record<string, string>>;
  onChangeColFilter: (key: string, value: string) => void;
  onSelectRow: (entry: IndexedDataFrameRow) => void;
  maxHeight?: number;
  compact: boolean;
  theme: ReturnType<typeof useUiRuntime>["theme"];
}) {
  const indexColWidth = 52;
  const minTableWidth = indexColWidth + visibleCols.length * colWidth;

  const rowsList = (
    <View>
      {pagedItems.length === 0 ? (
        <View style={{ padding: 20, alignItems: "center" }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5 }}>
            No matching rows.
          </Text>
        </View>
      ) : (
        pagedItems.map((entry, idx) => {
          const rIdx = entry.originalIndex;
          const rowBg = idx % 2 === 1 ? theme.colors.surface1 : "transparent";
          return (
            <Pressable
              key={rIdx}
              onPress={() => onSelectRow(entry)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: rowBg,
                borderTopWidth: idx === 0 ? 0 : StyleSheet.hairlineWidth,
                borderTopColor: theme.colors.border,
              }}
            >
              <View
                style={{
                  width: indexColWidth,
                  paddingHorizontal: 8,
                  paddingVertical: 7,
                  borderRightWidth: StyleSheet.hairlineWidth,
                  borderRightColor: theme.colors.border,
                }}
              >
                <Text
                  style={{
                    color: theme.colors.foregroundMuted,
                    fontSize: 11,
                    fontFamily: "monospace",
                    textAlign: "right",
                  }}
                >
                  {(rIdx + 1).toLocaleString("en-US")}
                </Text>
              </View>
              {visibleCols.map(({ col, index: cIdx }) => {
                const cell = getRowCell(entry.row, col, cIdx);
                const isNull = cell === null || cell === undefined || cell === "";
                const isNumeric = typeof cell === "number" && Number.isFinite(cell);
                const isBool = typeof cell === "boolean";
                return (
                  <View
                    key={`${col.key}:${cIdx}`}
                    style={{
                      flex: 1,
                      minWidth: colWidth,
                      paddingHorizontal: 10,
                      paddingVertical: 7,
                      borderRightWidth: StyleSheet.hairlineWidth,
                      borderRightColor: theme.colors.border,
                    }}
                  >
                    {isNode(cell) ? (
                      <RenderNode node={cell} />
                    ) : isNull ? (
                      <Text
                        style={{
                          color: theme.colors.foregroundMuted,
                          fontSize: 11.5,
                          fontStyle: "italic",
                          opacity: 0.65,
                        }}
                      >
                        null
                      </Text>
                    ) : isBool ? (
                      <View
                        style={{
                          alignSelf: "flex-start",
                          paddingHorizontal: 6,
                          paddingVertical: 1,
                          borderRadius: 4,
                          backgroundColor: cell ? `${theme.colors.statusSuccess}22` : theme.colors.surface2,
                        }}
                      >
                        <Text
                          style={{
                            color: cell ? theme.colors.statusSuccess : theme.colors.foregroundMuted,
                            fontSize: 11,
                            fontFamily: "monospace",
                            fontWeight: "600",
                          }}
                        >
                          {String(cell)}
                        </Text>
                      </View>
                    ) : (
                      <Text
                        numberOfLines={2}
                        style={{
                          color: theme.colors.foreground,
                          fontSize: 12.5,
                          fontFamily: isNumeric ? "monospace" : undefined,
                          textAlign: isNumeric ? "right" : "left",
                        }}
                      >
                        {formatDataFrameCell(cell)}
                      </Text>
                    )}
                  </View>
                );
              })}
            </Pressable>
          );
        })
      )}
    </View>
  );

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={!compact} contentContainerStyle={{ flexGrow: 1 }}>
      <View
        style={{
          borderRadius: 8,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
          overflow: "hidden",
          minWidth: Math.max(minTableWidth, 100),
          width: "100%",
          backgroundColor: theme.colors.surface0,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            backgroundColor: theme.colors.surface2,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: theme.colors.border,
            alignItems: "flex-start",
          }}
        >
          <View
            style={{
              width: indexColWidth,
              paddingHorizontal: 8,
              paddingVertical: 8,
              borderRightWidth: StyleSheet.hairlineWidth,
              borderRightColor: theme.colors.border,
              alignItems: "flex-end",
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontFamily: "monospace" }}>
              #
            </Text>
          </View>
          {visibleCols.map(({ col, index: cIdx }) => {
            const activeSort = sort?.key === col.key ? sort.direction : null;
            const sortGlyph = activeSort === "asc" ? "↑" : activeSort === "desc" ? "↓" : "↕";
            return (
              <View
                key={`${col.key}:${cIdx}`}
                style={{
                  flex: 1,
                  minWidth: colWidth,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  borderRightWidth: StyleSheet.hairlineWidth,
                  borderRightColor: theme.colors.border,
                }}
              >
                <Pressable
                  onPress={() => onToggleSort(col.key)}
                  style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flex: 1 }}>
                    <View
                      style={{
                        paddingHorizontal: 4,
                        paddingVertical: 1,
                        borderRadius: 4,
                        backgroundColor: theme.colors.surface1,
                      }}
                    >
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 9.5, fontFamily: "monospace" }}>
                        {columnTypeBadge(col.type)}
                      </Text>
                    </View>
                    <Text
                      numberOfLines={1}
                      style={{
                        color: activeSort ? theme.colors.accent : theme.colors.foreground,
                        fontSize: 12,
                        fontWeight: "600",
                        flex: 1,
                      }}
                    >
                      {col.label}
                    </Text>
                  </View>
                  <Text
                    style={{
                      color: activeSort ? theme.colors.accent : theme.colors.foregroundMuted,
                      fontSize: 11,
                      fontWeight: activeSort ? "700" : "400",
                    }}
                  >
                    {sortGlyph}
                  </Text>
                </Pressable>

                {showSummary ? <ColumnSummaryCell stats={statsByKey.get(col.key)} theme={theme} /> : null}

                {showColFilters ? (
                  <TextInput
                    value={columnFilters[col.key] ?? ""}
                    onChangeText={(next) => onChangeColFilter(col.key, next)}
                    placeholder={col.type === "number" ? ">10, 1..50" : "filter…"}
                    placeholderTextColor={theme.colors.foregroundMuted}
                    style={{
                      marginTop: 5,
                      paddingHorizontal: 6,
                      paddingVertical: 3,
                      borderRadius: 5,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: theme.colors.border,
                      backgroundColor: theme.colors.surface0,
                      color: theme.colors.foreground,
                      fontSize: 11,
                    }}
                  />
                ) : null}
              </View>
            );
          })}
        </View>

        {maxHeight !== undefined ? (
          <ScrollView style={{ maxHeight }} nestedScrollEnabled>
            {rowsList}
          </ScrollView>
        ) : (
          rowsList
        )}
      </View>
    </ScrollView>
  );
}

function DataFrameView({
  rows,
  rawColumns,
  title,
  initialPageSize = 25,
  initialSearchable = true,
  initialSummary = true,
  height,
}: {
  rows: readonly Value[];
  rawColumns?: Value;
  title?: string | null;
  initialPageSize?: number;
  initialSearchable?: boolean;
  initialSummary?: boolean;
  height?: number;
}) {
  const { theme, compact } = useUiRuntime();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const toast = useToast();

  const columns = useMemo(() => resolveDataFrameColumns(rawColumns, rows), [rawColumns, rows]);
  const [search, setSearch] = useState("");
  const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});
  const [sort, setSort] = useState<DataFrameSort | null>(null);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(() => {
    const closest = PAGE_SIZE_OPTIONS.find((opt) => opt === initialPageSize);
    return closest ?? Math.max(5, Math.min(200, Math.round(initialPageSize)));
  });
  const [showSummary, setShowSummary] = useState(initialSummary);
  const [showColFilters, setShowColFilters] = useState(false);
  const [showColumnsMenu, setShowColumnsMenu] = useState(false);
  const [hiddenCols, setHiddenCols] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState(false);
  const [selectedRow, setSelectedRow] = useState<IndexedDataFrameRow | null>(null);

  useEffect(() => {
    if (!expanded || Platform.OS !== "web") return;
    const win = (globalThis as {
      addEventListener?: (t: string, h: (e: { key?: string }) => void) => void;
      removeEventListener?: (t: string, h: (e: { key?: string }) => void) => void;
    });
    const onKey = (e: { key?: string }) => {
      if (e.key === "Escape") {
        if (selectedRow) setSelectedRow(null);
        else setExpanded(false);
      }
    };
    win.addEventListener?.("keydown", onKey);
    return () => win.removeEventListener?.("keydown", onKey);
  }, [expanded, selectedRow]);

  const visibleCols = useMemo(
    () =>
      columns
        .map((col, index) => ({ col, index }))
        .filter(({ col }) => !hiddenCols[col.key]),
    [columns, hiddenCols],
  );

  const statsByKey = useMemo(() => {
    const map = new Map<string, DataFrameColumnStats>();
    if (!showSummary) return map;
    for (let i = 0; i < columns.length; i += 1) {
      const col = columns[i]!;
      map.set(col.key, computeColumnStats(rows, col, i));
    }
    return map;
  }, [columns, rows, showSummary]);

  const filtered = useMemo(
    () => filterDataFrameRows(rows, columns, search, columnFilters),
    [rows, columns, search, columnFilters],
  );

  const sorted = useMemo(
    () => sortDataFrameRows(filtered, columns, sort),
    [filtered, columns, sort],
  );

  const paged = useMemo(
    () => paginateDataFrameRows(sorted, page, pageSize),
    [sorted, page, pageSize],
  );

  const toggleSort = (key: string) => {
    setPage(0);
    setSort((prev) => {
      if (!prev || prev.key !== key) return { key, direction: "asc" };
      if (prev.direction === "asc") return { key, direction: "desc" };
      return null;
    });
  };

  const hasActiveFilter =
    search.trim() !== "" || Object.values(columnFilters).some((v) => v.trim() !== "");

  const handleCopyCsv = async () => {
    const cols = visibleCols.map((v) => v.col);
    await copyText(dataFrameToCsv(cols, sorted));
    toast.show(`Copied ${sorted.length.toLocaleString("en-US")} rows as CSV`, { variant: "success" });
  };

  const handleCopyJson = async () => {
    const cols = visibleCols.map((v) => v.col);
    await copyText(dataFrameToJson(cols, sorted));
    toast.show(`Copied ${sorted.length.toLocaleString("en-US")} rows as JSON`, { variant: "success" });
  };

  const renderExplorer = (inModal: boolean) => (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {title ? (
            <Text style={{ color: theme.colors.foreground, fontSize: 13.5, fontWeight: "600" }}>
              {title}
            </Text>
          ) : null}
          <View
            style={{
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: 6,
              backgroundColor: theme.colors.surface2,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme.colors.border,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, fontFamily: "monospace" }}>
              {hasActiveFilter
                ? `${sorted.length.toLocaleString("en-US")} / ${rows.length.toLocaleString("en-US")} rows × ${visibleCols.length} cols`
                : `${rows.length.toLocaleString("en-US")} rows × ${visibleCols.length} cols`}
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <Pressable
            onPress={() => setShowSummary((v) => !v)}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 6,
              backgroundColor: showSummary ? `${theme.colors.accent}22` : theme.colors.surface2,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: showSummary ? theme.colors.accent : theme.colors.border,
            }}
          >
            <Text style={{ color: showSummary ? theme.colors.accent : theme.colors.foregroundMuted, fontSize: 11.5, fontWeight: "500" }}>
              Stats
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setShowColFilters((v) => !v)}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 6,
              backgroundColor: showColFilters ? `${theme.colors.accent}22` : theme.colors.surface2,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: showColFilters ? theme.colors.accent : theme.colors.border,
            }}
          >
            <Text style={{ color: showColFilters ? theme.colors.accent : theme.colors.foregroundMuted, fontSize: 11.5, fontWeight: "500" }}>
              Filters
            </Text>
          </Pressable>
          {columns.length > 1 ? (
            <Pressable
              onPress={() => setShowColumnsMenu((v) => !v)}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: showColumnsMenu ? `${theme.colors.accent}22` : theme.colors.surface2,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: showColumnsMenu ? theme.colors.accent : theme.colors.border,
              }}
            >
              <Text style={{ color: showColumnsMenu ? theme.colors.accent : theme.colors.foregroundMuted, fontSize: 11.5, fontWeight: "500" }}>
                Cols ({visibleCols.length}/{columns.length})
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => void handleCopyCsv()}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 6,
              backgroundColor: theme.colors.surface2,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme.colors.border,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, fontWeight: "500" }}>
              CSV
            </Text>
          </Pressable>
          <Pressable
            onPress={() => void handleCopyJson()}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 6,
              backgroundColor: theme.colors.surface2,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme.colors.border,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, fontWeight: "500" }}>
              JSON
            </Text>
          </Pressable>
          {!inModal ? (
            <Pressable
              onPress={() => setExpanded(true)}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: theme.colors.surface2,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: theme.colors.border,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, fontWeight: "500" }}>
                Expand
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {initialSearchable ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <TextInput
            value={search}
            onChangeText={(next) => {
              setSearch(next);
              setPage(0);
            }}
            placeholder={`Search across ${columns.length} columns…`}
            placeholderTextColor={theme.colors.foregroundMuted}
            style={{
              flex: 1,
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 7,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface2,
              color: theme.colors.foreground,
              fontSize: 12.5,
            }}
          />
          {hasActiveFilter || sort !== null ? (
            <Pressable
              onPress={() => {
                setSearch("");
                setColumnFilters({});
                setSort(null);
                setPage(0);
              }}
              style={{
                paddingHorizontal: 9,
                paddingVertical: 6,
                borderRadius: 7,
                backgroundColor: theme.colors.surface2,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: theme.colors.border,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Reset</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {showColumnsMenu ? (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 6,
            padding: 8,
            borderRadius: 8,
            backgroundColor: theme.colors.surface2,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.colors.border,
          }}
        >
          {columns.map((col) => {
            const visible = !hiddenCols[col.key];
            return (
              <Pressable
                key={col.key}
                onPress={() => {
                  if (visible && visibleCols.length <= 1) return;
                  setHiddenCols((prev) => ({ ...prev, [col.key]: visible }));
                }}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 6,
                  backgroundColor: visible ? `${theme.colors.accent}22` : theme.colors.surface1,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: visible ? theme.colors.accent : theme.colors.border,
                }}
              >
                <Text
                  style={{
                    color: visible ? theme.colors.accent : theme.colors.foregroundMuted,
                    fontSize: 11.5,
                    fontWeight: visible ? "600" : "400",
                  }}
                >
                  {col.label}
                </Text>
              </Pressable>
            );
          })}
          {Object.values(hiddenCols).some(Boolean) ? (
            <Pressable
              onPress={() => setHiddenCols({})}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 6,
                backgroundColor: theme.colors.surface1,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: theme.colors.border,
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 11.5, fontWeight: "500" }}>
                Show all
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <DataFrameTableContent
        columns={columns}
        visibleCols={visibleCols}
        pagedItems={paged.items}
        pageStart={paged.start}
        colWidth={inModal ? 150 : 125}
        sort={sort}
        onToggleSort={toggleSort}
        showSummary={showSummary}
        statsByKey={statsByKey}
        showColFilters={showColFilters}
        columnFilters={columnFilters}
        onChangeColFilter={(key, val) => {
          setColumnFilters((prev) => ({ ...prev, [key]: val }));
          setPage(0);
        }}
        onSelectRow={setSelectedRow}
        maxHeight={inModal ? Math.max(240, Math.round(winHeight * 0.56)) : height}
        compact={compact}
        theme={theme}
      />

      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>
          {sorted.length === 0
            ? "0 rows"
            : `Showing ${(paged.start + 1).toLocaleString("en-US")}–${paged.end.toLocaleString("en-US")} of ${sorted.length.toLocaleString("en-US")}`}
          {" · Click a row to inspect"}
        </Text>

        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
            {PAGE_SIZE_OPTIONS.map((size) => {
              const active = pageSize === size;
              return (
                <Pressable
                  key={size}
                  onPress={() => {
                    setPageSize(size);
                    setPage(0);
                  }}
                  style={{
                    paddingHorizontal: 6,
                    paddingVertical: 3,
                    borderRadius: 5,
                    backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
                  }}
                >
                  <Text
                    style={{
                      color: active ? theme.colors.accentForeground : theme.colors.foregroundMuted,
                      fontSize: 11,
                      fontWeight: active ? "600" : "400",
                    }}
                  >
                    {size}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Pressable
              disabled={paged.pageIndex === 0}
              onPress={() => setPage(0)}
              style={{
                paddingHorizontal: 7,
                paddingVertical: 3,
                borderRadius: 5,
                backgroundColor: theme.colors.surface2,
                opacity: paged.pageIndex === 0 ? 0.4 : 1,
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>«</Text>
            </Pressable>
            <Pressable
              disabled={paged.pageIndex === 0}
              onPress={() => setPage((p) => Math.max(0, p - 1))}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 5,
                backgroundColor: theme.colors.surface2,
                opacity: paged.pageIndex === 0 ? 0.4 : 1,
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>‹</Text>
            </Pressable>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, fontFamily: "monospace", paddingHorizontal: 4 }}>
              {paged.pageIndex + 1}/{paged.totalPages}
            </Text>
            <Pressable
              disabled={paged.pageIndex >= paged.totalPages - 1}
              onPress={() => setPage((p) => Math.min(paged.totalPages - 1, p + 1))}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 5,
                backgroundColor: theme.colors.surface2,
                opacity: paged.pageIndex >= paged.totalPages - 1 ? 0.4 : 1,
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>›</Text>
            </Pressable>
            <Pressable
              disabled={paged.pageIndex >= paged.totalPages - 1}
              onPress={() => setPage(paged.totalPages - 1)}
              style={{
                paddingHorizontal: 7,
                paddingVertical: 3,
                borderRadius: 5,
                backgroundColor: theme.colors.surface2,
                opacity: paged.pageIndex >= paged.totalPages - 1 ? 0.4 : 1,
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>»</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );

  const rowInspectorContent = selectedRow ? (
    <ScrollView style={{ maxHeight: 460 }}>
      <View style={{ gap: 8 }}>
        {columns.map((col, idx) => {
          const val = getRowCell(selectedRow.row, col, idx);
          const formatted =
            val !== null && typeof val === "object" && !isNode(val)
              ? JSON.stringify(val, null, 2)
              : val === null || val === undefined
                ? "null"
                : formatDataFrameCell(val);
          return (
            <View
              key={`${col.key}:${idx}`}
              style={{
                padding: 8,
                borderRadius: 7,
                backgroundColor: theme.colors.surface2,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: theme.colors.border,
                gap: 4,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, fontWeight: "600" }}>
                  {col.label} ({col.type})
                </Text>
                <Pressable
                  onPress={() => {
                    void copyText(formatted);
                    toast.show(`Copied ${col.label}`, { variant: "success" });
                  }}
                >
                  <Text style={{ color: theme.colors.accent, fontSize: 11 }}>Copy</Text>
                </Pressable>
              </View>
              {isNode(val) ? (
                <RenderNode node={val} />
              ) : (
                <Text
                  selectable
                  style={{
                    color: val === null || val === undefined ? theme.colors.foregroundMuted : theme.colors.foreground,
                    fontSize: 12.5,
                    fontFamily: typeof val === "number" || typeof val === "object" ? "monospace" : undefined,
                  }}
                >
                  {formatted}
                </Text>
              )}
            </View>
          );
        })}
      </View>
    </ScrollView>
  ) : null;

  return (
    <InTableContext.Provider value={true}>
      {renderExplorer(false)}

      {expanded ? (
        <RNModal
          transparent
          animationType="fade"
          visible
          onRequestClose={() => {
            if (selectedRow) setSelectedRow(null);
            else setExpanded(false);
          }}
          statusBarTranslucent
        >
          <View
            style={{
              flex: 1,
              backgroundColor: "rgba(0, 0, 0, 0.72)",
              justifyContent: "center",
              alignItems: "center",
              padding: compact ? 10 : 24,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close expanded DataFrame"
              onPress={() => {
                if (selectedRow) setSelectedRow(null);
                else setExpanded(false);
              }}
              style={StyleSheet.absoluteFill}
            />
            <View
              style={{
                width: Math.min(1440, Math.max(320, winWidth - (compact ? 20 : 48))),
                maxHeight: Math.max(360, winHeight - (compact ? 24 : 48)),
                borderRadius: 12,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface0,
                overflow: "hidden",
              }}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingHorizontal: 16,
                  paddingVertical: 12,
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  borderBottomColor: theme.colors.border,
                  backgroundColor: theme.colors.surface1,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>
                  {title
                    ? `${title} (${rows.length.toLocaleString("en-US")} rows)`
                    : `DataFrame Explorer (${rows.length.toLocaleString("en-US")} rows)`}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  onPress={() => setExpanded(false)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 6,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: theme.colors.border,
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "600" }}>
                    ✕ Close
                  </Text>
                </Pressable>
              </View>
              <ScrollView style={{ padding: 16 }} contentContainerStyle={{ gap: 12 }}>
                {renderExplorer(true)}
                {selectedRow ? (
                  <View
                    style={{
                      marginTop: 4,
                      padding: 12,
                      borderRadius: 10,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: theme.colors.accent,
                      backgroundColor: theme.colors.surface1,
                      gap: 8,
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                      <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
                        Row #{(selectedRow.originalIndex + 1).toLocaleString("en-US")}
                      </Text>
                      <Pressable onPress={() => setSelectedRow(null)}>
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>Dismiss</Text>
                      </Pressable>
                    </View>
                    {rowInspectorContent}
                  </View>
                ) : null}
              </ScrollView>
            </View>
          </View>
        </RNModal>
      ) : null}

      {!expanded && selectedRow ? (
        <Modal
          title={`Row #${(selectedRow.originalIndex + 1).toLocaleString("en-US")}`}
          open={true}
          onOpenChange={(open) => {
            if (!open) setSelectedRow(null);
          }}
        >
          <Modal.Content>{rowInspectorContent}</Modal.Content>
        </Modal>
      ) : null}
    </InTableContext.Provider>
  );
}

export function DataFrame({ props }: { props: Props }) {
  const rows = list(props.rows);
  const pageSize = finiteNumber(props.pageSize) ?? 25;
  const searchable = typeof props.searchable === "boolean" ? props.searchable : true;
  const summary = typeof props.summary === "boolean" ? props.summary : true;
  const title = optionalText(props.title);
  const height = finiteNumber(props.height) ?? undefined;

  return (
    <DataFrameView
      rows={rows}
      rawColumns={props.columns}
      title={title}
      initialPageSize={pageSize}
      initialSearchable={searchable}
      initialSummary={summary}
      height={height}
    />
  );
}

export function Table({ props }: { props: Props }) {
  const { theme, compact } = useUiRuntime();
  const rows = list(props.rows);
  const hasInteractiveOption =
    props.interactive === true ||
    props.searchable !== undefined ||
    props.summary !== undefined ||
    props.pageSize !== undefined ||
    props.height !== undefined ||
    props.title !== undefined;
  const useDataFrame = props.interactive !== false && (hasInteractiveOption || rows.length > 12);

  if (useDataFrame) {
    return (
      <DataFrameView
        rows={rows}
        rawColumns={props.columns}
        title={optionalText(props.title)}
        initialPageSize={finiteNumber(props.pageSize) ?? 25}
        initialSearchable={typeof props.searchable === "boolean" ? props.searchable : true}
        initialSummary={typeof props.summary === "boolean" ? props.summary : rows.length > 12}
        height={finiteNumber(props.height) ?? undefined}
      />
    );
  }

  const columns = resolveDataFrameColumns(props.columns, rows);

  return (
    <InTableContext.Provider value={true}>
      <ScrollView horizontal showsHorizontalScrollIndicator={!compact} contentContainerStyle={{ flexGrow: 1 }}>
        <View
          style={{
            borderRadius: 8,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.colors.border,
            overflow: "hidden",
            minWidth: "100%",
          }}
        >
          <View
            style={{
              flexDirection: "row",
              backgroundColor: theme.colors.surface2,
              borderBottomWidth: StyleSheet.hairlineWidth,
              borderBottomColor: theme.colors.border,
            }}
          >
            {columns.map((col, idx) => (
              <View
                key={`${col.key}:${idx}`}
                style={{ flex: 1, minWidth: 110, paddingHorizontal: 10, paddingVertical: 8 }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                  {col.label}
                </Text>
              </View>
            ))}
          </View>
          {rows.map((row, rIdx) => {
            return (
              <View
                key={rIdx}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  borderTopWidth: rIdx === 0 ? 0 : StyleSheet.hairlineWidth,
                  borderTopColor: theme.colors.border,
                }}
              >
                {columns.map((col, cIdx) => {
                  const cell = getRowCell(row, col, cIdx);
                  return (
                    <View
                      key={cIdx}
                      style={{ flex: 1, minWidth: 110, paddingHorizontal: 10, paddingVertical: 8 }}
                    >
                      {isNode(cell) ? (
                        <RenderNode node={cell} />
                      ) : (
                        <Text selectable style={{ color: theme.colors.foreground, fontSize: 12.5 }}>
                          {text(cell)}
                        </Text>
                      )}
                    </View>
                  );
                })}
              </View>
            );
          })}
        </View>
      </ScrollView>
    </InTableContext.Provider>
  );
}

interface ParsedSeries {
  name: string;
  values: (number | null)[];
  tone?: Tone;
  color?: string;
  type?: "bar" | "line" | "area";
  yAxis?: "left" | "right";
  dashed?: boolean;
  lineDash?: string | null;
  strokeWidth?: number;
  fillOpacity?: number;
  pointRadius?: number;
  lower?: (number | null)[];
  upper?: (number | null)[];
  sizes?: (number | null)[];
}

function seriesFillColor(theme: Parameters<typeof toneColor>[0], seriesTone: Tone | undefined, index: number): string {
  return seriesTone !== undefined ? toneColor(theme, seriesTone) : chartColor(index);
}

/** A chart value read with its unit, the way the SVG charts print them. */
function formatVal(v: number, unit: string): string {
  const shown = formatNumber(v);
  return unit ? `${shown} ${unit}` : shown;
}

function parseChartSeries(raw: unknown): ParsedSeries[] {
  if (Array.isArray(raw)) {
    return [
      {
        name: "Value",
        values: raw.map((v) => finiteNumber(v)),
      },
    ];
  }
  if (isObject(raw)) {
    // A series with no explicit tone takes its distinct categorical palette color, matching the SVG charts.
    return Object.entries(raw).map(([name, entry]) => {
      if (Array.isArray(entry)) {
        return { name, values: entry.map((v) => finiteNumber(v)) };
      }
      if (isObject(entry) && Array.isArray(entry.values)) {
        const sw = finiteNumber(entry.strokeWidth);
        const fo = finiteNumber(entry.fillOpacity);
        const pr = finiteNumber(entry.pointRadius);
        const rawType = optionalText(entry.type);
        const seriesType = rawType === "bar" || rawType === "line" || rawType === "area" ? rawType : undefined;
        const rawAxis = optionalText(entry.yAxis);
        const yAxis = rawAxis === "right" ? "right" : rawAxis === "left" ? "left" : undefined;
        const color = optionalText(entry.color) ?? undefined;
        return {
          name,
          values: entry.values.map((v) => finiteNumber(v)),
          ...(entry.tone !== undefined ? { tone: tone(entry.tone as never) } : {}),
          ...(color !== undefined ? { color } : {}),
          ...(seriesType !== undefined ? { type: seriesType } : {}),
          ...(yAxis !== undefined ? { yAxis } : {}),
          dashed: typeof entry.dashed === "boolean" ? entry.dashed : undefined,
          ...(entry.lineDash !== undefined ? { lineDash: normalizeLineDash(entry.lineDash) } : {}),
          ...(sw !== null ? { strokeWidth: sw } : {}),
          ...(fo !== null ? { fillOpacity: fo } : {}),
          ...(pr !== null ? { pointRadius: pr } : {}),
          ...(Array.isArray(entry.lower) ? { lower: entry.lower.map((v) => finiteNumber(v)) } : {}),
          ...(Array.isArray(entry.upper) ? { upper: entry.upper.map((v) => finiteNumber(v)) } : {}),
          ...(Array.isArray(entry.sizes) ? { sizes: entry.sizes.map((v) => finiteNumber(v)) } : {}),
        };
      }
      return { name, values: [] };
    });
  }
  return [];
}

function parseChartAnnotations(raw: unknown): ChartAnnotationSpec[] {
  if (!Array.isArray(raw)) return [];
  const out: ChartAnnotationSpec[] = [];
  for (const item of raw) {
    if (!isObject(item)) continue;
    const yVal = finiteNumber(item.y);
    const yMin = finiteNumber(item.yMin);
    const yMax = finiteNumber(item.yMax);
    const xVal =
      typeof item.x === "number" && Number.isFinite(item.x)
        ? item.x
        : typeof item.x === "string" && item.x.trim() !== ""
          ? item.x
          : undefined;
    if (yVal === null && xVal === undefined && (yMin === null || yMax === null)) continue;
    const label = optionalText(item.label) ?? undefined;
    const rawAxis = optionalText(item.yAxis);
    out.push({
      ...(yVal !== null ? { y: yVal } : {}),
      ...(xVal !== undefined ? { x: xVal } : {}),
      ...(yMin !== null ? { yMin } : {}),
      ...(yMax !== null ? { yMax } : {}),
      ...(label !== undefined ? { label } : {}),
      ...(item.tone !== undefined ? { tone: tone(item.tone as never) } : {}),
      ...(typeof item.dashed === "boolean" ? { dashed: item.dashed } : {}),
      ...(rawAxis === "right" ? { yAxis: "right" as const } : {}),
    });
  }
  return out;
}

function chartSpecInfo(props: Props, series: ParsedSeries[]): ChartSpecInfo {
  const rawType = text(props.type);
  const type = CHART_TYPES.find((t) => t === rawType) ?? "bar";
  const unit = optionalText(props.unit) ?? "";
  const y2Unit = optionalText(props.y2Unit) ?? undefined;
  const height = Math.round(Math.min(560, Math.max(150, finiteNumber(props.height) ?? 260)));
  const allDashed = props.dashed === true;
  const globalLineDash = props.lineDash !== undefined ? normalizeLineDash(props.lineDash) : undefined;
  const globalStrokeWidth = finiteNumber(props.strokeWidth) ?? undefined;
  const globalFillOpacity = finiteNumber(props.fillOpacity) ?? undefined;
  const globalPointRadius = finiteNumber(props.pointRadius) ?? undefined;
  const showValuesRaw = props.showValues;
  const showValues =
    showValuesRaw === true
      ? true
      : showValuesRaw === false
        ? false
        : type === "pie" || type === "funnel" || type === "heatmap" || type === "waterfall";
  const yMin = finiteNumber(props.yMin) ?? undefined;
  const yMax = finiteNumber(props.yMax) ?? undefined;
  const yScale = optionalText(props.yScale) === "log" ? "log" : undefined;
  const y2Min = finiteNumber(props.y2Min) ?? undefined;
  const y2Max = finiteNumber(props.y2Max) ?? undefined;
  const y2Scale = optionalText(props.y2Scale) === "log" ? "log" : undefined;
  const xScale = optionalText(props.xScale) === "log" ? "log" : undefined;
  const bins = finiteNumber(props.bins) ?? undefined;
  const annotations = parseChartAnnotations(props.annotations);
  return {
    type,
    labels: list(props.labels).map((l) => text(l)),
    series: series.map((s) => {
      const dashed = s.dashed ?? allDashed;
      const lineDash = s.lineDash !== undefined ? s.lineDash : globalLineDash !== undefined ? globalLineDash : undefined;
      return {
        name: s.name,
        tone: s.tone,
        ...(s.color !== undefined ? { color: s.color } : {}),
        ...(s.type !== undefined ? { type: s.type } : {}),
        ...(s.yAxis !== undefined ? { yAxis: s.yAxis } : {}),
        dashed,
        ...(lineDash !== undefined ? { lineDash } : {}),
        ...(s.strokeWidth !== undefined || globalStrokeWidth !== undefined
          ? { strokeWidth: s.strokeWidth ?? globalStrokeWidth }
          : {}),
        ...(s.fillOpacity !== undefined || globalFillOpacity !== undefined
          ? { fillOpacity: s.fillOpacity ?? globalFillOpacity }
          : {}),
        ...(s.pointRadius !== undefined || globalPointRadius !== undefined
          ? { pointRadius: s.pointRadius ?? globalPointRadius }
          : {}),
        values: s.values,
        ...(s.lower !== undefined ? { lower: s.lower } : {}),
        ...(s.upper !== undefined ? { upper: s.upper } : {}),
        ...(s.sizes !== undefined ? { sizes: s.sizes } : {}),
      };
    }),
    unit,
    ...(y2Unit !== undefined ? { y2Unit } : {}),
    title: optionalText(props.title),
    xLabel: optionalText(props.xLabel),
    yLabel: optionalText(props.yLabel) ?? (unit || null),
    ...(optionalText(props.y2Label) !== null ? { y2Label: optionalText(props.y2Label) } : {}),
    stacked: props.stacked === true,
    donut: props.donut === true,
    smooth: props.smooth === true,
    height,
    showValues,
    orientation: text(props.orientation) === "horizontal" ? "horizontal" : "vertical",
    showGrid: props.showGrid !== false,
    ...(typeof props.showLegend === "boolean" ? { showLegend: props.showLegend } : {}),
    tooltip: props.tooltip !== false,
    ...(typeof props.crosshair === "boolean" ? { crosshair: props.crosshair } : {}),
    ...(yMin !== undefined ? { yMin } : {}),
    ...(yMax !== undefined ? { yMax } : {}),
    ...(yScale !== undefined ? { yScale } : {}),
    ...(y2Min !== undefined ? { y2Min } : {}),
    ...(y2Max !== undefined ? { y2Max } : {}),
    ...(y2Scale !== undefined ? { y2Scale } : {}),
    ...(xScale !== undefined ? { xScale } : {}),
    ...(bins !== undefined ? { bins } : {}),
    ...(props.trendline === true ? { trendline: true } : {}),
    ...(props.identityLine === true ? { identityLine: true } : {}),
    ...(props.diverging === true ? { diverging: true } : {}),
    ...(annotations.length > 0 ? { annotations } : {}),
  };
}

export function Chart({ props }: { props: Props }) {
  const series = useMemo(() => parseChartSeries(props.series), [props.series]);
  const spec = useMemo(() => (series.length === 0 ? null : chartSpecInfo(props, series)), [props, series]);
  if (spec === null) return <ErrorLine message="Chart series is empty" />;
  if (canRenderWebIframe()) return <ChartSandbox spec={spec} />;
  return <ChartNative spec={spec} />;
}

function chartThemeVars(theme: ReturnType<typeof useUiRuntime>["theme"]): Record<string, string> {
  return {
    "--foreground": theme.colors.foreground,
    "--muted-foreground": theme.colors.foregroundMuted,
    "--background": theme.colors.surface0,
    "--card": theme.colors.surface1,
    "--border": theme.colors.border,
    "--muted": theme.colors.surface2,
    "--primary": theme.colors.accent,
    "--primary-foreground": theme.colors.accentForeground,
    "--success": theme.colors.statusSuccess,
    "--warning": theme.colors.statusWarning,
    "--destructive": theme.colors.statusDanger,
  };
}

interface BrowserGlobals {
  document?: {
    createElement: (tag: string) => {
      href?: string;
      download?: string;
      width?: number;
      height?: number;
      click?: () => void;
      getContext?: (ctx: "2d") => {
        fillStyle: string;
        fillRect: (x: number, y: number, w: number, h: number) => void;
        scale: (x: number, y: number) => void;
        drawImage: (img: unknown, x: number, y: number, w: number, h: number) => void;
      } | null;
      toBlob?: (cb: (blob: unknown) => void, type: string) => void;
    };
    body: {
      appendChild: (node: unknown) => void;
      removeChild: (node: unknown) => void;
    };
  };
  URL?: {
    createObjectURL: (blob: unknown) => string;
    revokeObjectURL: (url: string) => void;
  };
  Blob?: new (parts: unknown[], opts?: { type?: string }) => unknown;
  Image?: new () => {
    onload: (() => void) | null;
    onerror: (() => void) | null;
    src: string;
  };
}

function downloadBlob(blob: unknown, filename: string): void {
  const g = globalThis as unknown as BrowserGlobals;
  if (!g.document || !g.URL) return;
  const url = g.URL.createObjectURL(blob);
  const a = g.document.createElement("a");
  a.href = url;
  a.download = filename;
  g.document.body.appendChild(a);
  a.click?.();
  g.document.body.removeChild(a);
  setTimeout(() => g.URL?.revokeObjectURL(url), 1000);
}

function exportChartSvgFile(spec: ChartSpecInfo, theme: ReturnType<typeof useUiRuntime>["theme"]): boolean {
  const g = globalThis as unknown as BrowserGlobals;
  const svgStr = buildStandaloneChartSvg(spec, chartThemeVars(theme));
  if (!svgStr || !g.Blob) return false;
  const slug = (spec.title ?? spec.type).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "chart";
  downloadBlob(new g.Blob([svgStr], { type: "image/svg+xml;charset=utf-8" }), `${slug}.svg`);
  return true;
}

function exportChartPngFile(
  spec: ChartSpecInfo,
  theme: ReturnType<typeof useUiRuntime>["theme"],
  onDone: (ok: boolean) => void,
): void {
  const g = globalThis as unknown as BrowserGlobals;
  const svgStr = buildStandaloneChartSvg(spec, chartThemeVars(theme));
  if (!svgStr || !g.document || !g.Image || !g.Blob || !g.URL) {
    onDone(false);
    return;
  }
  const slug = (spec.title ?? spec.type).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "chart";
  const vbMatch = svgStr.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
  const w = vbMatch ? Math.round(Number(vbMatch[1])) : 720;
  const h = vbMatch ? Math.round(Number(vbMatch[2])) : spec.height;
  const scale = 2;
  const img = new g.Image();
  const svgBlob = new g.Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
  const url = g.URL.createObjectURL(svgBlob);
  img.onload = () => {
    try {
      const canvas = g.document!.createElement("canvas");
      canvas.width = w * scale;
      canvas.height = h * scale;
      const ctx = canvas.getContext?.("2d");
      if (ctx && canvas.toBlob) {
        ctx.fillStyle = theme.colors.surface0;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, w, h);
        canvas.toBlob((png: unknown) => {
          if (png) {
            downloadBlob(png, `${slug}.png`);
            onDone(true);
          } else {
            onDone(false);
          }
        }, "image/png");
      } else {
        onDone(false);
      }
    } finally {
      g.URL?.revokeObjectURL(url);
    }
  };
  img.onerror = () => {
    g.URL?.revokeObjectURL(url);
    onDone(false);
  };
  img.src = url;
}

function ChartIframe({ spec }: { spec: ChartSpecInfo }) {
  const { theme } = useUiRuntime();
  const [hostEl, setHostEl] = useState<unknown>(null);
  const controllerRef = useRef<SandboxedIframeController | null>(null);
  const [height, setHeight] = useState(spec.height);
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Sync baseline height if spec.height or chart type changes (e.g., switching Gallery items or Expand).
  useEffect(() => {
    setHeight(spec.height);
  }, [spec.height, spec.type]);

  const effectiveWidth = spec.width ?? measuredWidth ?? undefined;
  const sizedSpec = useMemo<ChartSpecInfo>(
    () => (effectiveWidth === undefined ? spec : { ...spec, width: effectiveWidth }),
    [spec, effectiveWidth],
  );
  const html = useMemo(() => buildChartHtml(sizedSpec), [sizedSpec]);
  const themeKey = themeVarsKey(theme);
  const latestRef = useRef({ html, theme });
  latestRef.current = { html, theme };

  // Callback ref guarantees we attach even inside Modals, Tabs, Details, or virtualized lists,
  // and read the true container width synchronously before the very first srcdoc write.
  const handleRef = React.useCallback((node: unknown) => {
    setHostEl(node);
    if (node) {
      const w = measureElementWidth(node);
      if (w !== null) {
        const snapped = Math.max(220, Math.min(1200, Math.round(w / 40) * 40));
        setMeasuredWidth((prev) => (prev === snapped ? prev : snapped));
      }
    }
  }, []);

  useEffect(() => {
    if (!hostEl) return;
    const ctrl = createSandboxedIframeController(hostEl, {
      height: spec.height,
      minHeight: Math.min(150, spec.height),
      onHeight: setHeight,
      onError: setError,
    });
    controllerRef.current = ctrl;
    // Immediately write the latest compiled chart HTML on attach so it never waits for another render.
    ctrl.update(latestRef.current.html, latestRef.current.theme, spec.height);
    return () => {
      ctrl.destroy();
      controllerRef.current = null;
    };
  }, [hostEl]);

  useEffect(() => {
    setError(null);
    controllerRef.current?.update(html, theme);
  }, [html, themeKey, effectiveWidth]);

  return (
    <View
      style={{ width: "100%", gap: 4 }}
      onLayout={(e) => {
        if (spec.width !== undefined) return;
        const rawW = e.nativeEvent.layout.width;
        if (rawW > 0) {
          // Quantize to 40px steps so minor scrollbar/layout jitters don't trigger iframe reloads.
          const snapped = Math.max(220, Math.min(1200, Math.round(rawW / 40) * 40));
          setMeasuredWidth((prev) => (prev === snapped ? prev : snapped));
        }
      }}
    >
      <View ref={handleRef as never} style={{ width: "100%", height, minHeight: spec.height }} />
      {error !== null ? <ErrorLine message={error} /> : null}
    </View>
  );
}

/** Web/desktop: SVG chart with toolbar (Export SVG / PNG & Fullscreen Expand modal). */
function ChartSandbox({ spec }: { spec: ChartSpecInfo }) {
  const { theme } = useUiRuntime();
  const toast = useToast();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const [expanded, setExpanded] = useState(false);
  const webCursor = Platform.OS === "web" ? ({ cursor: "pointer" } as Record<string, unknown>) : null;

  const toolbarBtnStyle = (state: { pressed: boolean; hovered?: boolean }) => [
    {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
      backgroundColor: state.hovered ? theme.colors.surface1 : theme.colors.surface2,
      borderWidth: 1,
      borderColor: state.hovered ? theme.colors.accent : theme.colors.border,
      opacity: state.pressed ? 0.8 : 1,
    },
    webCursor as never,
  ];

  const handleSvg = () => {
    if (exportChartSvgFile(spec, theme)) {
      toast.show("SVG downloaded");
    }
  };

  const handlePng = () => {
    exportChartPngFile(spec, theme, (ok) => {
      if (ok) toast.show("PNG downloaded");
    });
  };

  const expandedSpec = useMemo<ChartSpecInfo>(
    () => ({
      ...spec,
      height: Math.min(540, Math.max(340, Math.round(winHeight * 0.62))),
      width: Math.min(960, Math.max(480, Math.round(winWidth * 0.84))),
    }),
    [spec, winWidth, winHeight],
  );

  return (
    <View style={{ width: "100%", gap: 4 }}>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 6 }}>
        <Pressable accessibilityRole="button" onPress={handleSvg} style={(s) => toolbarBtnStyle(s as never)}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>SVG</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={handlePng} style={(s) => toolbarBtnStyle(s as never)}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>PNG</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => setExpanded(true)}
          style={(s) => toolbarBtnStyle(s as never)}
        >
          <Icon name="Maximize2" size={12} color={theme.colors.foreground} />
          <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>Expand</Text>
        </Pressable>
      </View>

      <ChartIframe spec={spec} />

      {expanded ? (
        <RNModal visible transparent animationType="fade" onRequestClose={() => setExpanded(false)}>
          <View
            style={{
              flex: 1,
              backgroundColor: "rgba(0,0,0,0.65)",
              justifyContent: "center",
              alignItems: "center",
              padding: 20,
            }}
          >
            <View
              style={{
                width: Math.min(winWidth - 40, 1080),
                maxHeight: winHeight - 48,
                borderRadius: 12,
                backgroundColor: theme.colors.surface0,
                borderWidth: 1,
                borderColor: theme.colors.border,
                padding: 16,
                gap: 12,
              }}
            >
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600", flex: 1 }}>
                  {spec.title ?? `Chart (${spec.type})`}
                </Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Pressable accessibilityRole="button" onPress={handleSvg} style={(s) => toolbarBtnStyle(s as never)}>
                    <Text style={{ color: theme.colors.foreground, fontSize: 11.5, fontWeight: "600" }}>SVG</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" onPress={handlePng} style={(s) => toolbarBtnStyle(s as never)}>
                    <Text style={{ color: theme.colors.foreground, fontSize: 11.5, fontWeight: "600" }}>PNG</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setExpanded(false)}
                    style={(s) => toolbarBtnStyle(s as never)}
                  >
                    <Icon name="X" size={14} color={theme.colors.foreground} />
                    <Text style={{ color: theme.colors.foreground, fontSize: 11.5, fontWeight: "600" }}>Close</Text>
                  </Pressable>
                </View>
              </View>
              <ScrollView>
                <ChartIframe spec={expandedSpec} />
              </ScrollView>
            </View>
          </View>
        </RNModal>
      ) : null}
    </View>
  );
}

/** Native fallback: plain views. Bar columns and pie rows read well; the rest fall back to value rows. */
function ChartNative({ spec }: { spec: ChartSpecInfo }) {
  const { theme } = useUiRuntime();
  const fmtVal = (v: number) => formatVal(v, spec.unit);
  return (
    <View style={{ gap: 10 }}>
      {spec.title !== null ? (
        <Text style={{ color: theme.colors.foreground, fontSize: 13.5, fontWeight: "600" }}>{spec.title}</Text>
      ) : null}
      {spec.series.length > 1 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          {spec.series.map((s, idx) => (
            <View key={s.name} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: seriesFillColor(theme, s.tone, idx),
                }}
              />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{s.name}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {spec.type === "bar" && spec.orientation === "vertical" ? (
        <ChartNativeColumns spec={spec} />
      ) : spec.type === "heatmap" ? (
        <ChartNativeHeatmap spec={spec} />
      ) : spec.type === "pie" ? (
        <ChartNativePie spec={spec} />
      ) : spec.type === "funnel" ? (
        <ChartNativeFunnel spec={spec} />
      ) : (
        <ChartNativeRows spec={spec} fmtVal={fmtVal} />
      )}
      {spec.xLabel !== null || spec.yLabel !== null ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }} numberOfLines={1}>
          {[
            spec.yLabel !== null ? `↕ ${spec.yLabel}` : "",
            spec.xLabel !== null ? `↔ ${spec.xLabel}` : "",
          ]
            .filter(Boolean)
            .join("  ·  ")}
        </Text>
      ) : null}
    </View>
  );
}

function ChartNativeColumns({ spec }: { spec: ChartSpecInfo }) {
  const { theme } = useUiRuntime();
  const boxH = 170;
  // Grouped columns and stacked columns are two shapes of one slot, never both.
  const stacked = spec.stacked && spec.series.length > 1;
  const totalAt = (i: number) => spec.series.reduce((sum, s) => sum + Math.max(0, s.values[i] ?? 0), 0);
  const extent = Math.max(
    1,
    ...(stacked
      ? spec.labels.map((_, i) => totalAt(i))
      : spec.series.flatMap((s) => s.values.map((v) => Math.max(0, v ?? 0)))),
  );
  const showValues = spec.showValues && spec.labels.length <= 12;
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 2 }}>
      {spec.labels.map((label, i) => (
        <View key={`${label}:${i}`} style={{ flex: 1, gap: 4, alignItems: "center" }}>
          {showValues ? (
            <Text
              numberOfLines={1}
              style={{ color: theme.colors.foregroundMuted, fontSize: 9, textAlign: "center" }}
            >
              {stacked
                ? formatVal(totalAt(i), spec.unit)
                : spec.series.map((s) => formatVal(s.values[i] ?? 0, spec.unit)).join(" / ")}
            </Text>
          ) : null}
          <View
            style={{
              height: boxH,
              width: "100%",
              flexDirection: "row",
              alignItems: "flex-end",
              justifyContent: "center",
              gap: 2,
            }}
          >
            {stacked ? (
              <View
                style={{
                  width: "62%",
                  height: Math.max(2, (totalAt(i) / extent) * boxH),
                  flexDirection: "column-reverse",
                  justifyContent: "flex-start",
                  borderTopLeftRadius: 3,
                  borderTopRightRadius: 3,
                  overflow: "hidden",
                }}
              >
                {spec.series.map((s, si) => {
                  const v = s.values[i] ?? 0;
                  if (v <= 0) return null;
                  return (
                    <View
                      key={si}
                      style={{ height: (v / extent) * boxH, backgroundColor: seriesFillColor(theme, s.tone, si) }}
                    />
                  );
                })}
              </View>
            ) : (
              spec.series.map((s, si) => {
                const v = s.values[i] ?? 0;
                if (v <= 0) return null;
                return (
                  <View
                    key={si}
                    style={{
                      width: spec.series.length > 1 ? `${Math.round(74 / spec.series.length)}%` : "52%",
                      height: Math.max(2, (v / extent) * boxH),
                      backgroundColor: seriesFillColor(theme, s.tone, si),
                      borderTopLeftRadius: 3,
                      borderTopRightRadius: 3,
                    }}
                  />
                );
              })
            )}
          </View>
          <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 9.5, textAlign: "center" }}>
            {label}
          </Text>
        </View>
      ))}
    </View>
  );
}

function ChartNativePie({ spec }: { spec: ChartSpecInfo }) {
  const { theme } = useUiRuntime();
  const first = spec.series[0];
  if (!first) return <ErrorLine message="Chart series is empty" />;
  const slices = pieSlices(spec.labels, first.values, 8);
  const shares = percentages(slices.map((s) => s.value));
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", height: 14, borderRadius: 7, overflow: "hidden" }}>
        {slices.map((slice, i) => {
          const share = shares[i] ?? 0;
          return share > 0 ? (
            <View
              key={`${slice.label}:${i}`}
              style={{ width: `${share}%`, backgroundColor: chartColor(i) }}
            />
          ) : null;
        })}
      </View>
      {slices.map((slice, i) => (
        <View key={`${slice.label}:${i}:row`} style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: chartColor(i) }} />
            <Text style={{ color: theme.colors.foreground, fontSize: 12.5 }}>{slice.label}</Text>
          </View>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
            {spec.showValues ? `${formatVal(slice.value, spec.unit)} (${shares[i] ?? 0}%)` : `${shares[i] ?? 0}%`}
          </Text>
        </View>
      ))}
    </View>
  );
}

function ChartNativeFunnel({ spec }: { spec: ChartSpecInfo }) {
  const { theme } = useUiRuntime();
  const first = spec.series[0];
  if (!first) return <ErrorLine message="Chart series is empty" />;
  const stages = funnelStages(spec.labels, first.values);
  const barColor = (i: number) => seriesFillColor(theme, first.tone, i);
  return (
    <View style={{ gap: 8 }}>
      {stages.map((stage, i) => (
        <View key={`${stage.label}:${i}`} style={{ gap: 4 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 12.5 }}>{stage.label}</Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
              {[
                i > 0 && stage.ofFirst !== null ? formatShare(stage.ofFirst) : "",
                spec.showValues ? formatVal(stage.value, spec.unit) : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
          <View style={{ height: 12, borderRadius: 6, backgroundColor: theme.colors.surface2, overflow: "hidden" }}>
            <View
              style={{
                width: `${Math.max(2, Math.min(100, stage.width * 100))}%`,
                height: "100%",
                backgroundColor: barColor(i),
                opacity: first.tone !== undefined ? 1 - (i / Math.max(1, stages.length - 1)) * 0.5 : 0.9,
                borderRadius: 6,
              }}
            />
          </View>
        </View>
      ))}
    </View>
  );
}

function ChartNativeHeatmap({ spec }: { spec: ChartSpecInfo }) {
  const { theme } = useUiRuntime();
  const labels = spec.labels;
  const allNums = spec.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const maxVal = Math.max(1, ...allNums);
  return (
    <ScrollView horizontal>
      <View style={{ gap: 4 }}>
        <View style={{ flexDirection: "row", gap: 4, paddingLeft: 80 }}>
          {labels.map((l, idx) => (
            <View key={idx} style={{ width: 54, alignItems: "center" }}>
              <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                {l}
              </Text>
            </View>
          ))}
        </View>
        {spec.series.map((row, rIdx) => (
          <View key={`${row.name}:${rIdx}`} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Text numberOfLines={1} style={{ width: 76, color: theme.colors.foregroundMuted, fontSize: 11.5 }}>
              {row.name}
            </Text>
            {labels.map((_, cIdx) => {
              const v = row.values[cIdx] ?? 0;
              const intensity = Math.max(0.12, Math.min(1, v / maxVal));
              return (
                <View
                  key={cIdx}
                  style={{
                    width: 54,
                    height: 28,
                    borderRadius: 4,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: v > 0 ? theme.colors.accent : theme.colors.border,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: v > 0 ? intensity : 0.4,
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>{formatNumber(v)}</Text>
                </View>
              );
            })}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function ChartNativeRows({ spec, fmtVal }: { spec: ChartSpecInfo; fmtVal: (v: number) => string }) {
  const { theme } = useUiRuntime();
  const allValues = spec.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const maxAbs = Math.max(1, ...allValues.map((v) => Math.abs(v)));
  return (
    <View style={{ gap: 8 }}>
      {spec.labels.map((label, lIdx) => (
        <View key={`${label}:${lIdx}`} style={{ gap: 4 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 12.5 }}>{label}</Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
              {spec.series
                .map((s) => {
                  const v = s.values[lIdx];
                  return v === null || v === undefined ? "—" : fmtVal(v);
                })
                .join(" / ")}
            </Text>
          </View>
          <View style={{ gap: 3 }}>
            {spec.series.map((s, sIdx) => {
              const v = s.values[lIdx] ?? 0;
              const pct = Math.min(100, Math.max(2, Math.round((Math.abs(v) / maxAbs) * 100)));
              return (
                <View
                  key={sIdx}
                  style={{
                    height: spec.series.length > 1 ? 7 : 9,
                    borderRadius: 4,
                    backgroundColor: theme.colors.surface2,
                    overflow: "hidden",
                  }}
                >
                  <View
                    style={{
                      width: `${pct}%`,
                      height: "100%",
                      backgroundColor: seriesFillColor(theme, s.tone, sIdx),
                      borderRadius: 4,
                    }}
                  />
                </View>
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
}

export function Sparkline({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const values = list(props.values)
    .map((v) => finiteNumber(v))
    .filter((v): v is number => v !== null);
  const t = tone(props.tone);
  const color = toneColor(theme, t === "neutral" ? "info" : t);
  if (values.length === 0) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);

  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 24 }}>
        {values.map((v, idx) => {
          const h = Math.max(3, Math.round(((v - min) / span) * 22));
          return (
            <View
              key={idx}
              style={{
                width: 4,
                height: h,
                borderRadius: 2,
                backgroundColor: color,
              }}
            />
          );
        })}
      </View>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>
        {formatNumber(values[values.length - 1]!)}
      </Text>
    </View>
  );
}

export function Progress({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const value = finiteNumber(props.value) ?? 0;
  const max = finiteNumber(props.max) ?? 100;
  const label = optionalText(props.label);
  const t = tone(props.tone);
  const pct = max > 0 ? Math.min(100, Math.max(0, Math.round((value / max) * 100))) : 0;
  const color = toneColor(theme, t === "neutral" ? "info" : t);

  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        {label ? <Text style={{ color: theme.colors.foreground, fontSize: 12.5 }}>{label}</Text> : <View />}
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{pct}%</Text>
      </View>
      <View
        style={{
          height: 8,
          borderRadius: 4,
          backgroundColor: theme.colors.surface2,
          overflow: "hidden",
        }}
      >
        <View style={{ width: `${pct}%`, height: "100%", backgroundColor: color, borderRadius: 4 }} />
      </View>
    </View>
  );
}

export function Gauge({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const value = finiteNumber(props.value) ?? 0;
  const min = finiteNumber(props.min) ?? 0;
  const max = finiteNumber(props.max) ?? 100;
  const label = optionalText(props.label);
  const t = tone(props.tone);
  const span = Math.max(1, max - min);
  const pct = Math.min(100, Math.max(0, Math.round(((value - min) / span) * 100)));
  const color = toneColor(theme, t === "neutral" ? "info" : t);

  return (
    <View
      style={{
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        padding: 12,
        gap: 6,
      }}
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{label ?? "Gauge"}</Text>
        <Text style={{ color, fontSize: 18, fontWeight: "700" }}>
          {formatNumber(value)} <Text style={{ fontSize: 11, fontWeight: "400" }}>/ {formatNumber(max)}</Text>
        </Text>
      </View>
      <View style={{ height: 10, borderRadius: 5, backgroundColor: theme.colors.surface1, overflow: "hidden" }}>
        <View style={{ width: `${pct}%`, height: "100%", backgroundColor: color, borderRadius: 5 }} />
      </View>
    </View>
  );
}

export function SegmentedBar({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const unit = optionalText(props.unit) ?? "";
  const parts = list(props.parts).flatMap((p) => {
    const rec = asRecord(p);
    if (!rec) return [];
    const val = finiteNumber(rec.value);
    if (val === null || val <= 0) return [];
    return [{ label: text(rec.label), value: val, tone: tone(rec.tone) }];
  });
  const shares = percentages(parts.map((p) => p.value));

  return (
    <View style={{ gap: 8 }}>
      <View
        style={{
          flexDirection: "row",
          height: 12,
          borderRadius: 6,
          overflow: "hidden",
          backgroundColor: theme.colors.surface2,
          gap: 2,
        }}
      >
        {parts.map((part, idx) => {
          const color = part.tone === "neutral" ? chartColor(idx) : toneColor(theme, part.tone);
          return (
            <View
              key={idx}
              style={{
                flex: Math.max(1, shares[idx] ?? 1),
                backgroundColor: color,
              }}
            />
          );
        })}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {parts.map((part, idx) => {
          const color = part.tone === "neutral" ? chartColor(idx) : toneColor(theme, part.tone);
          return (
            <View key={idx} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
              <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>
                {part.label}:{" "}
                <Text style={{ color: theme.colors.foregroundMuted }}>
                  {formatNumber(part.value)}
                  {unit ? ` ${unit}` : ""} ({shares[idx] ?? 0}%)
                </Text>
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

export function Steps({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const items = list(props.items);

  return (
    <View style={{ gap: 8 }}>
      {items.map((item, idx) => {
        const obj = asRecord(item) ?? { title: text(item) };
        const title = text(obj.title ?? obj.label);
        const detail = optionalText(obj.detail);
        const status = text(obj.status);
        const color =
          status === "done"
            ? theme.colors.statusSuccess
            : status === "blocked"
              ? theme.colors.statusDanger
              : status === "current"
                ? theme.colors.accent
                : theme.colors.foregroundMuted;
        return (
          <View key={idx} style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
            <View
              style={{
                width: 22,
                height: 22,
                borderRadius: 11,
                borderWidth: 1.5,
                borderColor: color,
                backgroundColor: theme.colors.surface2,
                alignItems: "center",
                justifyContent: "center",
                marginTop: 1,
              }}
            >
              <Text style={{ color, fontSize: 11, fontWeight: "700" }}>{idx + 1}</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text selectable style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
                {title}
              </Text>
              {detail ? (
                <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                  <InlineMarkdown text={detail} theme={theme} />
                </Text>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

export function Timeline({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const entries = timelineEntries(list(props.items));

  return (
    <View style={{ gap: 10 }}>
      {entries.map((entry, idx) => (
        <View key={idx} style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: toneColor(theme, entry.tone),
              marginTop: 6,
            }}
          />
          <View style={{ flex: 1, gap: 2 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text selectable style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600", flex: 1 }}>
                {entry.title}
              </Text>
              {entry.time ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>{entry.time}</Text>
              ) : null}
            </View>
            {entry.detail ? (
              <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                <InlineMarkdown text={entry.detail} theme={theme} />
              </Text>
            ) : null}
          </View>
        </View>
      ))}
    </View>
  );
}

export function Calendar({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const { events } = parseEvents(props.events);
  const requested = parseMonth(props.month);
  const today = useMemo(() => localToday(new Date()), []);
  const startMonth = useMemo(() => initialMonth(events, requested, today), [events, requested, today]);
  const [month, setMonth] = useState(startMonth);

  const weeks = useMemo(() => monthWeeks(month, 1), [month]);
  const byDay = useMemo(() => {
    const map = new Map<string, typeof events>();
    for (const ev of events) {
      map.set(ev.key, [...(map.get(ev.key) ?? []), ev]);
    }
    return map;
  }, [events]);

  return (
    <View
      style={{
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        padding: 12,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 13.5, fontWeight: "600" }}>
          {monthKey(month)}
        </Text>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <Pressable
            onPress={() => setMonth((m) => addMonths(m, -1))}
            style={{ padding: 4, borderRadius: 4, backgroundColor: theme.colors.surface1 }}
          >
            <Icon name="ChevronLeft" size={14} color={theme.colors.foreground} />
          </Pressable>
          <Pressable
            onPress={() => setMonth((m) => addMonths(m, 1))}
            style={{ padding: 4, borderRadius: 4, backgroundColor: theme.colors.surface1 }}
          >
            <Icon name="ChevronRight" size={14} color={theme.colors.foreground} />
          </Pressable>
        </View>
      </View>
      {weeks.map((week, wIdx) => (
        <View key={wIdx} style={{ flexDirection: "row", gap: 4 }}>
          {week.map((day, dIdx) => {
            const key = day === null ? "" : dayKey({ ...month, day });
            const dayEvents = key ? byDay.get(key) ?? [] : [];
            return (
              <View
                key={dIdx}
                style={{
                  flex: 1,
                  minHeight: 44,
                  borderRadius: 6,
                  padding: 4,
                  backgroundColor: day === null ? "transparent" : theme.colors.surface1,
                  borderWidth: dayEvents.length > 0 ? 1 : StyleSheet.hairlineWidth,
                  borderColor: dayEvents.length > 0 ? theme.colors.accent : theme.colors.border,
                  gap: 2,
                }}
              >
                {day !== null ? (
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10.5 }}>{day}</Text>
                ) : null}
                {dayEvents.slice(0, 2).map((ev, eIdx) => (
                  <Text
                    key={eIdx}
                    numberOfLines={1}
                    style={{ color: toneColor(theme, ev.tone), fontSize: 10, fontWeight: "500" }}
                  >
                    {ev.title}
                  </Text>
                ))}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

export function CalendarHeatmap({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const { values } = useMemo(() => readDays(props.days), [props.days]);
  const label = optionalText(props.label);
  const stats = useMemo(() => calendarStats(values), [values]);
  const days = [...values.keys()].sort((a, b) => a - b);
  if (days.length === 0) return <ErrorLine message="CalendarHeatmap has no valid dates" />;
  const first = days[0]!;
  const last = Math.max(first + 28, days[days.length - 1]!);
  const layout = calendarLayout(first, last);
  const peakVal = stats.peak?.value ?? 1;

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "500" }}>
          {label ?? "Activity"}
        </Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>
          {formatNumber(stats.total)} total · {stats.active} active days
          {stats.peak ? ` · peak ${formatNumber(stats.peak.value)} (${dayLabel(stats.peak.day)})` : ""}
        </Text>
      </View>
      <ScrollView horizontal>
        <View style={{ flexDirection: "row", gap: 3 }}>
          {Array.from({ length: Math.min(53, layout.weeks) }, (_, w) => (
            <View key={w} style={{ gap: 3 }}>
              {Array.from({ length: 7 }, (__, d) => {
                const day = layout.start + w * 7 + d;
                const val = values.get(day) ?? 0;
                const active = val > 0;
                return (
                  <View
                    key={d}
                    style={{
                      width: 11,
                      height: 11,
                      borderRadius: 2,
                      backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
                      opacity: active ? Math.max(0.25, Math.min(1, val / peakVal)) : 0.4,
                    }}
                  />
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

export function Tree({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const roots = useMemo(() => buildTree(list(props.items)), [props.items]);
  const initialOpen = useMemo(() => [...defaultExpanded(roots)], [roots]);
  const [openIds, setOpenIds] = usePersistedState<string[]>(
    `tree:${propsKey(props.items)}`,
    initialOpen,
    (v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null),
  );
  const openSet = useMemo(() => new Set(openIds), [openIds]);
  const rows = useMemo(() => visibleRows(roots, (id) => openSet.has(id)), [roots, openSet]);

  return (
    <View
      style={{
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        paddingVertical: 6,
      }}
    >
      {rows.map(({ item, depth }) => {
        const isOpen = openSet.has(item.id);
        return (
          <Pressable
            key={item.id}
            onPress={() => {
              if (!item.folder) return;
              setOpenIds((prev) =>
                prev.includes(item.id) ? prev.filter((x) => x !== item.id) : [...prev, item.id],
              );
            }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingLeft: 10 + depth * 16,
              paddingRight: 10,
              paddingVertical: 5,
              gap: 8,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
              <Icon
                name={item.folder ? (isOpen ? "FolderOpen" : "Folder") : "FileText"}
                size={13}
                color={item.folder ? theme.colors.accent : theme.colors.foregroundMuted}
              />
              <Text selectable style={{ color: theme.colors.foreground, fontFamily: "monospace", fontSize: 12 }}>
                {item.label}
              </Text>
            </View>
            {item.note !== null ? (
              isNode(item.note) ? (
                <RenderNode node={item.note} />
              ) : (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>
                  {text(item.note)}
                </Text>
              )
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const PROSE_LANGUAGES = new Set(["markdown", "md", "text", "txt"]);

export function Code({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const toast = useToast();
  const code = text(props.code);
  const language = optionalText(props.language);
  const wrap = language !== null && PROSE_LANGUAGES.has(language.toLowerCase());
  const codeText = (
    <Text
      selectable
      style={{
        color: theme.colors.foreground,
        fontFamily: "monospace",
        fontSize: 12,
        lineHeight: 18,
      }}
    >
      {code}
    </Text>
  );

  return (
    <View
      style={{
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: theme.colors.border,
        }}
      >
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontFamily: "monospace" }}>
          {language ?? "code"}
        </Text>
        <Pressable
          onPress={() => {
            void copyText(code).then(
              () => toast.show("Copied", { variant: "success" }),
              () => toast.error("Could not copy"),
            );
          }}
        >
          <Icon name="Copy" size={13} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
      {wrap ? (
        <View style={{ padding: 10 }}>{codeText}</View>
      ) : (
        <ScrollView horizontal>
          <View style={{ padding: 10 }}>{codeText}</View>
        </ScrollView>
      )}
    </View>
  );
}

export function Snippet({ props }: { props: Props }) {
  const { theme, openFile } = useUiRuntime();
  const filePath = text(props.path);
  const from = finiteNumber(props.from) ?? 1;
  const code = text(props.code);
  const lines = code.split("\n");

  return (
    <View
      style={{
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        overflow: "hidden",
      }}
    >
      <Pressable
        onPress={() => {
          if (openFile) void openFile(filePath, Math.round(from));
        }}
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: theme.colors.border,
        }}
      >
        <Text style={{ color: theme.colors.accent, fontSize: 11.5, fontFamily: "monospace" }}>
          {filePath}:{Math.round(from)}
        </Text>
      </Pressable>
      <ScrollView horizontal>
        <View style={{ padding: 10, gap: 1 }}>
          {lines.map((line, idx) => (
            <View key={idx} style={{ flexDirection: "row", gap: 10 }}>
              <Text
                style={{
                  width: 34,
                  textAlign: "right",
                  color: theme.colors.foregroundMuted,
                  fontFamily: "monospace",
                  fontSize: 11.5,
                }}
              >
                {Math.round(from) + idx}
              </Text>
              <Text
                selectable
                style={{
                  color: theme.colors.foreground,
                  fontFamily: "monospace",
                  fontSize: 12,
                }}
              >
                {line}
              </Text>
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

export function Diff({ props }: { props: Props }) {
  const { theme } = useUiRuntime();
  const patch = text(props.patch);
  const lines = patch.split("\n");

  return (
    <View
      style={{
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        overflow: "hidden",
      }}
    >
      <ScrollView horizontal>
        <View style={{ paddingVertical: 8, minWidth: "100%" }}>
          {lines.map((line, idx) => {
            const added = line.startsWith("+") && !line.startsWith("+++");
            const removed = line.startsWith("-") && !line.startsWith("---");
            const hunk = line.startsWith("@@");
            const color = added
              ? theme.colors.statusSuccess
              : removed
                ? theme.colors.statusDanger
                : hunk
                  ? theme.colors.accent
                  : theme.colors.foreground;
            return (
              <View
                key={idx}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 1,
                }}
              >
                <Text
                  selectable
                  style={{
                    color,
                    fontFamily: "monospace",
                    fontSize: 12,
                    lineHeight: 17,
                  }}
                >
                  {line}
                </Text>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}
