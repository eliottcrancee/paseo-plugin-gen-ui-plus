// Pure chart arithmetic: stacking, pie slicing, rounding, scales and the
// geometry of the radial and grid charts. No DOM, so the numbers a chart
// draws are testable without rendering it.
import { formatNumber } from "./values";

/** One series' piece of a stacked column, in data units. */
export interface Segment {
  from: number;
  to: number;
  /** The outermost non-empty piece on its side of zero: the one with rounded corners. */
  outer: boolean;
}

/**
 * Diverging stack per label: positive values pile up from zero, negative ones
 * pile down from it, in series order. A missing value stays a gap (null) and
 * leaves the stack under the next series unchanged.
 */
export function stackSeries(series: readonly (readonly (number | null)[])[]): (Segment | null)[][] {
  const count = Math.max(0, ...series.map((values) => values.length));
  const stacked = series.map(() => Array.from<Segment | null>({ length: count }).fill(null));
  for (let index = 0; index < count; index++) {
    let up = 0;
    let down = 0;
    let lastUp: Segment | null = null;
    let lastDown: Segment | null = null;
    for (let seriesIndex = 0; seriesIndex < series.length; seriesIndex++) {
      const value = series[seriesIndex]![index] ?? null;
      if (value === null || !Number.isFinite(value)) continue;
      const segment: Segment =
        value >= 0 ? { from: up, to: (up += value), outer: false } : { from: down, to: (down += value), outer: false };
      stacked[seriesIndex]![index] = segment;
      if (value > 0) lastUp = segment;
      if (value < 0) lastDown = segment;
    }
    if (lastUp !== null) lastUp.outer = true;
    if (lastDown !== null) lastDown.outer = true;
  }
  return stacked;
}

export interface Slice {
  label: string;
  value: number;
  /** Position in the source data; -1 for the folded "Other" slice. */
  source: number;
}

/**
 * Pie slices in data order. Only positive finite values count; past `max`
 * slices the largest `max - 1` stay and the rest fold into a trailing "Other".
 */
export function pieSlices(labels: readonly string[], values: readonly (number | null)[], max = 8): Slice[] {
  const slices = values.flatMap((value, source) =>
    value !== null && Number.isFinite(value) && value > 0
      ? [{ label: labels[source] || `Item ${source + 1}`, value, source }]
      : [],
  );
  if (slices.length <= max) return slices;
  const kept = new Set(
    [...slices]
      .sort((a, b) => b.value - a.value || a.source - b.source)
      .slice(0, Math.max(0, max - 1))
      .map((slice) => slice.source),
  );
  const other = slices.reduce((sum, slice) => (kept.has(slice.source) ? sum : sum + slice.value), 0);
  return [...slices.filter((slice) => kept.has(slice.source)), { label: "Other", value: other, source: -1 }];
}

/**
 * Whole percentages of the total that always add up to 100 (largest
 * remainder): the shares that lost the most to rounding down get the spare points.
 */
export function percentages(values: readonly number[]): number[] {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (!(total > 0) || !Number.isFinite(total)) return values.map(() => 0);
  const exact = values.map((value) => (value / total) * 100);
  const whole = exact.map(Math.floor);
  const spare = 100 - whole.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((share, index) => ({ index, remainder: share - whole[index]! }))
    .sort((a, b) => b.remainder - a.remainder || values[b.index]! - values[a.index]! || a.index - b.index);
  for (let k = 0; k < spare; k++) whole[order[k % order.length]!.index]! += 1;
  return whole;
}

/** "Trend from 12 to 18, up 50%": what a sparkline shows, for screen readers. */
export function trendLabel(values: readonly number[]): string {
  if (values.length < 2) return "No trend";
  const first = values[0]!;
  const last = values[values.length - 1]!;
  const base = `Trend from ${formatNumber(first)} to ${formatNumber(last)}`;
  if (first === last) return `${base}, flat`;
  const direction = last > first ? "up" : "down";
  if (first === 0) return `${base}, ${direction}`;
  return `${base}, ${direction} ${formatNumber(Math.round(Math.abs((last - first) / first) * 100))}%`;
}

/** 1, 2, 2.5 or 5 × 10^k nearest above `value` (> 0): a step people can read. */
export function niceStep(value: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const factor of [1, 2, 2.5, 5]) {
    if (factor * magnitude >= value) return factor * magnitude;
  }
  return 10 * magnitude;
}

