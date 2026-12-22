// The sandboxed HTML/SVG generator behind web-rendered charts. `Chart` mounts
// this through the same theme-injecting iframe as `app` blocks (client/web.ts),
// so every color is a CSS variable and light and dark themes both work. Nothing
// here touches a DOM: the output is a string and the arithmetic is pure, so the
// whole module is testable in node (chartHtml.test.ts).

import {
  boxplotStats,
  buildAxisScale,
  divergingLevel,
  formatShare,
  funnelStages,
  heatLevel,
  hexbinPoints,
  histogramBins,
  linearRegression,
  numericValue,
  percentages,
  pieSlices,
  predictionMetrics,
  radarPoint,
  scaleRatio,
  scatterPoints,
  selectTickIndices,
  stackSeries,
  viridisColor,
  waterfallSteps,
  type FunnelStage,
  type Scale,
  type Segment,
  type Slice,
} from "./chartMath";
import { formatNumber, type Tone } from "./values";

export type ChartType =
  | "bar"
  | "line"
  | "area"
  | "pie"
  | "scatter"
  | "radar"
  | "funnel"
  | "heatmap"
  | "histogram"
  | "boxplot"
  | "waterfall"
  | "bubble"
  | "hexbin";

export interface ChartAnnotationSpec {
  readonly y?: number;
  readonly x?: string | number;
  readonly yMin?: number;
  readonly yMax?: number;
  readonly label?: string;
  readonly tone?: Tone;
  readonly dashed?: boolean;
  readonly yAxis?: "left" | "right";
}

export interface ChartSeriesSpec {
  readonly name: string;
  readonly tone?: Tone;
  readonly color?: string;
  readonly type?: "bar" | "line" | "area";
  readonly yAxis?: "left" | "right";
  readonly dashed: boolean;
  readonly lineDash?: string | null;
  readonly strokeWidth?: number;
  readonly fillOpacity?: number;
  readonly pointRadius?: number;
  readonly values: readonly (number | null)[];
  readonly lower?: readonly (number | null)[];
  readonly upper?: readonly (number | null)[];
  readonly sizes?: readonly (number | null)[];
}

export interface ChartSpecInfo {
  readonly type: ChartType;
  readonly labels: readonly string[];
  readonly series: readonly ChartSeriesSpec[];
  readonly unit: string;
  readonly y2Unit?: string;
  readonly title: string | null;
  readonly xLabel: string | null;
  readonly yLabel: string | null;
  readonly y2Label?: string | null;
  readonly stacked: boolean;
  readonly donut: boolean;
  readonly smooth: boolean;
  readonly height: number;
  readonly width?: number;
  readonly showValues: boolean;
  readonly orientation: "vertical" | "horizontal";
  readonly showGrid?: boolean;
  readonly showLegend?: boolean;
  readonly tooltip?: boolean;
  readonly crosshair?: boolean;
  readonly yMin?: number;
  readonly yMax?: number;
  readonly yScale?: "linear" | "log";
  readonly y2Min?: number;
  readonly y2Max?: number;
  readonly y2Scale?: "linear" | "log";
  readonly xScale?: "linear" | "log";
  readonly bins?: number;
  readonly trendline?: boolean;
  readonly identityLine?: boolean;
  readonly diverging?: boolean;
  readonly annotations?: readonly ChartAnnotationSpec[];
}

const DASH_PRESETS: Readonly<Record<string, string | null>> = {
  solid: null,
  none: null,
  dashed: "6 4",
  dotted: "2 3",
  dashdot: "8 4 2 4",
};

/** Normalizes a `lineDash` option (preset, `"8 4"`, `[8, 4]`) or `dashed` flag to a safe SVG `stroke-dasharray` value. */
export function normalizeLineDash(raw: unknown, dashed?: boolean): string | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim().toLowerCase();
    if (trimmed === "") return null;
    if (Object.hasOwn(DASH_PRESETS, trimmed)) return DASH_PRESETS[trimmed] ?? null;
    const nums = trimmed
      .split(/[\s,]+/)
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0);
    return nums.length > 0 ? nums.map((n) => String(Math.round(n * 100) / 100)).join(" ") : null;
  }
  if (Array.isArray(raw)) {
    const nums = raw.map(Number).filter((n) => Number.isFinite(n) && n > 0);
    return nums.length > 0 ? nums.map((n) => String(Math.round(n * 100) / 100)).join(" ") : null;
  }
  return dashed ? "5 4" : null;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function seriesDash(s: ChartSeriesSpec): string | null {
  if (s.lineDash !== undefined) return s.lineDash;
  return s.dashed ? "5 4" : null;
}

function seriesStrokeWidth(s: ChartSeriesSpec): number {
  return s.strokeWidth !== undefined && Number.isFinite(s.strokeWidth) ? clamp(s.strokeWidth, 1, 6) : 2;
}

function seriesFillOpacity(s: ChartSeriesSpec, fallback: number): number {
  return s.fillOpacity !== undefined && Number.isFinite(s.fillOpacity) ? clamp(s.fillOpacity, 0, 1) : fallback;
}

function seriesPointRadius(s: ChartSeriesSpec, fallback: number): number {
  return s.pointRadius !== undefined && Number.isFinite(s.pointRadius) ? clamp(s.pointRadius, 0, 8) : fallback;
}

export const CHART_TYPES: readonly ChartType[] = [
  "bar",
  "line",
  "area",
  "pie",
  "scatter",
  "radar",
  "funnel",
  "heatmap",
  "histogram",
  "boxplot",
  "waterfall",
  "bubble",
  "hexbin",
];

const TONE_VAR: Record<Tone, string> = {
  info: "#3b82f6",
  good: "var(--success)",
  warn: "var(--warning)",
  bad: "var(--destructive)",
  neutral: "var(--muted-foreground)",
};

/**
 * High-contrast 10-color categorical palette legible on both light and dark themes,
 * so multi-series charts, pies, and segmented bars stay clearly distinguishable
 * instead of collapsing into similar accent/green theme shades.
 */
export const CHART_PALETTE: readonly string[] = [
  "#3b82f6", // blue
  "#f97316", // orange
  "#a855f7", // purple
  "#10b981", // emerald
  "#f43f5e", // rose
  "#06b6d4", // cyan
  "#eab308", // amber
  "#6366f1", // indigo
  "#ec4899", // pink
  "#14b8a6", // teal
];

/** The nth categorical chart color, wrapping cleanly past 10 series/slices. */
export function chartColor(index: number): string {
  return CHART_PALETTE[((index % CHART_PALETTE.length) + CHART_PALETTE.length) % CHART_PALETTE.length]!;
}

const WHEEL: readonly Tone[] = ["info", "good", "warn", "bad", "neutral"];

/** The nth wheel tone (kept for semantic tone fallbacks). */
export function wheelTone(index: number): Tone {
  return WHEEL[((index % WHEEL.length) + WHEEL.length) % WHEEL.length]!;
}

/** A pie slice's color: slices are not series, so they take the categorical palette by position. */
function sliceColor(index: number): string {
  return chartColor(index);
}

/** Safe CSS color check (hex, rgb/hsl, or var(--...)). */
function safeColor(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^#[0-9a-f]{3,8}$/i.test(trimmed)) return trimmed;
  if (/^(rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\)$/i.test(trimmed)) return trimmed;
  if (/^var\(--[a-z0-9-]+\)$/i.test(trimmed)) return trimmed;
  return null;
}

/**
 * A series' color: custom color, semantic tone, or distinct position in the
 * 10-color categorical chart palette.
 */
function seriesColor(series: readonly ChartSeriesSpec[], index: number): string {
  const custom = safeColor(series[index]?.color);
  if (custom !== null) return custom;
  const explicitTone = series[index]?.tone;
  return explicitTone !== undefined ? TONE_VAR[explicitTone] : chartColor(index);
}

