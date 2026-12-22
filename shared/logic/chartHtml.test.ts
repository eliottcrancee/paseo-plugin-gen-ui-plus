import { describe, expect, it } from "vitest";
import {
  buildChartHtml,
  buildStandaloneChartSvg,
  CHART_PALETTE,
  CHART_TYPES,
  chartColor,
  normalizeLineDash,
  wheelTone,
  type ChartSeriesSpec,
  type ChartSpecInfo,
  type ChartType,
} from "./chartHtml";

function line(name: string, values: (number | null)[], extra: Partial<ChartSeriesSpec> = {}): ChartSeriesSpec {
  return { name, tone: "info", dashed: false, values, ...extra };
}

function spec(over: Partial<ChartSpecInfo> = {}): ChartSpecInfo {
  return {
    type: "bar",
    labels: ["Mon", "Tue", "Wed"],
    series: [line("Web", [3, 5, 2])],
    unit: "",
    title: null,
    xLabel: null,
    yLabel: null,
    stacked: false,
    donut: false,
    smooth: false,
    height: 260,
    showValues: false,
    orientation: "vertical",
    ...over,
  };
}

const CASES: Record<ChartType, ChartSpecInfo> = {
  bar: spec(),
  line: spec({ type: "line", series: [line("A", [3, 5, 2]), line("B", [1, 2, 4])] }),
  area: spec({ type: "area", smooth: true, series: [line("A", [3, 5, 2])] }),
  pie: spec({ type: "pie", series: [line("A", [3, 5, 2])], showValues: true }),
  scatter: spec({ type: "scatter", labels: ["1", "2", "3"], series: [line("A", [10, 12, 14])] }),
  radar: spec({ type: "radar", labels: ["Speed", "Weight", "Price", "Ports"], series: [line("Air", [3, 5, 2, 4])] }),
  funnel: spec({ type: "funnel", labels: ["Visit", "Trial", "Paid"], series: [line("A", [100, 40, 12])] }),
  heatmap: spec({
    type: "heatmap",
    labels: ["am", "pm"],
    series: [line("Mon", [1, null]), line("Tue", [0, 3])],
  }),
  histogram: spec({
    type: "histogram",
    labels: [],
    series: [line("Scores", [1, 2, 2, 3, 4, 4, 5, 6, 8, 9])],
  }),
  boxplot: spec({
    type: "boxplot",
    labels: [],
    series: [line("A", [10, 12, 14, 15, 18, 20, 35]), line("B", [5, 7, 8, 9, 11, 13])],
  }),
  waterfall: spec({
    type: "waterfall",
    labels: ["Start", "Gain", "Loss", "Total"],
    series: [line("Bridge", [100, 40, -25, 115])],
  }),
  bubble: spec({
    type: "bubble",
    labels: ["1", "2", "3"],
    series: [line("M", [10, 20, 30], { sizes: [5, 15, 30] })],
  }),
  hexbin: spec({
    type: "hexbin",
    labels: ["1", "2", "3", "4", "5", "6"],
    series: [line("Pred", [1.1, 2.2, 2.9, 4.1, 4.8, 6.2])],
    identityLine: true,
    trendline: true,
  }),
};