/** An axis: readable bounds and the ticks between them, both ends included. */
export interface Scale {
  readonly min: number;
  readonly max: number;
  readonly ticks: readonly number[];
  readonly log?: boolean;
}

/**
 * A scale covering `low`..`high` in about `count` readable steps. `zero`
 * keeps zero in range (bars, radii); a single value gets one step around it.
 */
export function niceScale(low: number, high: number, count = 4, zero = false): Scale {
  const from = zero ? Math.min(low, 0) : low;
  const to = zero ? Math.max(high, 0) : high;
  const step = niceStep((to - from || Math.abs(to) || 1) / count);
  const min = Math.floor(from / step) * step;
  let max = Math.ceil(to / step) * step;
  if (max === min) max = min + step;
  const ticks = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) =>
    // Rounded, so 0.1-steps read 0.3 rather than 0.30000000000000004.
    Number((min + i * step).toPrecision(12)),
  );
  return { min: ticks[0]!, max: ticks[ticks.length - 1]!, ticks };
}

/** Logarithmic base-10 scale for positive values. */
export function niceLogScale(low: number, high: number): Scale {
  const safeLow = low > 0 && Number.isFinite(low) ? low : 1;
  const safeHigh = high > safeLow && Number.isFinite(high) ? high : safeLow * 10;
  const minExp = Math.floor(Math.log10(safeLow));
  let maxExp = Math.ceil(Math.log10(safeHigh));
  if (maxExp <= minExp) maxExp = minExp + 1;
  const decades = maxExp - minExp;
  const ticks: number[] = [];
  for (let exp = minExp; exp <= maxExp; exp++) {
    const base = Number((10 ** exp).toPrecision(12));
    ticks.push(base);
    if (decades <= 2 && exp < maxExp) {
      ticks.push(Number((2 * 10 ** exp).toPrecision(12)));
      ticks.push(Number((5 * 10 ** exp).toPrecision(12)));
    }
  }
  return { min: ticks[0]!, max: ticks[ticks.length - 1]!, ticks, log: true };
}

/** Scale supporting manual min/max bounds and optional logarithmic scaling. */
export function buildAxisScale(
  values: readonly number[],
  opts: { zero?: boolean; log?: boolean; min?: number; max?: number; count?: number } = {},
): Scale {
  const finite = values.filter((v) => Number.isFinite(v) && (!opts.log || v > 0));
  if (opts.log) {
    const dataLow = finite.length > 0 ? Math.min(...finite) : 1;
    const dataHigh = finite.length > 0 ? Math.max(...finite) : 100;
    const low = opts.min !== undefined && opts.min > 0 ? opts.min : dataLow;
    const high = opts.max !== undefined && opts.max > low ? opts.max : Math.max(dataHigh, low * 10);
    return niceLogScale(low, high);
  }
  const dataLow = finite.length > 0 ? Math.min(...finite) : 0;
  const dataHigh = finite.length > 0 ? Math.max(...finite) : 1;
  const low = opts.min !== undefined && Number.isFinite(opts.min) ? opts.min : dataLow;
  const high = opts.max !== undefined && Number.isFinite(opts.max) ? opts.max : dataHigh;
  const zero = opts.zero === true && opts.min === undefined && opts.max === undefined;
  const scale = niceScale(Math.min(low, high), Math.max(low, high), opts.count ?? 4, zero);
  if (opts.min === undefined && opts.max === undefined) return scale;
  const min = opts.min !== undefined && Number.isFinite(opts.min) ? opts.min : scale.min;
  const max = opts.max !== undefined && Number.isFinite(opts.max) ? opts.max : scale.max;
  if (!(max > min)) return scale;
  const step = niceStep((max - min) / (opts.count ?? 4));
  const ticks: number[] = [Number(min.toPrecision(12))];
  const firstTick = Math.ceil(min / step) * step;
  for (let t = firstTick; t < max - step * 1e-6; t += step) {
    const clean = Number(t.toPrecision(12));
    if (clean > min + step * 0.15) ticks.push(clean);
  }
  if (ticks[ticks.length - 1] !== Number(max.toPrecision(12))) {
    ticks.push(Number(max.toPrecision(12)));
  }
  return { min, max, ticks };
}