/** Past the first palette lap the repeats read lighter, so >10 series stay distinct. */
function opacityOf(index: number): number {
  return index < CHART_PALETTE.length ? 1 : 0.6;
}

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function r2(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** A short axis tick: grouped, no unit (the yLabel carries it). */
function tick(t: number): string {
  return formatNumber(Number(t.toPrecision(3)));
}

/** A printed value with its unit. */
function printed(v: number, unit: string): string {
  const text = formatNumber(v);
  return unit ? `${text} ${unit}` : text;
}

const CHART_CSS = `.g-chart{position:relative;padding:4px 2px 2px}
.g-title{font-size:13.5px;font-weight:600;color:var(--foreground);margin:0 0 8px 4px;line-height:1.35}
.g-legend{display:flex;flex-wrap:wrap;gap:6px 10px;padding:8px 4px 2px 4px}
.g-legend .chip{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted-foreground);line-height:1.3;background:transparent;border:1px solid transparent;border-radius:6px;padding:2px 6px;font-family:inherit}
.g-legend button.chip{cursor:pointer;transition:background 120ms ease,border-color 120ms ease,opacity 120ms ease}
.g-legend button.chip:hover{background:var(--muted);border-color:var(--border);color:var(--foreground)}
.g-legend button.chip.off{opacity:0.38;text-decoration:line-through}
.g-legend .dot{width:9px;height:9px;border-radius:5px;flex:none}
.g-legend .line-swatch{width:16px;height:0;border-top:2px dashed;flex:none}
.g-series-hidden{display:none!important}
.g-mark{cursor:pointer;transition:opacity 120ms ease,filter 120ms ease}
.g-mark:hover{filter:brightness(1.12)}
.g-crosshair{pointer-events:none;transition:opacity 90ms ease}
.g-tip{position:absolute;top:0;left:0;z-index:20;pointer-events:none;opacity:0;transition:opacity 110ms ease;background:var(--card);color:var(--foreground);border:1px solid var(--border);border-radius:8px;padding:7px 10px;font-size:12px;line-height:1.4;box-shadow:0 6px 18px rgba(0,0,0,0.22);max-width:280px;white-space:nowrap}
.g-tip.show{opacity:1}
.g-tip-head{font-weight:600;color:var(--foreground);margin-bottom:3px;border-bottom:1px solid var(--border);padding-bottom:2px}
.g-tip-rows{display:flex;flex-direction:column;gap:2px}
.g-tip-row{display:flex;align-items:center;justify-content:space-between;gap:10px;color:var(--muted-foreground)}
.g-tip-left{display:flex;align-items:center;gap:6px}
.g-tip-dot{width:8px;height:8px;border-radius:4px;flex:none}
.g-tip-val{font-weight:600;color:var(--foreground);font-variant-numeric:tabular-nums}
.g-tip-total{margin-top:3px;padding-top:3px;border-top:1px dashed var(--border);font-weight:600;color:var(--foreground)}`;

const TOOLTIP_SCRIPT = `(function(){
var root=document.querySelector(".g-chart"),tip=document.getElementById("g-tip");
if(!root)return;
var hidden={};
var btns=root.querySelectorAll("[data-toggle-series]");
function applyVisibility(){
for(var i=0;i < btns.length;i++){
var idx=btns[i].getAttribute("data-toggle-series");
var isOff=!!hidden[idx];
btns[i].classList.toggle("off",isOff);
btns[i].setAttribute("aria-pressed",isOff?"false":"true");
var nodes=root.querySelectorAll('[data-series-idx="'+idx+'"]');
for(var j=0;j<nodes.length;j++){nodes[j].classList.toggle("g-series-hidden",isOff);}
}
}
for(var idxBtn=0;idxBtn < btns.length;idxBtn++){
(function(btn){
btn.addEventListener("click",function(){
var idx=btn.getAttribute("data-toggle-series");
hidden[idx]=!hidden[idx];
var allOff=true;
for(var k=0;k < btns.length;k++){if(!hidden[btns[k].getAttribute("data-toggle-series")]){allOff=false;break;}}
if(allOff)hidden={};
applyVisibility();
});
btn.addEventListener("dblclick",function(){
var idx=btn.getAttribute("data-toggle-series");
var othersHidden=true;
for(var k=0;k < btns.length;k++){
var o=btns[k].getAttribute("data-toggle-series");
if(o!==idx&&!hidden[o]){othersHidden=false;break;}
}
hidden={};
if(!othersHidden){
for(var k=0;k < btns.length;k++){
var o=btns[k].getAttribute("data-toggle-series");
if(o!==idx)hidden[o]=true;
}
}
applyVisibility();
});
})(btns[idxBtn]);
}
if(!tip)return;
var head=document.createElement("div");head.className="g-tip-head";
var rows=document.createElement("div");rows.className="g-tip-rows";
tip.appendChild(head);tip.appendChild(rows);
function place(e){
var r=root.getBoundingClientRect(),x=e.clientX-r.left+14,y=e.clientY-r.top-12;
var tw=tip.offsetWidth||130,th=tip.offsetHeight||48;
if(x+tw>r.width-4)x=Math.max(4,e.clientX-r.left-tw-14);
if(y+th>r.height-4)y=Math.max(4,r.height-th-4);
if(y<4)y=4;
tip.style.transform="translate("+Math.round(x)+"px,"+Math.round(y)+"px)";
}
function addRow(label,val,color,cls){
var row=document.createElement("div");row.className="g-tip-row"+(cls?" "+cls:"");
var left=document.createElement("span");left.className="g-tip-left";
if(color){var dot=document.createElement("span");dot.className="g-tip-dot";dot.style.background=color;left.appendChild(dot);}
var ser=document.createElement("span");ser.textContent=label;left.appendChild(ser);
var v=document.createElement("span");v.className="g-tip-val";v.textContent=val;
row.appendChild(left);row.appendChild(v);rows.appendChild(row);
}
var xDataEl=document.getElementById("g-crosshair-data");
var xLine=document.getElementById("g-crosshair");
var svgEl=root.querySelector("svg");
var xData=null;
if(xDataEl){try{xData=JSON.parse(xDataEl.textContent||"null");}catch(_e){xData=null;}}
function showMarkTip(el,e){
var t=el.getAttribute("data-tip-title")||"";
var s=el.getAttribute("data-tip-series")||"";
var v=el.getAttribute("data-tip-value")||"";
var c=el.getAttribute("data-tip-color")||"var(--primary)";
head.textContent=t;head.style.display=t?"block":"none";
rows.innerHTML="";
addRow(s||"Value",v,c,"");
tip.classList.add("show");
place(e);
}
root.addEventListener("pointermove",function(e){
if(xData&&svgEl&&xLine&&xData.positions&&xData.positions.length>0){
var sr=svgEl.getBoundingClientRect();
if(sr.width>0&&sr.height>0){
var vbW=xData.w,vbH=xData.h;
var sx=(e.clientX-sr.left)/sr.width*vbW;
var sy=(e.clientY-sr.top)/sr.height*vbH;
if(sx>=xData.left-10&&sx<=xData.left+xData.plotW+10&&sy>=xData.top-6&&sy<=xData.top+xData.plotH+6){
var best=0,minD=1e9;
for(var i=0;i<xData.positions.length;i++){
var d=Math.abs(xData.positions[i]-sx);
if(d<minD){minD=d;best=i;}
}
var px=xData.positions[best];
xLine.setAttribute("x1",px);xLine.setAttribute("x2",px);xLine.setAttribute("opacity","0.45");
head.textContent=xData.labels[best]||"";head.style.display=head.textContent?"block":"none";
rows.innerHTML="";
var total=0,visCount=0;
for(var si=0;si<xData.series.length;si++){
if(hidden[String(si)])continue;
var s=xData.series[si];
var raw=s.raw[best];
var txt=s.txt[best];
if(txt==null)continue;
visCount++;
if(typeof raw==="number")total+=raw;
addRow(s.name,txt,s.color,"");
}
if(xData.stacked&&visCount>1){
var totTxt=Number.isFinite(total)?(Math.round(total*100)/100).toLocaleString("en-US")+(xData.unit?" "+xData.unit:""):"";
if(totTxt)addRow("Total",totTxt,"","g-tip-total");
}
if(visCount>0){tip.classList.add("show");place(e);return;}
}
}
xLine.setAttribute("opacity","0");
}
var el=e.target&&e.target.closest?e.target.closest("[data-tip-value]"):null;
if(!el){tip.classList.remove("show");return;}
showMarkTip(el,e);
});
root.addEventListener("pointerleave",function(){
tip.classList.remove("show");
if(xLine)xLine.setAttribute("opacity","0");
});
})();`;

function tipAttrs(title: string, seriesName: string | null, value: string, color: string): string {
  const seriesAttr = seriesName && seriesName !== "Value" ? ` data-tip-series="${esc(seriesName)}"` : "";
  return ` class="g-mark" data-tip-title="${esc(title)}"${seriesAttr} data-tip-value="${esc(value)}" data-tip-color="${esc(color)}"`;
}

const DEFAULT_WIDTH = 720;

function chartWidth(spec: ChartSpecInfo): number {
  const raw = spec.width;
  return raw !== undefined && Number.isFinite(raw) ? Math.round(clamp(raw, 220, 960)) : DEFAULT_WIDTH;
}

function chartHeight(spec: ChartSpecInfo): number {
  return Math.round(Math.min(560, Math.max(150, spec.height)));
}

function svg(inner: string, width: number, height: number, title: string | null): string {
  const label = title ? `<title>${esc(title)}</title>` : "";
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" preserveAspectRatio="xMidYMid meet" role="img">${label}${inner}</svg>`;
}

function noDataSvg(spec: ChartSpecInfo): string {
  const width = chartWidth(spec);
  const height = chartHeight(spec);
  return svg(
    `<text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-size="12.5" fill="var(--muted-foreground)">No data</text>`,
    width,
    height,
    spec.title,
  );
}

interface Frame {
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly plotW: number;
  readonly plotH: number;
}

function labelsRotate(labels: readonly string[]): boolean {
  return labels.length > 8 || labels.some((l) => l.length > 8);
}

function hasRightAxis(spec: ChartSpecInfo): boolean {
  return spec.series.some((s) => s.yAxis === "right");
}

function axisFrame(spec: ChartSpecInfo, overrides?: { left?: number; right?: number; rotateX?: boolean }): Frame {
  const width = chartWidth(spec);
  const height = chartHeight(spec);
  const top = 12;
  const rotateX =
    overrides?.rotateX ??
    (spec.type !== "scatter" && spec.type !== "bubble" && spec.type !== "hexbin" && labelsRotate(spec.labels));
  const bottom = (rotateX ? 60 : 34) + (spec.xLabel !== null ? 20 : 0);
  const baseLeft = width < 400 ? 40 : 50;
  const left = overrides?.left ?? baseLeft + (spec.yLabel !== null ? 14 : 0);
  const defaultRight = hasRightAxis(spec) ? (width < 400 ? 44 : 54) + (spec.y2Label ? 14 : 0) : 14;
  const right = overrides?.right ?? defaultRight;
  return {
    width,
    height,
    top,
    left,
    plotW: Math.max(80, width - left - right),
    plotH: Math.max(60, height - top - bottom),
  };
}

function y(v: number, scale: Scale, f: Frame): number {
  return f.top + f.plotH * (1 - scaleRatio(v, scale));
}

function xTickText(l: string): string {
  return esc(l.length > 18 ? `${l.slice(0, 17)}…` : l);
}

function yTicksSvg(scale: Scale, f: Frame, showGrid = true): string {
  const parts: string[] = [];
  for (const t of scale.ticks) {
    const py = y(t, scale, f);
    if (showGrid) {
      parts.push(
        `<line x1="${f.left}" y1="${r2(py)}" x2="${f.left + f.plotW}" y2="${r2(py)}" stroke="var(--border)" opacity="0.55"/>`,
      );
    }
    parts.push(
      `<text x="${f.left - 7}" y="${r2(py + 3.5)}" text-anchor="end" font-size="10.5" fill="var(--muted-foreground)">${esc(tick(t))}</text>`,
    );
  }
  return parts.join("");
}

function y2TicksSvg(scale: Scale, f: Frame): string {
  const rx = f.left + f.plotW;
  const parts: string[] = [
    `<line x1="${r2(rx)}" y1="${f.top}" x2="${r2(rx)}" y2="${f.top + f.plotH}" stroke="var(--border)" opacity="0.65"/>`,
  ];
  for (const t of scale.ticks) {
    const py = y(t, scale, f);
    parts.push(
      `<text x="${r2(rx + 7)}" y="${r2(py + 3.5)}" text-anchor="start" font-size="10.5" fill="var(--muted-foreground)">${esc(tick(t))}</text>`,
    );
  }
  return parts.join("");
}

function yLabelSvg(spec: ChartSpecInfo, f: Frame): string {
  if (spec.yLabel === null) return "";
  return `<text transform="translate(12 ${r2(f.top + f.plotH / 2)}) rotate(-90)" text-anchor="middle" font-size="10.5" fill="var(--muted-foreground)">${esc(spec.yLabel.slice(0, 40))}</text>`;
}

function y2LabelSvg(spec: ChartSpecInfo, f: Frame): string {
  const label = spec.y2Label ?? (spec.y2Unit || null);
  if (!label) return "";
  return `<text transform="translate(${r2(f.width - 10)} ${r2(f.top + f.plotH / 2)}) rotate(90)" text-anchor="middle" font-size="10.5" fill="var(--muted-foreground)">${esc(label.slice(0, 40))}</text>`;
}

function xLabelSvg(spec: ChartSpecInfo, f: Frame): string {
  if (spec.xLabel === null) return "";
  return `<text x="${f.left + f.plotW / 2}" y="${f.height - 5}" text-anchor="middle" font-size="10.5" fill="var(--muted-foreground)">${esc(spec.xLabel.slice(0, 60))}</text>`;
}

/** Value labels under the plot, rotated when long and thinned when dense so they never collide. */
function xTicksSvg(positions: readonly number[], labels: readonly string[], f: Frame): string {
  const rotate = labelsRotate(labels);
  const baseline = f.top + f.plotH;
  const maxTicks = Math.max(2, Math.floor(f.plotW / (rotate ? 38 : 60)));
  const shown = selectTickIndices(labels.length, maxTicks);
  return shown
    .map((i) => {
      const l = labels[i] ?? "";
      const x = positions[i] ?? f.left;
      if (rotate) {
        return `<text transform="translate(${r2(x)},${baseline + 14}) rotate(-30)" text-anchor="end" font-size="10" fill="var(--muted-foreground)">${xTickText(l)}</text>`;
      }
      return `<text x="${r2(x)}" y="${baseline + 16}" text-anchor="middle" font-size="10.5" fill="var(--muted-foreground)">${xTickText(l)}</text>`;
    })
    .join("");
}

/** Reference lines (horizontal y, vertical x) and reference bands (yMin..yMax). */
function annotationsSvg(
  annotations: readonly ChartAnnotationSpec[] | undefined,
  f: Frame,
  leftScale: Scale,
  rightScale: Scale | null,
  xResolve?: (xVal: string | number) => number | null,
): string {
  if (!annotations || annotations.length === 0) return "";
  const parts: string[] = [];
  for (const ann of annotations) {
    const col = ann.tone ? TONE_VAR[ann.tone] : "var(--warning)";
    const scale = ann.yAxis === "right" && rightScale ? rightScale : leftScale;
    const dash = ann.dashed === false ? "" : ' stroke-dasharray="5 4"';
    if (ann.yMin !== undefined && ann.yMax !== undefined && Number.isFinite(ann.yMin) && Number.isFinite(ann.yMax)) {
      const yTop = clamp(y(Math.max(ann.yMin, ann.yMax), scale, f), f.top, f.top + f.plotH);
      const yBot = clamp(y(Math.min(ann.yMin, ann.yMax), scale, f), f.top, f.top + f.plotH);
      parts.push(
        `<rect x="${f.left}" y="${r2(yTop)}" width="${r2(f.plotW)}" height="${r2(Math.max(1, yBot - yTop))}" fill="${col}" fill-opacity="0.12" stroke="none"/>`,
      );
      if (ann.label) {
        parts.push(
          `<text x="${r2(f.left + f.plotW - 6)}" y="${r2(yTop + 12)}" text-anchor="end" font-size="10" font-weight="600" fill="${col}">${esc(ann.label)}</text>`,
        );
      }
    }
    if (ann.y !== undefined && Number.isFinite(ann.y)) {
      const py = y(ann.y, scale, f);
      if (py >= f.top - 2 && py <= f.top + f.plotH + 2) {
        parts.push(
          `<line x1="${f.left}" y1="${r2(py)}" x2="${f.left + f.plotW}" y2="${r2(py)}" stroke="${col}" stroke-width="1.5"${dash} opacity="0.9"/>`,
        );
        if (ann.label) {
          parts.push(
            `<text x="${r2(f.left + f.plotW - 4)}" y="${r2(Math.max(f.top + 10, py - 4))}" text-anchor="end" font-size="10" font-weight="600" fill="${col}">${esc(ann.label)}</text>`,
          );
        }
      }
    }
    if (ann.x !== undefined && xResolve) {
      const px = xResolve(ann.x);
      if (px !== null && px >= f.left - 2 && px <= f.left + f.plotW + 2) {
        parts.push(
          `<line x1="${r2(px)}" y1="${f.top}" x2="${r2(px)}" y2="${f.top + f.plotH}" stroke="${col}" stroke-width="1.5"${dash} opacity="0.9"/>`,
        );
        if (ann.label) {
          parts.push(
            `<text x="${r2(px + 4)}" y="${r2(f.top + 11)}" text-anchor="start" font-size="10" font-weight="600" fill="${col}">${esc(ann.label)}</text>`,
          );
        }
      }
    }
  }
  return parts.join("");
}

/** Draws a dashed linear regression trendline with R^2 label. */
function trendlineOverlaySvg(
  pts: readonly { readonly x: number; readonly y: number }[],
  xToPx: (v: number) => number,
  yToPx: (v: number) => number,
  color: string,
  f: Frame,
): string {
  const reg = linearRegression(pts);
  if (!reg) return "";
  const xs = pts.map((p) => p.x);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  if (!(x1 > x0)) return "";
  const px0 = clamp(xToPx(x0), f.left, f.left + f.plotW);
  const px1 = clamp(xToPx(x1), f.left, f.left + f.plotW);
  const py0 = clamp(yToPx(reg.slope * x0 + reg.intercept), f.top, f.top + f.plotH);
  const py1 = clamp(yToPx(reg.slope * x1 + reg.intercept), f.top, f.top + f.plotH);
  const r2Txt = `R² = ${reg.r2.toFixed(2)}`;
  return (
    `<line x1="${r2(px0)}" y1="${r2(py0)}" x2="${r2(px1)}" y2="${r2(py1)}" stroke="${color}" stroke-width="1.6" stroke-dasharray="6 4" opacity="0.85"/>` +
    `<text x="${r2(Math.min(f.left + f.plotW - 4, px1 - 4))}" y="${r2(Math.max(f.top + 11, py1 - 5))}" text-anchor="end" font-size="10" font-weight="600" fill="${color}">${esc(r2Txt)}</text>`
  );
}

interface Pt {
  readonly x: number;
  readonly y: number;
}

/** Polyline through the points; `smooth` = Catmull-Rom read as cubic beziers. */
function pathOf(points: readonly Pt[], smooth: boolean): string {
  if (points.length === 0) return "";
  const first = points[0]!;
  if (points.length < 3 || !smooth) {
    return points.map((p, i) => `${i === 0 ? "M" : "L"}${r2(p.x)},${r2(p.y)}`).join("");
  }
  let d = `M${r2(first.x)},${r2(first.y)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[Math.min(points.length - 1, i + 2)]!;
    d += `C${r2(p1.x + (p2.x - p0.x) / 6)},${r2(p1.y + (p2.y - p0.y) / 6)},${r2(p2.x - (p3.x - p1.x) / 6)},${r2(p2.y - (p3.y - p1.y) / 6)},${r2(p2.x)},${r2(p2.y)}`;
  }
  return d;
}

function dashAttr(dash: string | null): string {
  return dash ? ` stroke-dasharray="${esc(dash)}"` : "";
}

function valueMark(x: number, yTop: number, v: number, unit: string): string {
  return `<text x="${r2(x)}" y="${r2(yTop - 5)}" text-anchor="middle" font-size="10" fill="var(--foreground)">${esc(printed(v, unit))}</text>`;
}

/** Where a series' finite values sit per label: nulls break the line into runs. */
function lineRuns(values: readonly (number | null)[], positions: readonly number[], scale: Scale, f: Frame): Pt[][] {
  const runs: Pt[][] = [];
  let run: Pt[] = [];
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v) || (scale.log && v <= 0)) {
      if (run.length > 0) runs.push(run);
      run = [];
      return;
    }
    run.push({ x: positions[i] ?? f.left, y: y(v, scale, f) });
  });
  if (run.length > 0) runs.push(run);
  return runs;
}

function scaleFor(
  extremes: readonly number[],
  zero: boolean,
  opts?: { min?: number; max?: number; log?: boolean },
): Scale {
  return buildAxisScale(extremes, {
    zero,
    log: opts?.log === true,
    min: opts?.min,
    max: opts?.max,
  });
}

function safeJsonScript(id: string, payload: unknown): string {
  const json = JSON.stringify(payload).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  return `<script type="application/json" id="${id}">${json}</script>`;
}

/** Bar (vertical), line, area, and combo charts with optional dual Y-axis, confidence bands, annotations, and crosshair. */
function lineOrBarSvg(spec: ChartSpecInfo): { svgMarkup: string; extraHtml: string } {
  const f = axisFrame(spec);
  const count = spec.labels.length;
  if (count === 0) return { svgMarkup: noDataSvg(spec), extraHtml: "" };

  const defaultKind: "bar" | "line" | "area" =
    spec.type === "bar" ? "bar" : spec.type === "area" ? "area" : "line";
  const seriesKinds = spec.series.map((s) => s.type ?? defaultKind);
  const hasBars = seriesKinds.some((k) => k === "bar");
  const isCombo = new Set(seriesKinds).size > 1;
  const dualAxis = hasRightAxis(spec);

  const leftIndices = spec.series.map((_, i) => i).filter((i) => spec.series[i]!.yAxis !== "right");
  const rightIndices = spec.series.map((_, i) => i).filter((i) => spec.series[i]!.yAxis === "right");

  const stacked = spec.stacked && !isCombo && !dualAxis && (spec.type === "bar" || spec.type === "area");
  const grid = stacked ? stackSeries(spec.series.map((s) => s.values)) : null;

  const collectValues = (indices: readonly number[]): number[] => {
    const out: number[] = [];
    for (const si of indices) {
      const s = spec.series[si]!;
      for (const v of s.values) if (v !== null && Number.isFinite(v)) out.push(v);
      if (s.lower) for (const v of s.lower) if (v !== null && Number.isFinite(v)) out.push(v);
      if (s.upper) for (const v of s.upper) if (v !== null && Number.isFinite(v)) out.push(v);
    }
    return out;
  };

  const leftScale: Scale = (() => {
    if (grid) {
      const stackExtremes: number[] = [0];
      for (let i = 0; i < count; i++) {
        let up = 0;
        let down = 0;
        for (let si = 0; si < spec.series.length; si++) {
          const seg: Segment | null = grid[si]?.[i] ?? null;
          if (!seg) continue;
          up = Math.max(up, seg.to);
          down = Math.min(down, seg.from);
        }
        stackExtremes.push(up, down);
      }
      return scaleFor(stackExtremes, true, {
        min: spec.yMin,
        max: spec.yMax,
        log: spec.yScale === "log",
      });
    }
    const vals = collectValues(leftIndices.length > 0 ? leftIndices : spec.series.map((_, i) => i));
    const leftHasBars = leftIndices.some((i) => seriesKinds[i] === "bar");
    return scaleFor(vals, leftHasBars && spec.yScale !== "log", {
      min: spec.yMin,
      max: spec.yMax,
      log: spec.yScale === "log",
    });
  })();

  const rightScale: Scale | null = dualAxis
    ? scaleFor(collectValues(rightIndices), rightIndices.some((i) => seriesKinds[i] === "bar") && spec.y2Scale !== "log", {
        min: spec.y2Min,
        max: spec.y2Max,
        log: spec.y2Scale === "log",
      })
    : null;

  const scaleOf = (si: number): Scale => (spec.series[si]!.yAxis === "right" && rightScale ? rightScale : leftScale);
  const unitOf = (si: number): string =>
    spec.series[si]!.yAxis === "right" ? (spec.y2Unit ?? "") : spec.unit;

  const positions: number[] = [];
  for (let i = 0; i < count; i++) {
    positions.push(
      hasBars
        ? f.left + (f.plotW / count) * (i + 0.5)
        : f.left + (count === 1 ? f.plotW / 2 : (f.plotW * i) / (count - 1)),
    );
  }

  const showGrid = spec.showGrid !== false;
  const parts: string[] = [yTicksSvg(leftScale, f, showGrid)];
  if (rightScale) parts.push(y2TicksSvg(rightScale, f));

  // Resolve X annotation by label text or numeric index.
  const resolveX = (xVal: string | number): number | null => {
    if (typeof xVal === "number" && xVal >= 0 && xVal < positions.length) return positions[Math.round(xVal)] ?? null;
    const idx = spec.labels.findIndex((l) => l === String(xVal));
    return idx >= 0 ? (positions[idx] ?? null) : null;
  };

  // Render reference bands behind marks, lines on top later.
  const bandAnns = spec.annotations?.filter((a) => a.yMin !== undefined && a.yMax !== undefined);
  const lineAnns = spec.annotations?.filter((a) => a.y !== undefined || a.x !== undefined);
  if (bandAnns && bandAnns.length > 0) {
    parts.push(annotationsSvg(bandAnns, f, leftScale, rightScale, resolveX));
  }

  // 1) Bar series (stacked or grouped)
  const barIndices = spec.series.map((_, i) => i).filter((i) => seriesKinds[i] === "bar");
  if (barIndices.length > 0) {
    const slot = f.plotW / count;
    if (grid && spec.type === "bar") {
      const groupW = Math.min(72, Math.max(6, slot * 0.66));
      spec.series.forEach((s, si) => {
        const col = seriesColor(spec.series, si);
        const op = seriesFillOpacity(s, opacityOf(si));
        const sc = scaleOf(si);
        const sUnit = unitOf(si);
        const segParts: string[] = [];
        (grid[si] ?? []).forEach((seg, i) => {
          if (!seg) return;
          const topY = y(seg.to, sc, f);
          const bottomY = y(seg.from, sc, f);
          const own = s.values[i] ?? seg.to - seg.from;
          const tip = tipAttrs(spec.labels[i] ?? "", s.name, printed(own, sUnit), col);
          segParts.push(
            `<rect x="${r2(positions[i]! - groupW / 2)}" y="${r2(topY)}" width="${r2(groupW)}" height="${r2(Math.max(2, bottomY - topY))}" ${rect(seg.outer ? 3 : 0)} fill="${col}" fill-opacity="${r2(op)}"${tip}/>`,
          );
        });
        parts.push(`<g data-series-idx="${si}">${segParts.join("")}</g>`);
      });
      if (spec.showValues && count <= 14) {
        for (let i = 0; i < count; i++) {
          let up = 0;
          let net = 0;
          spec.series.forEach((s) => {
            const v = s.values[i];
            if (v !== null) {
              net += v;
              if (v > 0) up += v;
            }
          });
          if (up > 0) parts.push(valueMark(positions[i]!, y(Math.max(up, net), leftScale, f), net, spec.unit));
        }
      }
    } else {
      const groupW = Math.min(72, Math.max(6, slot * 0.8));
      const gap = barIndices.length > 1 ? 2 : 0;
      const barW = Math.max(2, (groupW - gap * (barIndices.length - 1)) / Math.max(1, barIndices.length));
      barIndices.forEach((si, bPos) => {
        const s = spec.series[si]!;
        const col = seriesColor(spec.series, si);
        const op = seriesFillOpacity(s, opacityOf(si));
        const sc = scaleOf(si);
        const sUnit = unitOf(si);
        const baseVal = sc.log ? sc.min : 0;
        const sParts: string[] = [];
        s.values.forEach((v, i) => {
          if (v === null || !Number.isFinite(v) || (sc.log && v <= 0)) return;
          const topY = y(Math.max(baseVal, v), sc, f);
          const bottomY = y(Math.min(baseVal, v), sc, f);
          const bx = positions[i]! - groupW / 2 + bPos * (barW + gap);
          const tip = tipAttrs(spec.labels[i] ?? "", s.name, printed(v, sUnit), col);
          sParts.push(
            `<rect x="${r2(bx)}" y="${r2(topY)}" width="${r2(barW)}" height="${r2(Math.max(2, bottomY - topY))}" ${rect(3)} fill="${col}" fill-opacity="${r2(op)}"${tip}/>`,
          );
          if (spec.showValues && count <= 12 && barIndices.length <= 2) {
            const markY = v >= baseVal ? topY : bottomY + 12;
            sParts.push(valueMark(bx + barW / 2, markY, v, sUnit));
          }
        });
        parts.push(`<g data-series-idx="${si}">${sParts.join("")}</g>`);
      });
    }
  }

  // 2) Line & Area series (including confidence bands + trendlines)
  const lineIndices = spec.series.map((_, i) => i).filter((i) => seriesKinds[i] !== "bar");
  if (lineIndices.length > 0) {
    const stackedArea = spec.type === "area" && grid !== null && !isCombo;
    const plottedAt = (si: number, i: number): number | null =>
      stackedArea ? (grid?.[si]?.[i]?.to ?? null) : (spec.series[si]?.values[i] ?? null);

    let prevStacked: readonly (number | null)[] = spec.labels.map(() => 0);
    lineIndices.forEach((si) => {
      const s = spec.series[si]!;
      const kind = seriesKinds[si]!;
      const col = seriesColor(spec.series, si);
      const sw = seriesStrokeWidth(s);
      const dash = seriesDash(s);
      const pr = seriesPointRadius(s, 3);
      const sc = scaleOf(si);
      const sUnit = unitOf(si);
      const sParts: string[] = [];

      // Confidence band (lower..upper)
      if (s.lower && s.upper && s.lower.length > 0 && s.upper.length > 0) {
        sParts.push(bandFill(positions, s.upper, s.lower, sc, f, col, seriesFillOpacity(s, 0.16)));
      }

      // Area fill
      if (kind === "area") {
        if (stackedArea) {
          const top: (number | null)[] = spec.labels.map((_, i) => plottedAt(si, i));
          const op = seriesFillOpacity(s, opacityOf(si) * 0.5);
          sParts.push(bandFill(positions, top, prevStacked, sc, f, col, op));
          prevStacked = top;
        } else {
          const zeroY = y(sc.log ? sc.min : 0, sc, f);
          const op = seriesFillOpacity(s, 0.16);
          for (const run of lineRuns(s.values, positions, sc, f)) {
            if (run.length < 2) continue;
            const d = pathOf(run, spec.smooth);
            sParts.push(
              `<path d="${d}L${r2(run[run.length - 1]!.x)},${r2(zeroY)}L${r2(run[0]!.x)},${r2(zeroY)}Z" fill="${col}" fill-opacity="${r2(op)}" stroke="none"/>`,
            );
          }
        }
      }

      // Stroke
      const drawn = spec.labels.map((_, i) => plottedAt(si, i));
      for (const run of lineRuns(drawn, positions, sc, f)) {
        sParts.push(
          `<path d="${pathOf(run, spec.smooth)}" fill="none" stroke="${col}" stroke-width="${r2(sw)}"${dashAttr(dash)}/>`,
        );
      }

      // Trendline on line series
      if (spec.trendline && !stackedArea) {
        const regPts: { x: number; y: number }[] = [];
        drawn.forEach((v, i) => {
          if (v !== null && Number.isFinite(v)) regPts.push({ x: i, y: v });
        });
        sParts.push(
          trendlineOverlaySvg(
            regPts,
            (idx) => positions[Math.round(clamp(idx, 0, positions.length - 1))] ?? f.left,
            (val) => y(val, sc, f),
            col,
            f,
          ),
        );
      }

      // Points & value labels
      drawn.forEach((v, i) => {
        if (v === null || !Number.isFinite(v) || (sc.log && v <= 0)) return;
        const cx = positions[i]!;
        const cy = y(v, sc, f);
        const own = s.values[i];
        const tipVal = own !== null && own !== undefined ? printed(own, sUnit) : printed(v, sUnit);
        const tip = tipAttrs(spec.labels[i] ?? "", s.name, tipVal, col);
        if (pr > 0 && (drawn.length <= 20 || spec.showValues || s.pointRadius !== undefined)) {
          sParts.push(
            `<circle cx="${r2(cx)}" cy="${r2(cy)}" r="${r2(pr)}" fill="${col}" stroke="var(--background)" stroke-width="1.5"/>`,
          );
        }
        if (spec.tooltip !== false) {
          sParts.push(`<circle cx="${r2(cx)}" cy="${r2(cy)}" r="8" fill="transparent" stroke="none"${tip}/>`);
        }
        if (spec.showValues && own !== null && own !== undefined && drawn.length <= 12 && lineIndices.length <= 2) {
          sParts.push(valueMark(cx, cy - 2, own, sUnit));
        }
      });

      parts.push(`<g data-series-idx="${si}">${sParts.join("")}</g>`);
    });
  }

  if (lineAnns && lineAnns.length > 0) {
    parts.push(annotationsSvg(lineAnns, f, leftScale, rightScale, resolveX));
  }

  // Multi-series crosshair guide line
  const enableCrosshair = spec.tooltip !== false && spec.crosshair !== false && count > 0;
  let extraHtml = "";
  if (enableCrosshair) {
    parts.push(
      `<line id="g-crosshair" class="g-crosshair" x1="${f.left}" y1="${f.top}" x2="${f.left}" y2="${f.top + f.plotH}" stroke="var(--foreground)" stroke-width="1" opacity="0"/>`,
    );
    extraHtml = safeJsonScript("g-crosshair-data", {
      w: f.width,
      h: f.height,
      left: f.left,
      top: f.top,
      plotW: f.plotW,
      plotH: f.plotH,
      positions: positions.map((p) => Math.round(p * 100) / 100),
      labels: spec.labels,
      stacked,
      unit: spec.unit,
      series: spec.series.map((s, si) => {
        const sUnit = unitOf(si);
        return {
          name: s.name,
          color: seriesColor(spec.series, si),
          raw: s.values,
          txt: s.values.map((v) => (v !== null && Number.isFinite(v) ? printed(v, sUnit) : null)),
        };
      }),
    });
  }

  parts.push(xTicksSvg(positions, spec.labels, f));
  parts.push(xLabelSvg(spec, f));
  parts.push(yLabelSvg(spec, f));
  if (rightScale) parts.push(y2LabelSvg(spec, f));
  return { svgMarkup: svg(parts.join(""), f.width, f.height, spec.title), extraHtml };
}

function rect(rx: number): string {
  return `rx="${rx}" ry="${rx}"`;
}

/** A filled band between two stacked-area boundaries (nulls read as 0). */
function bandFill(
  positions: readonly number[],
  top: readonly (number | null)[],
  previous: readonly (number | null)[],
  scale: Scale,
  f: Frame,
  fill: string,
  fillOpacity: number,
): string {
  const topPts = positions
    .map((x, i) => ({ x, v: top[i] ?? 0 }))
    .map((p) => ({ x: p.x, y: y(p.v, scale, f) }));
  const d = pathOf(topPts, false);
  const right = topPts[topPts.length - 1]!;
  const back = [...previous]
    .map((v, i) => ({ x: positions[i] ?? f.left, v: v ?? 0 }))
    .reverse()
    .map((p) => `L${r2(p.x)},${r2(y(p.v, scale, f))}`)
    .join("");
  return `<path d="${d}L${r2(right.x)},${r2(right.y)}${back}Z" fill="${fill}" fill-opacity="${r2(fillOpacity)}" stroke="none"/>`;
}

/** Bar with horizontal rows: labels left, value axis along the bottom. */
function hbarSvg(spec: ChartSpecInfo): string {
  const count = spec.labels.length;
  if (count === 0) return noDataSvg(spec);
  const width = chartWidth(spec);
  const stacked = spec.stacked && spec.series.length > 1;
  const maxLabelLen = Math.min(20, Math.max(0, ...spec.labels.map((l) => l.length)));
  const maxLeft = Math.min(168, Math.max(64, Math.round(width * 0.42)));
  const left = Math.max(54, Math.min(maxLeft, Math.round(maxLabelLen * 6.8 + 18))) + (spec.yLabel !== null ? 14 : 0);
  const right = spec.showValues && !stacked ? 68 : 14;
  const f = axisFrame(spec, { left, right, rotateX: false });
  const rowsH = f.plotH / count;
  const grid = stacked ? stackSeries(spec.series.map((s) => s.values)) : null;
  const scale = (() => {
    if (!grid) {
      return scaleFor(
        spec.series.flatMap((s) => s.values).filter((v): v is number => v !== null),
        true,
      );
    }
    const stackExtremes: number[] = [0];
    for (let i = 0; i < count; i++) {
      for (let si = 0; si < spec.series.length; si++) {
        const seg: Segment | null = grid[si]?.[i] ?? null;
        if (!seg) continue;
        stackExtremes.push(seg.from, seg.to);
      }
    }
    return scaleFor(stackExtremes, true);
  })();
  const zeroX = f.left + ((0 - scale.min) / (scale.max - scale.min)) * f.plotW;
  const xpx = (v: number) => f.left + ((v - scale.min) / (scale.max - scale.min)) * f.plotW;

  const showGrid = spec.showGrid !== false;
  const parts: string[] = [];
  for (const t of scale.ticks) {
    const px = xpx(t);
    if (showGrid) {
      parts.push(
        `<line x1="${r2(px)}" y1="${f.top}" x2="${r2(px)}" y2="${f.top + f.plotH}" stroke="var(--border)" opacity="0.55"/>`,
      );
    }
    parts.push(
      `<text x="${r2(px)}" y="${f.top + f.plotH + 16}" text-anchor="middle" font-size="10.5" fill="var(--muted-foreground)">${esc(tick(t))}</text>`,
    );
  }

  spec.labels.forEach((label, i) => {
    const cy = f.top + rowsH * (i + 0.5);
    parts.push(
      `<text x="${f.left - 8}" y="${r2(cy + 4)}" text-anchor="end" font-size="11.5" fill="var(--foreground)">${esc(label.length > 20 ? `${label.slice(0, 19)}…` : label)}</text>`,
    );
    if (stacked) {
      spec.series.forEach((s, si) => {
        const seg: Segment | null = grid?.[si]?.[i] ?? null;
        if (!seg) return;
        const x0 = xpx(seg.from);
        const x1 = xpx(seg.to);
        const col = seriesColor(spec.series, si);
        const op = seriesFillOpacity(s, opacityOf(si));
        const own = s.values[i] ?? seg.to - seg.from;
        const tip = tipAttrs(label, s.name, printed(own, spec.unit), col);
        parts.push(
          `<rect x="${r2(Math.min(x0, x1))}" y="${r2(cy - rowsH * 0.28)}" width="${r2(Math.max(2, Math.abs(x1 - x0)))}" height="${r2(rowsH * 0.56)}" ${rect(3)} fill="${col}" fill-opacity="${r2(op)}"${tip}/>`,
        );
      });
    } else {
      const barH = Math.min(18, rowsH * (spec.series.length > 1 ? 0.56 : 0.6));
      spec.series.forEach((s, si) => {
        const v = s.values[i];
        if (v === null || !Number.isFinite(v)) return;
        const x0 = Math.min(zeroX, xpx(v));
        const w = Math.max(2, Math.abs(xpx(v) - zeroX));
        const yy = cy - (spec.series.length * (barH + 2)) / 2 + si * (barH + 2);
        const subCy = yy + barH / 2;
        const col = seriesColor(spec.series, si);
        const op = seriesFillOpacity(s, opacityOf(si));
        const tip = tipAttrs(label, s.name, printed(v, spec.unit), col);
        parts.push(
          `<rect x="${r2(x0)}" y="${r2(yy)}" width="${r2(w)}" height="${r2(barH)}" ${rect(3)} fill="${col}" fill-opacity="${r2(op)}"${tip}/>`,
        );
        if (spec.showValues) {
          parts.push(
            `<text x="${r2(Math.max(x0 + w, zeroX) + 5)}" y="${r2(subCy + 3.5)}" text-anchor="start" font-size="10" fill="var(--foreground)">${esc(printed(v, spec.unit))}</text>`,
          );
        }
      });
    }
  });

  parts.push(xLabelSvg(spec, f));
  parts.push(yLabelSvg(spec, f));
  return svg(parts.join(""), f.width, f.height, spec.title);
}

/** Pointy-top hexagon SVG polygon points centered at (cx, cy) with radius r. */
function hexPolygonPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${r2(cx + r * Math.cos(angle))},${r2(cy + r * Math.sin(angle))}`);
  }
  return pts.join(" ");
}