describe("chart html", () => {
  it("draws every chart type as one complete svg", () => {
    for (const type of CHART_TYPES) {
      const html = buildChartHtml(CASES[type]);
      expect(html, type).toContain("<svg");
      expect(html, type).toContain("</svg>");
      // A half-computed coordinate lands in the markup as one of these and the chart disappears.
      expect(html, type).not.toMatch(/NaN|undefined|Infinity/);
    }
  });

  it("escapes labels instead of writing markup", () => {
    const html = buildChartHtml(spec({ labels: ['a<b', 'x"y', "c&d"] }));
    expect(html).toContain("a&lt;b");
    expect(html).toContain("x&quot;y");
    expect(html).toContain("c&amp;d");
    expect(html).not.toContain("<b");
  });

  it("draws a bar for each sign of the value", () => {
    const html = buildChartHtml(spec({ labels: ["Q1", "Q2"], series: [line("Net", [-4, 6])] }));
    const rects = html.match(/<rect /g) ?? [];
    expect(rects).toHaveLength(2);
    // The negative bar hangs below the zero line, not collapsed to a 2px stub at it.
    const heights = [...html.matchAll(/<rect [^>]*height="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(heights.every((height) => height > 2)).toBe(true);
  });

  it("stacks segments instead of drawing them side by side", () => {
    const html = buildChartHtml(
      spec({ labels: ["Mon"], stacked: true, series: [line("Web", [3]), line("Mobile", [5])] }),
    );
    const rects = [...html.matchAll(/<rect x="([\d.-]+)"[^>]*y="([\d.-]+)"[^>]*height="([\d.]+)"/g)];
    expect(rects).toHaveLength(2);
    // Same column, one piece on top of the other.
    expect(rects[0]![1]).toBe(rects[1]![1]);
    const tops = rects.map((m) => Number(m[2]));
    const occupied = rects.reduce((sum, m) => sum + Number(m[3]), 0);
    expect(Math.min(...tops)).toBeLessThan(Math.max(...tops));
    expect(occupied).toBeGreaterThan(0);
  });

  it("dashes a series only when asked", () => {
    const dashed = buildChartHtml(spec({ type: "line", series: [line("A", [1, 2, 3], { dashed: true })] }));
    expect(dashed).toContain('stroke-dasharray="5 4"');
    const solid = buildChartHtml(spec({ type: "line", series: [line("A", [1, 2, 3])] }));
    expect(solid).not.toContain("stroke-dasharray");
  });

  it("smoothes a line into curves", () => {
    const smooth = buildChartHtml(spec({ type: "line", smooth: true, series: [line("A", [1, 4, 2, 5])] }));
    expect(smooth).toMatch(/<path d="M[\d.,]+C/);
    const straight = buildChartHtml(spec({ type: "line", series: [line("A", [1, 4, 2, 5])] }));
    expect(straight).not.toMatch(/<path d="M[\d.,]+C/);
  });

  it("writes the title and both axis labels, with the unit as the y label by default", () => {
    const html = buildChartHtml(spec({ title: "Weekly PRs", xLabel: "Weekday", yLabel: "Pull requests" }));
    expect(html).toContain('<div class="g-title">Weekly PRs</div>');
    expect(html).toContain("Weekday");
    expect(html).toContain("Pull requests");
  });

  it("prints the total in the middle of a donut", () => {
    const html = buildChartHtml(
      spec({ type: "pie", donut: true, showValues: true, unit: "tok", series: [line("A", [60, 40])] }),
    );
    expect(html).toContain("100 tok");
    expect(html).toContain("total");
  });

  it("lays a horizontal bar chart out as rows with the labels on the left", () => {
    const html = buildChartHtml(
      spec({ orientation: "horizontal", labels: ["Visits", "Paid"], series: [line("A", [100, 20])], showValues: true }),
    );
    expect(html).toContain(">Visits<");
    expect(html).toContain("100");
    // The row labels anchor to the same right edge, left of every bar.
    const labelXs = [...html.matchAll(/<text x="([\d.]+)" y="[\d.]+" text-anchor="end" font-size="11.5"/g)].map((m) =>
      Number(m[1]),
    );
    const barXs = [...html.matchAll(/<rect x="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(labelXs).toHaveLength(2);
    expect(new Set(labelXs).size).toBe(1);
    expect(Math.max(...labelXs)).toBeLessThan(Math.min(...barXs));
  });

  it("keeps percentages adding up to 100 across the pie legend", () => {
    const html = buildChartHtml(spec({ type: "pie", labels: ["a", "b", "c"], series: [line("A", [1, 1, 1])] }));
    const shares = [...html.matchAll(/· (\d+)%/g)].map((m) => Number(m[1]));
    expect(shares.reduce((sum, share) => sum + share, 0)).toBe(100);
  });

  it("says so when there is nothing to draw", () => {
    expect(buildChartHtml(spec({ labels: [] }))).toContain("No data");
  });

  it("paints each series with the tone it carries", () => {
    const html = buildChartHtml(
      spec({ type: "line", series: [line("A", [1, 2, 3]), line("B", [3, 2, 1], { tone: "warn" })] }),
    );
    expect(html).toContain('stroke="#3b82f6"');
    expect(html).toContain('stroke="var(--warning)"');
    // The legend agrees with the strokes.
    expect(html).toContain("background:var(--warning)");
  });

  it("assigns distinct categorical palette colors when series omit tone", () => {
    const html = buildChartHtml(
      spec({
        type: "line",
        series: [
          { name: "Series 1", dashed: false, values: [1, 2, 3] },
          { name: "Series 2", dashed: false, values: [2, 3, 4] },
          { name: "Series 3", dashed: false, values: [3, 2, 1] },
        ],
      }),
    );
    expect(html).toContain(`stroke="${CHART_PALETTE[0]}"`);
    expect(html).toContain(`stroke="${CHART_PALETTE[1]}"`);
    expect(html).toContain(`stroke="${CHART_PALETTE[2]}"`);
    expect(new Set(CHART_PALETTE).size).toBe(CHART_PALETTE.length);
    expect(chartColor(CHART_PALETTE.length)).toBe(chartColor(0));
  });

  it("wraps the colour wheel so every series stays in the theme", () => {
    expect(wheelTone(5)).toBe(wheelTone(0));
    expect(wheelTone(-1)).toBe(wheelTone(4));
  });

  it("scales stacked horizontal bars by their sum so bars stay inside the viewBox", () => {
    const html = buildChartHtml(
      spec({
        orientation: "horizontal",
        stacked: true,
        labels: ["Authentication", "Database Queries"],
        series: [line("Read", [60, 40]), line("Write", [60, 80])],
      }),
    );
    const rects = [...html.matchAll(/<rect x="([\d.]+)"[^>]*width="([\d.]+)"/g)];
    expect(rects).toHaveLength(4);
    for (const m of rects) {
      const rightEdge = Number(m[1]) + Number(m[2]);
      expect(rightEdge).toBeLessThanOrEqual(720);
    }
    // Long labels get a wider left margin so they aren't clipped at x=0.
    const labelXs = [...html.matchAll(/<text x="([\d.]+)" y="[\d.]+" text-anchor="end" font-size="11.5"/g)].map((m) =>
      Number(m[1]),
    );
    expect(labelXs[0]!).toBeGreaterThan(100);
  });

  it("reserves extra bottom space when x-axis labels rotate", () => {
    const rotated = buildChartHtml(
      spec({ labels: ["VeryLongCategoryA", "VeryLongCategoryB", "VeryLongCategoryC"], series: [line("A", [1, 2, 3])] }),
    );
    const short = buildChartHtml(spec({ labels: ["A", "B", "C"], series: [line("A", [1, 2, 3])] }));
    const rotatedBaseY = Number(/translate\([\d.]+,([\d.]+)\) rotate\(-30\)/.exec(rotated)?.[1] ?? 0);
    const shortBaseY = Number(/y="([\d.]+)" text-anchor="middle" font-size="10.5"/.exec(short)?.[1] ?? 0);
    expect(rotatedBaseY).toBeGreaterThan(0);
    expect(rotatedBaseY).toBeLessThan(shortBaseY);
  });

  it("emits hover tooltip markup and data-tip attributes by default, and omits script when tooltip is false", () => {
    const withTip = buildChartHtml(spec({ type: "line", unit: "ms", series: [line("P50", [10, 20, 30])] }));
    expect(withTip).toContain('id="g-tip"');
    expect(withTip).toContain('data-tip-title="Mon"');
    expect(withTip).toContain('data-tip-series="P50"');
    expect(withTip).toContain('data-tip-value="10 ms"');

    const noTip = buildChartHtml(spec({ type: "line", tooltip: false, series: [line("P50", [10, 20, 30])] }));
    expect(noTip).not.toContain('id="g-tip"');
    expect(noTip).not.toContain("<script>");
  });

  it("supports custom lineDash, strokeWidth, fillOpacity, pointRadius, showGrid, and showLegend", () => {
    expect(normalizeLineDash("dotted")).toBe("2 3");
    expect(normalizeLineDash("dashdot")).toBe("8 4 2 4");
    expect(normalizeLineDash([10, 4, 2, 4])).toBe("10 4 2 4");
    expect(normalizeLineDash("solid", true)).toBeNull();

    const html = buildChartHtml(
      spec({
        type: "area",
        showGrid: false,
        showLegend: true,
        series: [
          line("Forecast", [10, 20, 30], {
            lineDash: "8 4 2 4",
            strokeWidth: 3.5,
            fillOpacity: 0.3,
            pointRadius: 5,
          }),
        ],
      }),
    );
    expect(html).toContain('stroke-dasharray="8 4 2 4"');
    expect(html).toContain('stroke-width="3.5"');
    expect(html).toContain('fill-opacity="0.3"');
    expect(html).toContain('r="5"');
    expect(html).toContain("line-swatch");
    // No horizontal gridlines when showGrid is false.
    expect(html).not.toContain('stroke="var(--border)"');
  });

  it("supports combo bar+line with dual Y-axis, annotations, and confidence bands", () => {
    const html = buildChartHtml(
      spec({
        type: "bar",
        labels: ["Q1", "Q2", "Q3", "Q4"],
        series: [
          line("Revenue", [100, 140, 160, 190], { type: "bar" }),
          line("Margin", [18, 21, 20, 24], {
            type: "line",
            yAxis: "right",
            lower: [16, 19, 18, 22],
            upper: [20, 23, 22, 26],
          }),
        ],
        y2Label: "Margin (%)",
        y2Unit: "%",
        annotations: [
          { y: 22, yAxis: "right", label: "Target 22%", tone: "good" },
          { yMin: 120, yMax: 160, label: "Band", tone: "info" },
          { x: "Q3", label: "Release", tone: "warn" },
        ],
      }),
    );
    expect(html).toContain("<rect ");
    expect(html).toContain("<path ");
    expect(html).toContain("Margin (%)");
    expect(html).toContain("Target 22%");
    expect(html).toContain("Band");
    expect(html).toContain("Release");
    expect(html).toContain('data-toggle-series="0"');
    expect(html).toContain('id="g-crosshair"');
    expect(html).toContain('id="g-crosshair-data"');
    expect(html).not.toMatch(/NaN|undefined|Infinity/);
  });

  it("renders ML scatter & hexbin with Viridis colorbar, y=x identity line, OLS trendline, and R2/nRMSE/nMAE/RMSE/MAE metrics", () => {
    const html = buildChartHtml(
      spec({
        type: "hexbin",
        labels: ["1", "2", "3", "4", "5", "6", "7", "8"],
        series: [line("Pred", [1.2, 2.1, 2.8, 4.1, 4.9, 5.7, 6.8, 7.5])],
        identityLine: true,
        trendline: true,
      }),
    );
    expect(html).toContain("<polygon ");
    expect(html).toContain('id="g-viridis"');
    expect(html).toContain("y = x");
    expect(html).toContain("regression");
    expect(html).toContain("R2   ");
    expect(html).toContain("nRMSE");
    expect(html).toContain("nMAE ");
    expect(html).toContain("RMSE ");
    expect(html).toContain("MAE  ");
    expect(html).not.toMatch(/NaN|undefined|Infinity/);
  });

  it("supports logarithmic Y scale, manual bounds, smart X-tick thinning, and diverging heatmaps", () => {
    const denseLabels = Array.from({ length: 40 }, (_, i) => `Day ${i + 1}`);
    const denseVals = Array.from({ length: 40 }, (_, i) => 10 * (i + 1));
    const logHtml = buildChartHtml(
      spec({
        type: "line",
        labels: denseLabels,
        series: [line("Traffic", denseVals)],
        yScale: "log",
        yMin: 10,
        yMax: 1000,
      }),
    );
    expect(logHtml).not.toMatch(/NaN|undefined|Infinity/);
    // Dense 40 labels are thinned so not all 40 render as X-axis tick texts.
    const renderedTicks = logHtml.match(/<text[^>]*>Day \d+<\/text>/g) ?? [];
    expect(renderedTicks.length).toBeLessThan(20);

    const divHtml = buildChartHtml(
      spec({
        type: "heatmap",
        labels: ["A", "B"],
        series: [line("A", [1, -0.8]), line("B", [-0.8, 1])],
        diverging: true,
      }),
    );
    expect(divHtml).toContain("#f43f5e");
    expect(divHtml).toContain("#3b82f6");

    const standalone = buildStandaloneChartSvg(spec({ title: "Export Me" }));
    expect(standalone).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(standalone).not.toContain("var(--");
  });

  it("adapts the SVG viewBox to narrow side-by-side columns across all chart types", () => {
    for (const type of CHART_TYPES) {
      const html = buildChartHtml({ ...CASES[type], width: 260 });
      expect(html, type).toContain('viewBox="0 0 260 ');
      expect(html, type).not.toMatch(/NaN|undefined|Infinity/);
    }
  });

  it("handles degenerate edge cases cleanly across hexbin, boxplot, histogram, waterfall, combo, and log scales", () => {
    // Identical points in hexbin (count=12 -> log ticks 10^0 and 10^1; ssTot=0 -> no NaN)
    const samePts = buildChartHtml(
      spec({
        type: "hexbin",
        labels: Array(12).fill("5"),
        series: [line("Pred", Array(12).fill(5))],
        identityLine: true,
        trendline: true,
      }),
    );
    expect(samePts).toContain("10<tspan");
    expect(samePts).not.toMatch(/NaN|undefined|Infinity/);

    // Medium density hexbin (maxCount=6 -> integer ticks 1, 3, 6 instead of single 10^0)
    const medPts = buildChartHtml(
      spec({
        type: "hexbin",
        labels: ["1", "1", "1", "1", "1", "1", "10"],
        series: [line("Pred", [1, 1, 1, 1, 1, 1, 10])],
      }),
    );
    expect(medPts).toContain(">6<");
    expect(medPts).toContain("N points");
    expect(medPts).not.toMatch(/NaN|undefined|Infinity/);

    // Negative values in hexbin + identityLine
    const negHex = buildChartHtml(
      spec({
        type: "hexbin",
        labels: ["-50", "-20", "0", "25", "60"],
        series: [line("Pred", [-48, -18, 2, 22, 55])],
        identityLine: true,
        trendline: true,
      }),
    );
    expect(negHex).not.toMatch(/NaN|undefined|Infinity/);

    // Single/identical values in boxplot & histogram
    const degBox = buildChartHtml(spec({ type: "boxplot", labels: [], series: [line("Flat", [42, 42, 42])] }));
    const degHist = buildChartHtml(spec({ type: "histogram", labels: [], series: [line("Flat", [7, 7, 7])] }));
    const negWf = buildChartHtml(
      spec({ type: "waterfall", labels: ["Loss A", "Loss B", "Total"], series: [line("W", [-10, -20, -30])] }),
    );
    const rightOnly = buildChartHtml(
      spec({
        type: "line",
        labels: ["A", "B", "C"],
        series: [line("RightOnly", [10, 20, 30], { yAxis: "right" })],
        yScale: "log",
        annotations: [{ y: 0, label: "Zero", tone: "warn" }],
      }),
    );
    for (const html of [degBox, degHist, negWf, rightOnly]) {
      expect(html).toContain("<svg");
      expect(html).not.toMatch(/NaN|undefined|Infinity/);
    }
  });
});