/** Normalized [0..1] position of `v` along `scale` (linear or log). */
export function scaleRatio(v: number, scale: Scale): number {
  if (scale.log) {
    const safeMin = Math.max(1e-12, scale.min);
    const safeMax = Math.max(safeMin * 10, scale.max);
    const safeV = Math.max(safeMin, v);
    const denom = Math.log10(safeMax) - Math.log10(safeMin);
    return denom > 0 ? (Math.log10(safeV) - Math.log10(safeMin)) / denom : 0;
  }
  const denom = scale.max - scale.min;
  return denom !== 0 ? (v - scale.min) / denom : 0;
}

/** Smart tick thinning: returns indices to display so dense X labels never overlap. */
export function selectTickIndices(count: number, maxTicks: number): number[] {
  if (count <= 0) return [];
  const cap = Math.max(2, Math.floor(maxTicks));
  if (count <= cap) return Array.from({ length: count }, (_, i) => i);
  const step = Math.ceil((count - 1) / (cap - 1));
  const indices: number[] = [];
  for (let i = 0; i < count; i += step) indices.push(i);
  if (indices[indices.length - 1] !== count - 1) {
    if (indices.length > 1 && count - 1 - indices[indices.length - 1]! < step * 0.5) {
      indices[indices.length - 1] = count - 1;
    } else {
      indices.push(count - 1);
    }
  }
  return indices;
}

export interface HistogramBin {
  readonly start: number;
  readonly end: number;
  readonly count: number;
  readonly label: string;
}

/** Groups numeric values into evenly-spaced histogram bins. */
export function histogramBins(values: readonly (number | null)[], requestedBins?: number): HistogramBin[] {
  const nums = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (nums.length === 0) return [];
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const binCount =
    requestedBins !== undefined && Number.isFinite(requestedBins)
      ? Math.max(2, Math.min(30, Math.round(requestedBins)))
      : Math.max(4, Math.min(20, Math.ceil(Math.log2(nums.length) + 1)));
  if (max === min) {
    return [{ start: min, end: max, count: nums.length, label: formatNumber(min) }];
  }
  const width = (max - min) / binCount;
  const counts = Array.from<number>({ length: binCount }).fill(0);
  for (const v of nums) {
    const idx = Math.min(binCount - 1, Math.max(0, Math.floor((v - min) / width)));
    counts[idx]! += 1;
  }
  return counts.map((count, i) => {
    const start = min + i * width;
    const end = i === binCount - 1 ? max : min + (i + 1) * width;
    const sTxt = formatNumber(Number(start.toPrecision(3)));
    const eTxt = formatNumber(Number(end.toPrecision(3)));
    return { start, end, count, label: `${sTxt}–${eTxt}` };
  });
}

export interface BoxplotSummary {
  readonly min: number;
  readonly q1: number;
  readonly median: number;
  readonly q3: number;
  readonly max: number;
  readonly mean: number;
  readonly outliers: readonly number[];
  readonly count: number;
}

function quantile(sorted: readonly number[], p: number): number {
  const pos = (sorted.length - 1) * p;
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = sorted[base + 1];
  return next !== undefined ? sorted[base]! + rest * (next - sorted[base]!) : sorted[base]!;
}

/** Computes Tukey boxplot quartiles, 1.5*IQR whiskers, mean, and outliers. */
export function boxplotStats(values: readonly (number | null)[]): BoxplotSummary | null {
  const sorted = values
    .filter((v): v is number => v !== null && Number.isFinite(v))
    .sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const q1 = quantile(sorted, 0.25);
  const median = quantile(sorted, 0.5);
  const q3 = quantile(sorted, 0.75);
  const iqr = q3 - q1;
  const lowFence = q1 - 1.5 * iqr;
  const highFence = q3 + 1.5 * iqr;
  const inliers = sorted.filter((v) => v >= lowFence && v <= highFence);
  const outliers = sorted.filter((v) => v < lowFence || v > highFence);
  const mean = sorted.reduce((s, v) => s + v, 0) / sorted.length;
  return {
    min: inliers[0] ?? sorted[0]!,
    q1,
    median,
    q3,
    max: inliers[inliers.length - 1] ?? sorted[sorted.length - 1]!,
    mean,
    outliers,
    count: sorted.length,
  };
}