function metricToneColor(kind: "r2" | "nerr", v: number): string {
  if (kind === "r2") {
    if (v >= 0.85) return "#16a34a";
    if (v >= 0.55) return "#ca8a04";
    return "#b91c1c";
  }
  if (v <= 0.25) return "#16a34a";
  if (v <= 0.45) return "#c2410c";
  return "#991b1b";
}

function fmtMetric(v: number): string {
  if (!Number.isFinite(v)) return "—";
  return Math.abs(v) >= 100 ? v.toFixed(2) : v.toFixed(3);
}

/** Scatter, Bubble (3rd dim `sizes`), and Hexbin (matplotlib-style Viridis 2D density) with y=x & OLS regression. */
function scatterSvg(spec: ChartSpecInfo): { svgMarkup: string; extraHtml: string } {
  const isHexbin = spec.type === "hexbin";
  const f = axisFrame(spec, isHexbin ? { right: 72 } : undefined);
  const xs = spec.labels.map((l, i) => numericValue(l) ?? i);
  const points = scatterPoints(xs, spec.series.map((s) => s.values));
  if (points.length === 0) return { svgMarkup: noDataSvg(spec), extraHtml: "" };

  const useXLog = spec.xScale === "log";
  const useYLog = spec.yScale === "log";

  // When identityLine is enabled (y_true vs y_pred), use a shared symmetric domain so y = x sits cleanly at 45°.
  const shareDomain = spec.identityLine === true && !useXLog && !useYLog && spec.yMin === undefined && spec.yMax === undefined;
  const allXs = points.map((p) => p.x);
  const allYs = points.map((p) => p.y);
  const sx = shareDomain
    ? scaleFor([...allXs, ...allYs], false)
    : scaleFor(allXs, !useXLog && !spec.identityLine, { log: useXLog });
  const sy = shareDomain
    ? sx
    : scaleFor(allYs, false, { min: spec.yMin, max: spec.yMax, log: useYLog });

  const xpx = (v: number) => f.left + scaleRatio(v, sx) * f.plotW;
  const ypx = (v: number) => y(v, sy, f);

  const showGrid = spec.showGrid !== false;
  const parts: string[] = [yTicksSvg(sy, f, showGrid)];
  for (const t of sx.ticks) {
    const px = xpx(t);
    if (showGrid) {
      parts.push(
        `<line x1="${r2(px)}" y1="${f.top}" x2="${r2(px)}" y2="${f.top + f.plotH}" stroke="var(--border)" opacity="0.45"/>`,
      );
    }
    parts.push(
      `<text x="${r2(px)}" y="${f.top + f.plotH + 16}" text-anchor="middle" font-size="10.5" fill="var(--muted-foreground)">${esc(tick(t))}</text>`,
    );
  }

  // Reference bands behind marks
  const bandAnns = spec.annotations?.filter((a) => a.yMin !== undefined && a.yMax !== undefined);
  const lineAnns = spec.annotations?.filter((a) => a.y !== undefined || a.x !== undefined);
  const resolveScatterX = (xVal: string | number): number | null => {
    const num = numericValue(xVal);
    return num !== null ? xpx(num) : null;
  };
  if (bandAnns && bandAnns.length > 0) {
    parts.push(annotationsSvg(bandAnns, f, sy, null, resolveScatterX));
  }

  if (!useYLog && sy.min <= 0 && sy.max >= 0) {
    const axisY = ypx(0);
    parts.push(
      `<line x1="${f.left}" y1="${r2(axisY)}" x2="${f.left + f.plotW}" y2="${r2(axisY)}" stroke="var(--border)" opacity="0.8"/>`,
    );
  }

  // Clip plot region + Viridis gradient definition for colorbar
  const clipId = "g-plot-clip";
  const gradStops = isHexbin
    ? `<linearGradient id="g-viridis" x1="0" y1="1" x2="0" y2="0">${[0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]
        .map((t) => `<stop offset="${Math.round(t * 100)}%" stop-color="${viridisColor(t)}"/>`)
        .join("")}</linearGradient>`
    : "";
  parts.push(
    `<defs><clipPath id="${clipId}"><rect x="${f.left}" y="${f.top}" width="${r2(f.plotW)}" height="${r2(f.plotH)}"/></clipPath>${gradStops}</defs>`,
  );

  // 1) Marks: matplotlib Viridis hexbin OR bubble/scatter points
  let hexMaxCount = 1;
  if (isHexbin) {
    const defaultGrid = points.length > 300 ? 48 : points.length > 100 ? 36 : points.length > 40 ? 28 : 20;
    const gridCount = spec.bins !== undefined && Number.isFinite(spec.bins) ? clamp(spec.bins, 6, 80) : defaultGrid;
    const hexR = Math.max(3.2, Math.min(14, Math.min(f.plotW, f.plotH) / gridCount));
    const pxPoints = points.map((p) => ({ px: xpx(p.x), py: ypx(p.y), x: p.x, y: p.y }));
    const cells = hexbinPoints(pxPoints, hexR);
    hexMaxCount = Math.max(1, ...cells.map((c) => c.count));
    const useLogDensity = hexMaxCount >= 4;
    const logMax = Math.log10(hexMaxCount);
    const hexParts: string[] = [];
    for (const c of cells) {
      const t =
        hexMaxCount <= 1
          ? 0.25
          : useLogDensity
            ? Math.log10(Math.max(1, c.count)) / logMax
            : (c.count - 1) / (hexMaxCount - 1);
      const col = viridisColor(t);
      const tip = tipAttrs(
        `x ≈ ${formatNumber(Number(c.meanX.toPrecision(3)))}, y ≈ ${formatNumber(Number(c.meanY.toPrecision(3)))}`,
        "Density",
        `${c.count} pts`,
        col,
      );
      hexParts.push(
        `<polygon points="${hexPolygonPoints(c.cx, c.cy, hexR + 0.15)}" fill="${col}" stroke="${col}" stroke-width="0.4"${tip}/>`,
      );
      if (spec.showValues && hexR >= 10) {
        hexParts.push(
          `<text x="${r2(c.cx)}" y="${r2(c.cy + 3.5)}" text-anchor="middle" font-size="9" fill="${t > 0.62 ? "#111827" : "#ffffff"}">${c.count}</text>`,
        );
      }
    }
    parts.push(`<g clip-path="url(#${clipId})">${hexParts.join("")}</g>`);
  } else {
    // Bubble size scaling across all series that have `sizes`
    const allSizes = spec.series
      .flatMap((s) => s.sizes ?? [])
      .filter((v): v is number => v !== null && Number.isFinite(v) && v > 0);
    const minSize = allSizes.length > 0 ? Math.min(...allSizes) : 1;
    const maxSize = allSizes.length > 0 ? Math.max(...allSizes) : 1;
    const bubbleR = (raw: number | null | undefined, fallback: number): number => {
      if (raw === null || raw === undefined || !Number.isFinite(raw) || raw <= 0) return fallback;
      if (maxSize <= minSize) return 10;
      const t = Math.sqrt((raw - minSize) / (maxSize - minSize));
      return 4 + t * 18;
    };

    const bySeries = new Map<number, string[]>();
    points.forEach((p) => {
      const s = spec.series[p.series];
      const col = seriesColor(spec.series, p.series);
      const basePr = s ? seriesPointRadius(s, spec.type === "bubble" ? 6 : 4) : 4;
      const sizeVal = s?.sizes?.[p.index];
      const pr = spec.type === "bubble" || sizeVal !== undefined ? bubbleR(sizeVal, basePr) : basePr;
      const op = s ? seriesFillOpacity(s, spec.type === "bubble" ? 0.65 : opacityOf(p.series)) : opacityOf(p.series);
      const sizeTxt =
        sizeVal !== null && sizeVal !== undefined && Number.isFinite(sizeVal) ? ` · size ${formatNumber(sizeVal)}` : "";
      const tip = tipAttrs(`x = ${formatNumber(p.x)}`, s?.name ?? null, `${printed(p.y, spec.unit)}${sizeTxt}`, col);
      const bucket = bySeries.get(p.series) ?? [];
      bucket.push(
        `<circle cx="${r2(xpx(p.x))}" cy="${r2(ypx(p.y))}" r="${r2(Math.max(1.5, pr))}" fill="${col}" fill-opacity="${r2(op)}" stroke="var(--background)" stroke-width="1.2"${tip}/>`,
      );
      if (spec.showValues && points.length <= 24) {
        bucket.push(
          `<text x="${r2(xpx(p.x) + pr + 4)}" y="${r2(ypx(p.y) - 4)}" text-anchor="start" font-size="10" fill="var(--foreground)">${esc(printed(p.y, spec.unit))}</text>`,
        );
      }
      bySeries.set(p.series, bucket);
    });
    for (const [si, items] of bySeries.entries()) {
      parts.push(`<g data-series-idx="${si}">${items.join("")}</g>`);
    }
  }

  // 2) Identity line y = x + OLS regression line (styled cleanly in rich crimson like matplotlib)
  const overlayParts: string[] = [];
  const lineCol = "#c0392b";
  const hasIdentity = spec.identityLine === true;
  let hasPooledReg = false;
  let pooledReg: ReturnType<typeof linearRegression> = null;

  if (hasIdentity) {
    const lo = Math.max(sx.min, sy.min);
    const hi = Math.min(sx.max, sy.max);
    if (hi > lo) {
      overlayParts.push(
        `<line x1="${r2(xpx(lo))}" y1="${r2(ypx(lo))}" x2="${r2(xpx(hi))}" y2="${r2(ypx(hi))}" stroke="${lineCol}" stroke-width="1.6" stroke-dasharray="5 3.5" opacity="0.92"/>`,
      );
    }
  }

  if (spec.trendline) {
    const pooled = isHexbin || spec.series.length === 1;
    if (pooled) {
      pooledReg = linearRegression(points);
      if (pooledReg) {
        hasPooledReg = true;
        const x0 = Math.min(...allXs);
        const x1 = Math.max(...allXs);
        overlayParts.push(
          `<line x1="${r2(xpx(x0))}" y1="${r2(ypx(pooledReg.slope * x0 + pooledReg.intercept))}" x2="${r2(xpx(x1))}" y2="${r2(ypx(pooledReg.slope * x1 + pooledReg.intercept))}" stroke="${lineCol}" stroke-width="1.8" opacity="0.95"/>`,
        );
      }
    } else {
      spec.series.forEach((_, si) => {
        const sPts = points.filter((p) => p.series === si);
        const col = seriesColor(spec.series, si);
        overlayParts.push(`<g data-series-idx="${si}">${trendlineOverlaySvg(sPts, xpx, ypx, col, f)}</g>`);
      });
    }
  }

  if (overlayParts.length > 0) {
    parts.push(`<g clip-path="url(#${clipId})">${overlayParts.join("")}</g>`);
  }

  // 3) Crisp matplotlib plot frame box
  if (isHexbin || hasIdentity) {
    parts.push(
      `<rect x="${f.left}" y="${f.top}" width="${r2(f.plotW)}" height="${r2(f.plotH)}" fill="none" stroke="var(--border)" stroke-width="1.1"/>`,
    );
  }

  // 4) In-plot ML Metrics Box (top-left) when identityLine or pooled trendline is active
  if (hasIdentity || hasPooledReg) {
    const m = hasIdentity ? predictionMetrics(points) : null;
    const metricLines: { label: string; value: string; color: string }[] = [];
    if (m) {
      metricLines.push({ label: "R2   ", value: fmtMetric(m.r2), color: metricToneColor("r2", m.r2) });
      if (m.nRmse !== null) {
        metricLines.push({ label: "nRMSE", value: fmtMetric(m.nRmse), color: metricToneColor("nerr", m.nRmse) });
      }
      if (m.nMae !== null) {
        metricLines.push({ label: "nMAE ", value: fmtMetric(m.nMae), color: metricToneColor("nerr", m.nMae) });
      }
      metricLines.push({ label: "RMSE ", value: fmtMetric(m.rmse), color: "var(--foreground)" });
      metricLines.push({ label: "MAE  ", value: fmtMetric(m.mae), color: "var(--foreground)" });
      const biasSign = m.bias >= 0 ? "+" : "";
      metricLines.push({ label: "Bias ", value: `${biasSign}${fmtMetric(m.bias)}`, color: "var(--muted-foreground)" });
    } else if (pooledReg) {
      metricLines.push({ label: "R²   ", value: fmtMetric(pooledReg.r2), color: metricToneColor("r2", pooledReg.r2) });
      const sign = pooledReg.intercept >= 0 ? "+" : "−";
      metricLines.push({
        label: "Fit  ",
        value: `${pooledReg.slope.toFixed(2)}x ${sign} ${Math.abs(pooledReg.intercept).toFixed(2)}`,
        color: "var(--foreground)",
      });
    }
    if (metricLines.length > 0) {
      const lineH = 14.5;
      const boxW = 128;
      const boxH = metricLines.length * lineH + 10;
      const bx = f.left + 8;
      const by = f.top + 8;
      parts.push(
        `<rect x="${r2(bx)}" y="${r2(by)}" width="${boxW}" height="${r2(boxH)}" rx="5" fill="var(--card)" fill-opacity="0.86" stroke="var(--border)" stroke-width="0.8"/>`,
      );
      metricLines.forEach((ml, idx) => {
        parts.push(
          `<text x="${r2(bx + 7)}" y="${r2(by + 15 + idx * lineH)}" font-size="10.5" font-weight="600" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" fill="${ml.color}" xml:space="preserve">${esc(`${ml.label} : ${ml.value}`)}</text>`,
        );
      });
    }
  }

  // 5) In-plot Legend Box (bottom-right) for y = x and regression
  if (hasIdentity || hasPooledReg) {
    const legendItems: { label: string; dashed: boolean }[] = [];
    if (hasIdentity) legendItems.push({ label: "y = x", dashed: true });
    if (hasPooledReg) legendItems.push({ label: "regression", dashed: false });
    const rowH = 16;
    const lw = 104;
    const lh = legendItems.length * rowH + 10;
    const lx = f.left + f.plotW - lw - 8;
    const ly = f.top + f.plotH - lh - 8;
    parts.push(
      `<rect x="${r2(lx)}" y="${r2(ly)}" width="${lw}" height="${lh}" rx="5" fill="var(--card)" fill-opacity="0.9" stroke="var(--border)" stroke-width="0.9"/>`,
    );
    legendItems.forEach((item, idx) => {
      const cy = ly + 13 + idx * rowH;
      const dash = item.dashed ? ' stroke-dasharray="4 2.5"' : "";
      parts.push(
        `<line x1="${r2(lx + 8)}" y1="${r2(cy)}" x2="${r2(lx + 30)}" y2="${r2(cy)}" stroke="${lineCol}" stroke-width="1.6"${dash}/>`,
        `<text x="${r2(lx + 36)}" y="${r2(cy + 3.5)}" font-size="10.5" fill="var(--foreground)">${esc(item.label)}</text>`,
      );
    });
  }

  // 6) Vertical Viridis Colorbar on the right for hexbin
  if (isHexbin) {
    const cbX = f.left + f.plotW + 14;
    const cbW = 12;
    const useLogTicks = hexMaxCount >= 10;
    parts.push(
      `<rect x="${r2(cbX)}" y="${f.top}" width="${cbW}" height="${r2(f.plotH)}" fill="url(#g-viridis)" stroke="var(--border)" stroke-width="1"/>`,
    );
    if (useLogTicks) {
      const maxExp = Math.floor(Math.log10(hexMaxCount));
      const logMax = Math.log10(hexMaxCount);
      for (let exp = 0; exp <= maxExp; exp++) {
        const ratio = logMax > 0 ? exp / logMax : 0;
        const ty = f.top + f.plotH * (1 - ratio);
        parts.push(
          `<line x1="${r2(cbX + cbW)}" y1="${r2(ty)}" x2="${r2(cbX + cbW + 4)}" y2="${r2(ty)}" stroke="var(--muted-foreground)" stroke-width="1"/>`,
          `<text x="${r2(cbX + cbW + 6)}" y="${r2(ty + 3.5)}" text-anchor="start" font-size="9.5" fill="var(--muted-foreground)">10<tspan baseline-shift="super" font-size="7.5">${exp}</tspan></text>`,
        );
      }
      parts.push(
        `<text transform="translate(${r2(f.width - 10)} ${r2(f.top + f.plotH / 2)}) rotate(-90)" text-anchor="middle" font-size="10.5" fill="var(--muted-foreground)">log(N points)</text>`,
      );
    } else {
      const topLabel = String(hexMaxCount);
      parts.push(
        `<line x1="${r2(cbX + cbW)}" y1="${r2(f.top + f.plotH)}" x2="${r2(cbX + cbW + 4)}" y2="${r2(f.top + f.plotH)}" stroke="var(--muted-foreground)" stroke-width="1"/>`,
        `<text x="${r2(cbX + cbW + 6)}" y="${r2(f.top + f.plotH + 3)}" text-anchor="start" font-size="9.5" fill="var(--muted-foreground)">1</text>`,
      );
      if (hexMaxCount >= 4) {
        const midVal = Math.round(hexMaxCount / 2);
        const midY = f.top + f.plotH * 0.5;
        parts.push(
          `<line x1="${r2(cbX + cbW)}" y1="${r2(midY)}" x2="${r2(cbX + cbW + 4)}" y2="${r2(midY)}" stroke="var(--muted-foreground)" stroke-width="1"/>`,
          `<text x="${r2(cbX + cbW + 6)}" y="${r2(midY + 3)}" text-anchor="start" font-size="9.5" fill="var(--muted-foreground)">${midVal}</text>`,
        );
      }
      if (hexMaxCount > 1) {
        parts.push(
          `<line x1="${r2(cbX + cbW)}" y1="${f.top}" x2="${r2(cbX + cbW + 4)}" y2="${f.top}" stroke="var(--muted-foreground)" stroke-width="1"/>`,
          `<text x="${r2(cbX + cbW + 6)}" y="${r2(f.top + 6)}" text-anchor="start" font-size="9.5" fill="var(--muted-foreground)">${esc(topLabel)}</text>`,
        );
      }
      parts.push(
        `<text transform="translate(${r2(f.width - 10)} ${r2(f.top + f.plotH / 2)}) rotate(-90)" text-anchor="middle" font-size="10.5" fill="var(--muted-foreground)">N points</text>`,
      );
    }
  }

  if (lineAnns && lineAnns.length > 0) {
    parts.push(annotationsSvg(lineAnns, f, sy, null, resolveScatterX));
  }

  parts.push(xLabelSvg(spec, f));
  parts.push(yLabelSvg(spec, f));
  return { svgMarkup: svg(parts.join(""), f.width, f.height, spec.title), extraHtml: "" };
}

/** Histogram: automatic or custom binning of raw numeric values. */
function histogramSvg(spec: ChartSpecInfo): string {
  const rawValues = spec.series.flatMap((s) => s.values);
  const bins = histogramBins(rawValues, spec.bins);
  if (bins.length === 0) return noDataSvg(spec);
  const binLabels = bins.map((b) => b.label);
  const f = axisFrame({ ...spec, labels: binLabels });
  const scale = scaleFor(
    bins.map((b) => b.count),
    true,
    { min: spec.yMin, max: spec.yMax, log: spec.yScale === "log" },
  );
  const showGrid = spec.showGrid !== false;
  const parts: string[] = [yTicksSvg(scale, f, showGrid)];
  const col = seriesColor(spec.series, 0);
  const slot = f.plotW / bins.length;
  const barW = Math.max(2, slot - 2);
  const positions: number[] = [];

  bins.forEach((b, i) => {
    const bx = f.left + i * slot + 1;
    positions.push(bx + barW / 2);
    const topY = y(b.count, scale, f);
    const baseY = y(scale.log ? scale.min : 0, scale, f);
    const tip = tipAttrs(b.label, "Count", `${b.count}`, col);
    parts.push(
      `<rect x="${r2(bx)}" y="${r2(topY)}" width="${r2(barW)}" height="${r2(Math.max(1, baseY - topY))}" rx="2" ry="2" fill="${col}" fill-opacity="0.82"${tip}/>`,
    );
    if (spec.showValues && bins.length <= 16 && b.count > 0) {
      parts.push(valueMark(bx + barW / 2, topY, b.count, ""));
    }
  });

  if (spec.annotations && spec.annotations.length > 0) {
    parts.push(annotationsSvg(spec.annotations, f, scale, null));
  }
  parts.push(xTicksSvg(positions, binLabels, f));
  parts.push(xLabelSvg(spec, f));
  parts.push(yLabelSvg({ ...spec, yLabel: spec.yLabel ?? "Count" }, f));
  return svg(parts.join(""), f.width, f.height, spec.title);
}