export interface WaterfallStep {
  readonly label: string;
  readonly value: number;
  readonly start: number;
  readonly end: number;
  readonly isTotal: boolean;
}

/** Cumulative bridge steps for waterfall charts. Labels starting with "Total"/"Net" anchor at 0. */
export function waterfallSteps(labels: readonly string[], values: readonly (number | null)[]): WaterfallStep[] {
  const steps: WaterfallStep[] = [];
  let running = 0;
  for (let i = 0; i < Math.max(labels.length, values.length); i++) {
    const v = values[i] ?? null;
    if (v === null || !Number.isFinite(v)) continue;
    const label = labels[i] || `Step ${i + 1}`;
    const isTotal = i > 0 && /^(total|net|subtotal|solde)\b/i.test(label.trim());
    if (isTotal) {
      steps.push({ label, value: v, start: 0, end: v, isTotal: true });
      running = v;
    } else {
      const start = running;
      const end = running + v;
      steps.push({ label, value: v, start, end, isTotal: false });
      running = end;
    }
  }
  return steps;
}

export interface LinearRegressionResult {
  readonly slope: number;
  readonly intercept: number;
  readonly r2: number;
}

/** Ordinary least squares linear regression + R^2. */
export function linearRegression(points: readonly { readonly x: number; readonly y: number }[]): LinearRegressionResult | null {
  if (points.length < 2) return null;
  const n = points.length;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
    sxx += p.x * p.x;
    sxy += p.x * p.y;
  }
  const denom = n * sxx - sx * sx;
  if (Math.abs(denom) < 1e-12) return null;
  const slope = (n * sxy - sx * sy) / denom;
  const intercept = (sy - slope * sx) / n;
  const meanY = sy / n;
  let ssTot = 0;
  let ssRes = 0;
  for (const p of points) {
    const pred = slope * p.x + intercept;
    ssTot += (p.y - meanY) ** 2;
    ssRes += (p.y - pred) ** 2;
  }
  const r2 = ssTot > 0 ? Math.max(0, 1 - ssRes / ssTot) : 1;
  return { slope, intercept, r2 };
}

/** Normalized signed intensity in [-1, 1] for diverging heatmaps. */
export function divergingLevel(value: number, maxAbs: number): number {
  if (!(maxAbs > 0) || !Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value / maxAbs));
}

export interface HexCell {
  /** Pixel center X inside plot frame. */
  readonly cx: number;
  /** Pixel center Y inside plot frame. */
  readonly cy: number;
  readonly count: number;
  readonly meanX: number;
  readonly meanY: number;
}

/**
 * 2D hexagonal binning in pixel space (like matplotlib `plt.hexbin`).
 * Points are mapped to pointy-top axial hex coordinates of radius `hexRadius` px.
 */
export function hexbinPoints(
  points: readonly { readonly px: number; readonly py: number; readonly x: number; readonly y: number }[],
  hexRadius: number,
): HexCell[] {
  if (points.length === 0 || !(hexRadius > 0)) return [];
  const r = hexRadius;
  const sqrt3 = Math.sqrt(3);
  const buckets = new Map<string, { q: number; s: number; count: number; sumX: number; sumY: number }>();

  for (const p of points) {
    // Convert pixel (px, py) to fractional pointy-top axial (q, r_ax)
    const fq = ((sqrt3 / 3) * p.px - (1 / 3) * p.py) / r;
    const fr = ((2 / 3) * p.py) / r;
    const fs = -fq - fr;
    // Cube rounding to nearest hex center
    let rq = Math.round(fq);
    let rr = Math.round(fr);
    const rs = Math.round(fs);
    const dq = Math.abs(rq - fq);
    const dr = Math.abs(rr - fr);
    const ds = Math.abs(rs - fs);
    if (dq > dr && dq > ds) {
      rq = -rr - rs;
    } else if (dr > ds) {
      rr = -rq - rs;
    }
    const key = `${rq},${rr}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.count += 1;
      existing.sumX += p.x;
      existing.sumY += p.y;
    } else {
      buckets.set(key, { q: rq, s: rr, count: 1, sumX: p.x, sumY: p.y });
    }
  }

  const cells: HexCell[] = [];
  for (const b of buckets.values()) {
    const cx = r * sqrt3 * (b.q + b.s / 2);
    const cy = r * 1.5 * b.s;
    cells.push({
      cx,
      cy,
      count: b.count,
      meanX: b.sumX / b.count,
      meanY: b.sumY / b.count,
    });
  }
  return cells;
}

export interface PredictionMetrics {
  readonly r2: number;
  readonly rmse: number;
  readonly mae: number;
  readonly nRmse: number | null;
  readonly nMae: number | null;
  readonly bias: number;
}

/**
 * Computes ML prediction metrics for y_true (x) vs y_pred (y):
 * R², RMSE, MAE, nRMSE (= RMSE / std(x)), nMAE (= MAE / std(x)), and mean bias (mean(y - x)).
 */
export function predictionMetrics(points: readonly { readonly x: number; readonly y: number }[]): PredictionMetrics | null {
  if (points.length === 0) return null;
  const n = points.length;
  let sumX = 0;
  let sqErr = 0;
  let absErr = 0;
  let sumBias = 0;
  for (const p of points) {
    sumX += p.x;
    const err = p.y - p.x;
    sqErr += err * err;
    absErr += Math.abs(err);
    sumBias += err;
  }
  const meanX = sumX / n;
  let ssTot = 0;
  for (const p of points) {
    ssTot += (p.x - meanX) ** 2;
  }
  const rmse = Math.sqrt(sqErr / n);
  const mae = absErr / n;
  const stdX = Math.sqrt(ssTot / n);
  const r2 = ssTot > 0 ? 1 - sqErr / ssTot : 1;
  return {
    r2,
    rmse,
    mae,
    nRmse: stdX > 1e-12 ? rmse / stdX : null,
    nMae: stdX > 1e-12 ? mae / stdX : null,
    bias: sumBias / n,
  };
}

const VIRIDIS_STOPS: readonly (readonly [number, number, number])[] = [
  [68, 1, 84],     // #440154
  [72, 36, 117],   // #482475
  [65, 68, 135],   // #414487
  [53, 95, 141],   // #355f8d
  [42, 120, 142],  // #2a788e
  [33, 145, 140],  // #21918c
  [34, 168, 132],  // #22a884
  [68, 191, 112],  // #44bf70
  [122, 209, 81],  // #7ad151
  [189, 223, 38],  // #bddf26
  [253, 231, 37],  // #fde725
];

/** Perceptually uniform matplotlib Viridis colormap for t in [0, 1]. */
export function viridisColor(t: number): string {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  const pos = clamped * (VIRIDIS_STOPS.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(VIRIDIS_STOPS.length - 1, lo + 1);
  const f = pos - lo;
  const a = VIRIDIS_STOPS[lo]!;
  const b = VIRIDIS_STOPS[hi]!;
  const r = Math.round(a[0] + (b[0] - a[0]) * f);
  const g = Math.round(a[1] + (b[1] - a[1]) * f);
  const bl = Math.round(a[2] + (b[2] - a[2]) * f);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${bl.toString(16).padStart(2, "0")}`;
}

/** A number, or a string that is exactly one (`"2.5"`, `" 10 "`); else null. Scatter x values. */
export function numericValue(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || value.trim() === "") return null;
  const number = Number(value.trim());
  return Number.isFinite(number) ? number : null;
}

/** A ratio as a readable percentage: whole from 10%, one decimal below, `<0.1%` for slivers. */
export function formatShare(ratio: number): string {
  if (!Number.isFinite(ratio)) return "—";
  const percent = ratio * 100;
  if (percent === 0) return "0%";
  if (Math.abs(percent) < 0.1) return "<0.1%";
  return `${formatNumber(Number(percent.toFixed(Math.abs(percent) < 10 ? 1 : 0)))}%`;
}

export interface ScatterPoint {
  /** Position of its series. */
  readonly series: number;
  /** Position in `labels` (and in its series' values). */
  readonly index: number;
  readonly x: number;
  readonly y: number;
}

/** Every pair with both an x and a y, ordered by x, then series: the order keys step through. */
export function scatterPoints(
  xs: readonly (number | null)[],
  series: readonly (readonly (number | null)[])[],
): ScatterPoint[] {
  const points: ScatterPoint[] = [];
  series.forEach((values, seriesIndex) => {
    xs.forEach((x, index) => {
      const y = values[index] ?? null;
      if (x !== null && y !== null && Number.isFinite(x) && Number.isFinite(y)) {
        points.push({ series: seriesIndex, index, x, y });
      }
    });
  });
  return points.sort((a, b) => a.x - b.x || a.series - b.series || a.index - b.index);
}