/** Tukey Boxplot: one box per series (showing min/max whiskers, Q1–Q3 box, median, mean, and outliers). */
function boxplotSvg(spec: ChartSpecInfo): string {
  const summaries = spec.series.map((s, si) => ({
    name: s.name,
    si,
    stats: boxplotStats(s.values),
  }));
  const valid = summaries.filter((item): item is { name: string; si: number; stats: NonNullable<typeof item.stats> } => item.stats !== null);
  if (valid.length === 0) return noDataSvg(spec);

  const boxLabels = valid.map((v) => v.name);
  const f = axisFrame({ ...spec, labels: boxLabels });
  const allVals = valid.flatMap((v) => [v.stats.min, v.stats.max, ...v.stats.outliers]);
  const scale = scaleFor(allVals, false, { min: spec.yMin, max: spec.yMax, log: spec.yScale === "log" });
  const showGrid = spec.showGrid !== false;
  const parts: string[] = [yTicksSvg(scale, f, showGrid)];
  const slot = f.plotW / valid.length;
  const boxW = Math.min(54, Math.max(14, slot * 0.48));
  const positions: number[] = [];

  valid.forEach((item, i) => {
    const cx = f.left + slot * (i + 0.5);
    positions.push(cx);
    const st = item.stats;
    const col = seriesColor(spec.series, item.si);
    const yMinPx = y(st.min, scale, f);
    const yQ1Px = y(st.q1, scale, f);
    const yMedPx = y(st.median, scale, f);
    const yQ3Px = y(st.q3, scale, f);
    const yMaxPx = y(st.max, scale, f);
    const yMeanPx = y(st.mean, scale, f);
    const tip = tipAttrs(
      item.name,
      `n=${st.count}`,
      `Med ${printed(st.median, spec.unit)} · Q1 ${formatNumber(Number(st.q1.toPrecision(3)))} · Q3 ${formatNumber(Number(st.q3.toPrecision(3)))}`,
      col,
    );
    const capW = boxW * 0.45;
    const gParts: string[] = [
      // Whiskers
      `<line x1="${r2(cx)}" y1="${r2(yMaxPx)}" x2="${r2(cx)}" y2="${r2(yQ3Px)}" stroke="${col}" stroke-width="1.5"/>`,
      `<line x1="${r2(cx)}" y1="${r2(yQ1Px)}" x2="${r2(cx)}" y2="${r2(yMinPx)}" stroke="${col}" stroke-width="1.5"/>`,
      `<line x1="${r2(cx - capW / 2)}" y1="${r2(yMaxPx)}" x2="${r2(cx + capW / 2)}" y2="${r2(yMaxPx)}" stroke="${col}" stroke-width="1.5"/>`,
      `<line x1="${r2(cx - capW / 2)}" y1="${r2(yMinPx)}" x2="${r2(cx + capW / 2)}" y2="${r2(yMinPx)}" stroke="${col}" stroke-width="1.5"/>`,
      // IQR Box
      `<rect x="${r2(cx - boxW / 2)}" y="${r2(yQ3Px)}" width="${r2(boxW)}" height="${r2(Math.max(2, yQ1Px - yQ3Px))}" rx="3" fill="${col}" fill-opacity="0.28" stroke="${col}" stroke-width="1.8"${tip}/>`,
      // Median line
      `<line x1="${r2(cx - boxW / 2)}" y1="${r2(yMedPx)}" x2="${r2(cx + boxW / 2)}" y2="${r2(yMedPx)}" stroke="${col}" stroke-width="2.4"/>`,
      // Mean diamond
      `<circle cx="${r2(cx)}" cy="${r2(yMeanPx)}" r="2.8" fill="var(--card)" stroke="${col}" stroke-width="1.5"/>`,
    ];
    for (const out of st.outliers) {
      const oy = y(out, scale, f);
      const outTip = tipAttrs(item.name, "Outlier", printed(out, spec.unit), col);
      gParts.push(`<circle cx="${r2(cx)}" cy="${r2(oy)}" r="3.2" fill="none" stroke="${col}" stroke-width="1.5"${outTip}/>`);
    }
    parts.push(`<g data-series-idx="${item.si}">${gParts.join("")}</g>`);
  });

  if (spec.annotations && spec.annotations.length > 0) {
    parts.push(annotationsSvg(spec.annotations, f, scale, null));
  }
  parts.push(xTicksSvg(positions, boxLabels, f));
  parts.push(xLabelSvg(spec, f));
  parts.push(yLabelSvg(spec, f));
  return svg(parts.join(""), f.width, f.height, spec.title);
}