/** The point closest to (`x`, `y`) within `radius`, or null when none is that close. */
export function nearestPoint(
  points: readonly (readonly [number, number])[],
  x: number,
  y: number,
  radius: number,
): number | null {
  let best: number | null = null;
  let bestDistance = radius * radius;
  points.forEach(([px, py], index) => {
    const distance = (px - x) ** 2 + (py - y) ** 2;
    if (distance <= bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });
  return best;
}

/** Where `ratio` (0 centre, 1 rim) lies on spoke `axis` of `count`: the first straight up, then clockwise. */
export function radarPoint(
  cx: number,
  cy: number,
  radius: number,
  axis: number,
  count: number,
  ratio: number,
): readonly [number, number] {
  const angle = (axis / count) * Math.PI * 2;
  return [cx + radius * ratio * Math.sin(angle), cy - radius * ratio * Math.cos(angle)];
}

export interface FunnelStage {
  readonly label: string;
  readonly value: number;
  /** Bar width as a share of the widest stage, 0 to 1. */
  readonly width: number;
  /** value / first stage's value; null when the first is not positive. */
  readonly ofFirst: number | null;
  /** value / previous stage's value; null for the first stage or after a non-positive one. */
  readonly ofPrevious: number | null;
}

/** Stages with a number, in order; a stage whose value has not arrived yet is left out. */
export function funnelStages(labels: readonly string[], values: readonly (number | null)[]): FunnelStage[] {
  const present = values.flatMap((value, index) =>
    value !== null && Number.isFinite(value) ? [{ label: labels[index] || `Stage ${index + 1}`, value }] : [],
  );
  const widest = Math.max(0, ...present.map((stage) => stage.value));
  const first = present[0]?.value ?? 0;
  return present.map((stage, index) => {
    const previous = index === 0 ? 0 : present[index - 1]!.value;
    return {
      ...stage,
      width: widest > 0 ? Math.max(0, stage.value) / widest : 0,
      ofFirst: first > 0 ? stage.value / first : null,
      ofPrevious: index > 0 && previous > 0 ? stage.value / previous : null,
    };
  });
}

/** Lowest and highest finite value, or null when there is none. */
export function valueRange(values: readonly (number | null)[]): { min: number; max: number } | null {
  const numbers = values.filter((value): value is number => value !== null && Number.isFinite(value));
  return numbers.length === 0 ? null : { min: Math.min(...numbers), max: Math.max(...numbers) };
}

/** Where `value` sits between `min` and `max`, 0 to 1; a flat range reads as full. */
export function intensity(value: number, min: number, max: number): number {
  if (!(max > min)) return 1;
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}

/** A count's shade, GitHub-style: 0 for nothing (zero or below), else 1..`levels` by its share of `max`. */
export function heatLevel(value: number, max: number, levels = 4): number {
  if (!(value > 0) || !(max > 0)) return 0;
  return Math.min(levels, Math.max(1, Math.ceil((value / max) * levels)));
}

/** A point on the upper half circle: ratio 0 at the left end, 1 at the right, through the top. */
export function dialPoint(cx: number, cy: number, radius: number, ratio: number): readonly [number, number] {
  const angle = Math.PI * (1 - ratio);
  return [cx + radius * Math.cos(angle), cy - radius * Math.sin(angle)];
}

/**
 * The cell an arrow key moves to in a `rows` × `cols` grid (Home/End: the
 * row's ends), clamped at the edges; null for any other key.
 */
export function stepGrid(
  key: string,
  row: number,
  col: number,
  rows: number,
  cols: number,
): readonly [number, number] | null {
  const clamp = (value: number, size: number) => Math.min(size - 1, Math.max(0, value));
  switch (key) {
    case "ArrowLeft":
      return [row, clamp(col - 1, cols)];
    case "ArrowRight":
      return [row, clamp(col + 1, cols)];
    case "ArrowUp":
      return [clamp(row - 1, rows), col];
    case "ArrowDown":
      return [clamp(row + 1, rows), col];
    case "Home":
      return [row, 0];
    case "End":
      return [row, cols - 1];
    default:
      return null;
  }
}