/** Waterfall (bridge) chart: positive deltas in green, negative in red, Total/Net anchored at 0. */
function waterfallSvg(spec: ChartSpecInfo): string {
  const steps = waterfallSteps(spec.labels, spec.series[0]?.values ?? []);
  if (steps.length === 0) return noDataSvg(spec);
  const stepLabels = steps.map((s) => s.label);
  const f = axisFrame({ ...spec, labels: stepLabels });
  const scale = scaleFor(
    steps.flatMap((s) => [s.start, s.end]),
    true,
    { min: spec.yMin, max: spec.yMax },
  );
  const showGrid = spec.showGrid !== false;
  const parts: string[] = [yTicksSvg(scale, f, showGrid)];
  const slot = f.plotW / steps.length;
  const barW = Math.min(64, Math.max(10, slot * 0.62));
  const positions: number[] = [];

  steps.forEach((step, i) => {
    const cx = f.left + slot * (i + 0.5);
    positions.push(cx);
    const y0 = y(Math.max(step.start, step.end), scale, f);
    const y1 = y(Math.min(step.start, step.end), scale, f);
    const col = step.isTotal ? "#3b82f6" : step.value >= 0 ? "var(--success)" : "var(--destructive)";
    const sign = !step.isTotal && step.value > 0 ? "+" : "";
    const tip = tipAttrs(step.label, step.isTotal ? "Total" : "Delta", `${sign}${printed(step.value, spec.unit)} (→ ${printed(step.end, spec.unit)})`, col);
    parts.push(
      `<rect x="${r2(cx - barW / 2)}" y="${r2(y0)}" width="${r2(barW)}" height="${r2(Math.max(2, y1 - y0))}" rx="3" fill="${col}" fill-opacity="0.88"${tip}/>`,
    );
    // Connector line to next bar
    if (i < steps.length - 1) {
      const nextCx = f.left + slot * (i + 1.5);
      const cy = y(step.end, scale, f);
      parts.push(
        `<line x1="${r2(cx + barW / 2)}" y1="${r2(cy)}" x2="${r2(nextCx - barW / 2)}" y2="${r2(cy)}" stroke="var(--border)" stroke-dasharray="3 2"/>`,
      );
    }
    if (spec.showValues && steps.length <= 14) {
      parts.push(valueMark(cx, y0, step.value, spec.unit));
    }
  });

  if (spec.annotations && spec.annotations.length > 0) {
    parts.push(annotationsSvg(spec.annotations, f, scale, null));
  }
  parts.push(xTicksSvg(positions, stepLabels, f));
  parts.push(xLabelSvg(spec, f));
  parts.push(yLabelSvg(spec, f));
  return svg(parts.join(""), f.width, f.height, spec.title);
}

function axisSvg(spec: ChartSpecInfo): { svgMarkup: string; extraHtml: string } {
  if (spec.type === "bar" && spec.orientation === "horizontal") return { svgMarkup: hbarSvg(spec), extraHtml: "" };
  if (spec.type === "scatter" || spec.type === "bubble" || spec.type === "hexbin") return scatterSvg(spec);
  if (spec.type === "histogram") return { svgMarkup: histogramSvg(spec), extraHtml: "" };
  if (spec.type === "boxplot") return { svgMarkup: boxplotSvg(spec), extraHtml: "" };
  if (spec.type === "waterfall") return { svgMarkup: waterfallSvg(spec), extraHtml: "" };
  return lineOrBarSvg(spec);
}

// ---------------------------------------------------------------------------
// Radial and step charts

function angleLabel(lx: number, ly: number, axis: number, count: number, text: string): string {
  const angle = (axis / count) * Math.PI * 2;
  const sx = Math.sin(angle);
  const csy = -Math.cos(angle);
  const anchor = Math.abs(sx) < 0.35 ? "middle" : sx > 0 ? "start" : "end";
  const dy = csy < -0.5 ? 0 : csy > 0.5 ? 10 : 4;
  return `<text x="${r2(lx)}" y="${r2(ly + dy)}" text-anchor="${anchor}" font-size="11" fill="var(--muted-foreground)">${xTickText(text)}</text>`;
}

function radarSvg(spec: ChartSpecInfo): string {
  const width = chartWidth(spec);
  const height = chartHeight(spec);
  const count = spec.labels.length;
  if (count < 3) return noDataSvg(spec);
  const all = spec.series.flatMap((s) => s.values).filter((v): v is number => v !== null && Number.isFinite(v));
  if (all.length === 0) return noDataSvg(spec);
  const scale = scaleFor(all, true);
  const cx = width / 2;
  const cy = height / 2;
  const sidePad = width < 360 ? 52 : 76;
  const radius = Math.max(36, Math.min(height / 2 - 34, width / 2 - sidePad));

  const parts: string[] = [];
  for (const t of scale.ticks) {
    const ringPoints: string[] = [];
    for (let a = 0; a < count; a++) {
      const [px, py] = radarPoint(cx, cy, radius, a, count, t / scale.max);
      ringPoints.push(`${r2(px)},${r2(py)}`);
    }
    parts.push(
      `<polygon points="${ringPoints.join(" ")}" fill="none" stroke="var(--border)" opacity="${t === 0 ? "0.9" : "0.55"}"/>`,
    );
  }
  for (let a = 0; a < count; a++) {
    const [px, py] = radarPoint(cx, cy, radius, a, count, 1);
    parts.push(`<line x1="${cx}" y1="${cy}" x2="${r2(px)}" y2="${r2(py)}" stroke="var(--border)" opacity="0.7"/>`);
    const [lx, ly] = radarPoint(cx, cy, radius + 12, a, count, 1);
    parts.push(angleLabel(lx, ly, a, count, spec.labels[a] ?? ""));
  }
  spec.series.forEach((s, si) => {
    const col = seriesColor(spec.series, si);
    const sw = seriesStrokeWidth(s);
    const dash = seriesDash(s);
    const op = seriesFillOpacity(s, opacityOf(si) * 0.18);
    const pr = seriesPointRadius(s, 2.6);
    const polygon: string[] = [];
    s.values.forEach((v, a) => {
      const ratio = v === null ? 0 : Math.max(0, Math.min(1, v / scale.max));
      const [px, py] = radarPoint(cx, cy, radius, a, count, ratio);
      polygon.push(`${r2(px)},${r2(py)}`);
    });
    parts.push(
      `<polygon points="${polygon.join(" ")}" fill="${col}" fill-opacity="${r2(op)}" stroke="${col}" stroke-width="${r2(sw)}"${dashAttr(dash)} stroke-linejoin="round"/>`,
    );
    s.values.forEach((v, a) => {
      if (v === null || !Number.isFinite(v)) return;
      const [px, py] = radarPoint(cx, cy, radius, a, count, Math.max(0, Math.min(1, v / scale.max)));
      const tip = tipAttrs(spec.labels[a] ?? "", s.name, printed(v, spec.unit), col);
      if (pr > 0) {
        parts.push(`<circle cx="${r2(px)}" cy="${r2(py)}" r="${r2(pr)}" fill="${col}"${tip}/>`);
      } else if (spec.tooltip !== false) {
        parts.push(`<circle cx="${r2(px)}" cy="${r2(py)}" r="6" fill="transparent"${tip}/>`);
      }
    });
  });
  return svg(parts.join(""), width, height, spec.title);
}

function pieSvg(spec: ChartSpecInfo): string {
  const width = chartWidth(spec);
  const height = chartHeight(spec);
  const slices: readonly Slice[] = pieSlices(spec.labels, spec.series[0]?.values ?? [], 8);
  if (slices.length === 0) return noDataSvg(spec);
  const shares = percentages(slices.map((s) => s.value));
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.max(38, Math.min(width / 2 - 16, height / 2 - 14));
  const inner = spec.donut ? radius * 0.58 : 0;

  const parts: string[] = [];
  let angle = -Math.PI / 2;
  slices.forEach((slice, i) => {
    const sharePct = shares[i] ?? 0;
    const share = sharePct / 100;
    if (share <= 0) return;
    const sweep = share * Math.PI * 2;
    const a0 = angle;
    const a1 = angle + sweep;
    angle = a1;
    const col = sliceColor(i);
    const tip = tipAttrs(slice.label, null, `${printed(slice.value, spec.unit)} (${sharePct}%)`, col);
    if (share >= 0.999) {
      // A whole circle: an arc path degenerates, so draw a ring or disc.
      if (inner > 0) {
        const mid = (radius + inner) / 2;
        parts.push(
          `<circle cx="${cx}" cy="${cy}" r="${r2(mid)}" fill="none" stroke="${col}" stroke-width="${r2(radius - inner)}"${tip}/>`,
        );
      } else {
        parts.push(`<circle cx="${cx}" cy="${cy}" r="${r2(radius)}" fill="${col}"${tip}/>`);
      }
      return;
    }
    const x0 = cx + radius * Math.cos(a0);
    const yy0 = cy + radius * Math.sin(a0);
    const x1 = cx + radius * Math.cos(a1);
    const yy1 = cy + radius * Math.sin(a1);
    const large = sweep > Math.PI ? 1 : 0;
    if (inner > 0) {
      const ix1 = cx + inner * Math.cos(a1);
      const iy1 = cy + inner * Math.sin(a1);
      const ix0 = cx + inner * Math.cos(a0);
      const iy0 = cy + inner * Math.sin(a0);
      parts.push(
        `<path d="M${r2(x0)},${r2(yy0)}A${r2(radius)},${r2(radius)},0,${large},1,${r2(x1)},${r2(yy1)}L${r2(ix1)},${r2(iy1)}A${r2(inner)},${r2(inner)},0,${large},0,${r2(ix0)},${r2(iy0)}Z" fill="${col}" fill-opacity="${opacityOf(i)}" stroke="var(--card)" stroke-width="2" stroke-linejoin="round"${tip}/>`,
      );
    } else {
      parts.push(
        `<path d="M${r2(cx)},${r2(cy)}L${r2(x0)},${r2(yy0)}A${r2(radius)},${r2(radius)},0,${large},1,${r2(x1)},${r2(yy1)}Z" fill="${col}" fill-opacity="${opacityOf(i)}" stroke="var(--card)" stroke-width="2" stroke-linejoin="round"${tip}/>`,
      );
    }
  });
  if (spec.donut && spec.showValues) {
    const total = (spec.series[0]?.values ?? []).reduce<number>((sum, v) => sum + (v ?? 0), 0);
    parts.push(
      `<text x="${cx}" y="${r2(cy - 2)}" text-anchor="middle" font-size="15" font-weight="600" fill="var(--foreground)">${esc(printed(total, spec.unit))}</text>`,
      `<text x="${cx}" y="${r2(cy + 14)}" text-anchor="middle" font-size="10" fill="var(--muted-foreground)">total</text>`,
    );
  }
  return svg(parts.join(""), width, height, spec.title);
}

function funnelSvg(spec: ChartSpecInfo): string {
  const width = chartWidth(spec);
  const height = chartHeight(spec);
  const stages: readonly FunnelStage[] = funnelStages(spec.labels, spec.series[0]?.values ?? []);
  if (stages.length === 0) return noDataSvg(spec);
  const pad = Math.min(120, Math.max(36, Math.round(width * 0.16)));
  const usable = width - pad * 2;
  const cx = width / 2;
  const stageH = (height - 16) / stages.length;
  const explicitTone = spec.series[0]?.tone;

  const parts: string[] = [];
  stages.forEach((stage, i) => {
    const previous = i === 0 ? stage.width : (stages[i - 1]?.width ?? stage.width);
    const y0 = 8 + stageH * i;
    const y1 = y0 + stageH;
    // The trapezoid flows from the previous stage's width into this one's.
    const pw = usable * Math.max(previous, stage.width);
    const cw = usable * stage.width;
    const col = explicitTone !== undefined ? TONE_VAR[explicitTone] : chartColor(i);
    const fillOp = explicitTone !== undefined ? 1 - (i / Math.max(1, stages.length - 1)) * 0.5 : 0.88;
    const shareText = i > 0 && stage.ofFirst !== null ? ` (${formatShare(stage.ofFirst)})` : "";
    const tip = tipAttrs(stage.label, null, `${printed(stage.value, spec.unit)}${shareText}`, col);
    parts.push(
      `<path d="M${r2(cx - pw / 2)},${r2(y0)}L${r2(cx - cw / 2)},${r2(y1)}L${r2(cx + cw / 2)},${r2(y1)}L${r2(cx + pw / 2)},${r2(y0)}Z" fill="${col}" fill-opacity="${r2(fillOp)}" stroke="var(--card)" stroke-width="1.5"${tip}/>`,
    );
    if (stage.width > 0.18) {
      parts.push(
        `<text x="${cx}" y="${r2(y0 + stageH / 2 + (spec.showValues ? -2 : 4))}" text-anchor="middle" font-size="12" font-weight="600" fill="var(--foreground)" opacity="0.9">${esc(stage.label.slice(0, 24))}</text>`,
      );
      if (spec.showValues) {
        parts.push(
          `<text x="${cx}" y="${r2(y0 + stageH / 2 + 13)}" text-anchor="middle" font-size="10.5" fill="var(--foreground)" opacity="0.75">${esc(printed(stage.value, spec.unit))}</text>`,
        );
      }
    } else {
      parts.push(
        `<text x="${r2(cx - cw / 2 - 8)}" y="${r2(y0 + stageH / 2 + 4)}" text-anchor="end" font-size="11" fill="var(--foreground)">${esc(stage.label.slice(0, 18))}</text>`,
        `<text x="${r2(cx + cw / 2 + 8)}" y="${r2(y0 + stageH / 2 + 4)}" text-anchor="start" font-size="10.5" fill="var(--muted-foreground)">${esc(printed(stage.value, spec.unit))}</text>`,
      );
    }
    const share = stage.ofFirst;
    if (i > 0 && share !== null) {
      parts.push(
        `<text x="${r2(pad - 14)}" y="${r2(y0 + stageH / 2 + 4)}" text-anchor="end" font-size="10.5" fill="var(--muted-foreground)">${esc(formatShare(share))}</text>`,
      );
    }
  });
  return svg(parts.join(""), width, height, spec.title);
}

const HEAT_FILLS = [0.15, 0.35, 0.6, 0.85, 1];

function heatmapSvg(spec: ChartSpecInfo): string {
  const width = chartWidth(spec);
  const rows = spec.series.length;
  const cols = spec.labels.length;
  if (rows === 0 || cols === 0) return noDataSvg(spec);
  const nameW = Math.min(86, Math.max(52, Math.round(width * 0.24)));
  const cw = Math.min(56, Math.max(20, (width - nameW - 16) / cols));
  const ch = 30;
  const gap = 3;
  const headerH = 20;
  const H = headerH + rows * (ch + gap) + (spec.xLabel !== null ? 42 : 34);
  const allVals = spec.series.flatMap((s) => s.values.filter((v): v is number => v !== null && Number.isFinite(v)));
  const minVal = allVals.length > 0 ? Math.min(...allVals) : 0;
  const maxVal = allVals.length > 0 ? Math.max(0, ...allVals) : 0;
  const isDiverging = spec.diverging === true || minVal < 0;
  const maxAbs = Math.max(Math.abs(minVal), Math.abs(maxVal), 0);

  const parts: string[] = [];
  spec.labels.forEach((l, ci) => {
    parts.push(
      `<text x="${r2(nameW + ci * (cw + gap) + cw / 2)}" y="12" text-anchor="middle" font-size="10" fill="var(--muted-foreground)">${esc(l.length > 7 ? `${l.slice(0, 6)}…` : l)}</text>`,
    );
  });
  spec.series.forEach((s, si) => {
    const ry = headerH + si * (ch + gap);
    parts.push(
      `<text x="${nameW - 6}" y="${r2(ry + ch / 2 + 4)}" text-anchor="end" font-size="11" fill="var(--muted-foreground)">${esc(s.name.length > 12 ? `${s.name.slice(0, 11)}…` : s.name)}</text>`,
    );
    s.values.forEach((v, ci) => {
      const cx = nameW + ci * (cw + gap);
      if (v === null || !Number.isFinite(v)) {
        parts.push(
          `<rect x="${r2(cx)}" y="${ry}" width="${r2(cw)}" height="${ch}" rx="4" fill="var(--muted)" opacity="0.5" stroke="var(--border)"/>`,
        );
        return;
      }
      if (isDiverging) {
        const d = divergingLevel(v, maxAbs);
        const absD = Math.abs(d);
        const col = d < 0 ? "#f43f5e" : d > 0 ? "#3b82f6" : "var(--muted)";
        const op = absD === 0 ? 0.5 : 0.15 + absD * 0.85;
        const strong = absD >= 0.6;
        const tip = tipAttrs(spec.labels[ci] ?? "", s.name, printed(v, spec.unit), col);
        parts.push(
          `<rect x="${r2(cx)}" y="${ry}" width="${r2(cw)}" height="${ch}" rx="4" fill="${col}" fill-opacity="${r2(op)}" stroke="var(--border)" stroke-width="0.75"${tip}/>`,
        );
        if (spec.showValues) {
          parts.push(
            `<text x="${r2(cx + cw / 2)}" y="${r2(ry + ch / 2 + 3.5)}" text-anchor="middle" font-size="10.5" fill="${strong ? "#ffffff" : "var(--foreground)"}">${esc(formatNumber(v))}</text>`,
          );
        }
      } else {
        const level = heatLevel(v, maxVal, 5);
        const strong = level >= 4;
        const tip = tipAttrs(spec.labels[ci] ?? "", s.name, printed(v, spec.unit), "var(--primary)");
        parts.push(
          `<rect x="${r2(cx)}" y="${ry}" width="${r2(cw)}" height="${ch}" rx="4" fill="${level === 0 ? "var(--muted)" : "var(--primary)"}" fill-opacity="${level === 0 ? 0.6 : HEAT_FILLS[level - 1]}" stroke="var(--border)" stroke-width="0.75"${tip}/>`,
        );
        if (spec.showValues) {
          parts.push(
            `<text x="${r2(cx + cw / 2)}" y="${r2(ry + ch / 2 + 3.5)}" text-anchor="middle" font-size="10.5" fill="${strong ? "var(--primary-foreground)" : "var(--foreground)"}">${esc(formatNumber(v))}</text>`,
          );
        }
      }
    });
  });
  // Color scale legend under the grid.
  const legendY = headerH + rows * (ch + gap) + 20;
  if (isDiverging) {
    parts.push(
      `<text x="${nameW - 6}" y="${legendY + 4}" text-anchor="end" font-size="10" fill="var(--muted-foreground)">−${esc(formatNumber(maxAbs))}</text>`,
    );
    const stops: readonly [string, number][] = [
      ["#f43f5e", 0.95],
      ["#f43f5e", 0.5],
      ["var(--muted)", 0.6],
      ["#3b82f6", 0.5],
      ["#3b82f6", 0.95],
    ];
    stops.forEach(([col, op], i) => {
      parts.push(
        `<rect x="${r2(nameW + i * 26)}" y="${legendY - 5}" width="22" height="10" rx="2" fill="${col}" fill-opacity="${op}"/>`,
      );
    });
    parts.push(
      `<text x="${r2(nameW + stops.length * 26 + 8)}" y="${legendY + 4}" text-anchor="start" font-size="10" fill="var(--muted-foreground)">+${esc(formatNumber(maxAbs))}${spec.unit ? ` ${esc(spec.unit)}` : ""}</text>`,
    );
  } else {
    parts.push(`<text x="${nameW - 6}" y="${legendY + 4}" text-anchor="end" font-size="10" fill="var(--muted-foreground)">0</text>`);
    HEAT_FILLS.forEach((op, i) => {
      parts.push(
        `<rect x="${r2(nameW + i * 26)}" y="${legendY - 5}" width="22" height="10" rx="2" fill="var(--primary)" fill-opacity="${op}"/>`,
      );
    });
    parts.push(
      `<text x="${r2(nameW + HEAT_FILLS.length * 26 + 8)}" y="${legendY + 4}" text-anchor="start" font-size="10" fill="var(--muted-foreground)">${esc(formatNumber(maxVal))}${spec.unit ? ` ${esc(spec.unit)}` : ""}</text>`,
    );
  }
  if (spec.xLabel !== null) {
    parts.push(
      `<text x="${r2(nameW + (cols * (cw + gap)) / 2)}" y="${H - 4}" text-anchor="middle" font-size="10.5" fill="var(--muted-foreground)">${esc(spec.xLabel.slice(0, 60))}</text>`,
    );
  }
  return svg(parts.join(""), width, H, spec.title);
}

// ---------------------------------------------------------------------------

function seriesLegend(series: readonly ChartSeriesSpec[], forceShow?: boolean): string {
  if (forceShow === false) return "";
  if (forceShow !== true && series.length < 2) return "";
  const chips = series
    .map((s, i) => {
      const col = seriesColor(series, i);
      const dash = seriesDash(s);
      const swatch = dash
        ? `<span class="line-swatch" style="border-top-color:${col};opacity:${opacityOf(i)}"></span>`
        : `<span class="dot" style="background:${col};opacity:${opacityOf(i)}"></span>`;
      return `<button type="button" class="chip" data-toggle-series="${i}" aria-pressed="true" title="Click to toggle, double-click to isolate">${swatch}${esc(s.name)}</button>`;
    })
    .join("");
  return `<div class="g-legend">${chips}</div>`;
}

function pieLegend(spec: ChartSpecInfo): string {
  if (spec.showLegend === false) return "";
  const slices: readonly Slice[] = pieSlices(spec.labels, spec.series[0]?.values ?? [], 8);
  if (slices.length === 0) return "";
  const shares = percentages(slices.map((s) => s.value));
  const chips = slices
    .map((slice, i) => {
      const share = shares[i] ?? 0;
      const detail = spec.showValues
        ? `${esc(printed(slice.value, spec.unit))} (${share}%)`
        : `${share}%`;
      return `<span class="chip"><span class="dot" style="background:${sliceColor(i)};opacity:${opacityOf(i)}"></span>${esc(slice.label)} · ${detail}</span>`;
    })
    .join("");
  return `<div class="g-legend">${chips}</div>`;
}

/** One chart, drawn as SVG in the sandboxed iframe on web/desktop. */
export function buildChartHtml(spec: ChartSpecInfo): string {
  let body = "";
  let extraHtml = "";
  if (spec.type === "pie") {
    body = pieSvg(spec);
  } else if (spec.type === "funnel") {
    body = funnelSvg(spec);
  } else if (spec.type === "radar") {
    body = radarSvg(spec);
  } else if (spec.type === "heatmap") {
    body = heatmapSvg(spec);
  } else {
    const res = axisSvg(spec);
    body = res.svgMarkup;
    extraHtml = res.extraHtml;
  }
  const legend =
    spec.type === "pie"
      ? pieLegend(spec)
      : spec.type === "funnel" ||
          spec.type === "heatmap" ||
          spec.type === "histogram" ||
          spec.type === "waterfall" ||
          spec.type === "hexbin"
        ? ""
        : seriesLegend(spec.series, spec.showLegend);
  // The title sits in HTML above the plot so it wraps and stays legible; the SVG keeps the same height.
  const title = spec.title === null ? "" : `<div class="g-title">${esc(spec.title)}</div>`;
  const needsScript = spec.tooltip !== false || legend.includes("data-toggle-series");
  const tooltip =
    spec.tooltip === false
      ? needsScript
        ? `<script>${TOOLTIP_SCRIPT}</script>`
        : ""
      : `<div class="g-tip" id="g-tip" aria-hidden="true"></div><script>${TOOLTIP_SCRIPT}</script>`;
  return `<div class="g-chart"><style>${CHART_CSS}</style>${title}${body}${legend}${extraHtml}${tooltip}</div>`;
}

/**
 * Extracts a standalone SVG string for download/PNG export, substituting CSS
 * `var(--...)` references with concrete color values from `vars`.
 */
export function buildStandaloneChartSvg(spec: ChartSpecInfo, vars: Readonly<Record<string, string>> = {}): string {
  const html = buildChartHtml({ ...spec, tooltip: false });
  const match = html.match(/<svg[\s\S]*?<\/svg>/);
  if (!match) return "";
  const defaults: Record<string, string> = {
    "--foreground": "#111827",
    "--muted-foreground": "#6b7280",
    "--background": "#ffffff",
    "--card": "#ffffff",
    "--border": "#e5e7eb",
    "--muted": "#f3f4f6",
    "--primary": "#3b82f6",
    "--primary-foreground": "#ffffff",
    "--success": "#10b981",
    "--warning": "#f59e0b",
    "--destructive": "#ef4444",
    ...vars,
  };
  let svgStr = match[0].replace(/var\((--[a-z0-9-]+)\)/gi, (_, name: string) => defaults[name] ?? "#6b7280");
  if (!svgStr.includes('xmlns="http://www.w3.org/2000/svg"')) {
    svgStr = svgStr.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ');
  }
  return svgStr;
}
