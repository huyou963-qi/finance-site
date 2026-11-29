import type { CandlestickData, IChartApi, Time } from "lightweight-charts";

export function horzTimeToUnixSec(t: Time): number | null {
  if (typeof t === "number" && Number.isFinite(t)) return t;
  if (typeof t === "string") {
    const ms = Date.parse(t);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  }
  if (typeof t === "object") {
    return Math.floor(Date.UTC(t.year, t.month - 1, t.day) / 1000);
  }
  return null;
}

/** 当前屏幕可见 K 线区间内的最高/最低柱 */
export type VisibleRangeExtrema = {
  high: { time: CandlestickData["time"]; price: number };
  low: { time: CandlestickData["time"]; price: number };
};

function visibleBarIndexBounds(
  candles: CandlestickData[],
  chart: IChartApi,
): { i0: number; i1: number } | null {
  const n = candles.length;
  if (!n) return null;

  // Logical indices belong to the union of all series' dates, not candles[].
  // Overlay assets can start earlier or trade on dates absent from the main asset.
  const vr = chart.timeScale().getVisibleRange();
  if (!vr) return null;
  const fromSec = horzTimeToUnixSec(vr.from);
  const toSec = horzTimeToUnixSec(vr.to);
  if (fromSec == null || toSec == null) return null;
  const lo = Math.min(fromSec, toSec);
  const hi = Math.max(fromSec, toSec);
  let i0 = n;
  let i1 = -1;
  for (let i = 0; i < n; i++) {
    const ts = horzTimeToUnixSec(candles[i]!.time as Time);
    if (ts == null) continue;
    if (ts < lo || ts > hi) continue;
    if (i < i0) i0 = i;
    if (i > i1) i1 = i;
  }
  if (i1 < i0) return null;
  return { i0, i1 };
}

/** 在可见时间/逻辑区间内找最高价柱与最低价柱（含端点） */
export function computeVisibleRangeExtrema(
  candles: CandlestickData[],
  chart: IChartApi,
): VisibleRangeExtrema | null {
  const bounds = visibleBarIndexBounds(candles, chart);
  if (!bounds) return null;
  const { i0, i1 } = bounds;
  let highIdx = i0;
  let lowIdx = i0;
  for (let i = i0; i <= i1; i++) {
    const c = candles[i]!;
    if (c.high > candles[highIdx]!.high) highIdx = i;
    if (c.low < candles[lowIdx]!.low) lowIdx = i;
  }
  return {
    high: { time: candles[highIdx]!.time, price: candles[highIdx]!.high },
    low: { time: candles[lowIdx]!.time, price: candles[lowIdx]!.low },
  };
}

export type KlineRangeStatsResult = {
  startLabel: string;
  endLabel: string;
  count: number;
  maxHigh: number;
  minLow: number;
  firstOpen: number;
  lastClose: number;
  /** (lastClose - firstOpen) / firstOpen * 100 */
  changePct: number;
  /** (maxHigh - minLow) / minLow * 100 */
  amplitudePct: number;
  upBars: number;
  downBars: number;
  flatBars: number;
  totalVolume: number | null;
};

function formatStatTime(t: CandlestickData["time"], intervalRaw: string): string {
  const tt = t;
  if (typeof tt !== "number") return String(tt);
  const d = new Date(tt * 1000);
  if (intervalRaw === "15m" || intervalRaw === "1h" || intervalRaw === "4h") {
    return d.toLocaleString("zh-CN", { hour12: false });
  }
  return d.toLocaleDateString("zh-CN");
}

/** 将容器坐标映射到主 K 线下标。叠加序列的全局 logical 下标不等于主 K 线下标。 */
export function rangeBarIndexAtPixel(
  chart: IChartApi,
  candles: CandlestickData[],
  containerX: number,
  rounding: "floor" | "ceil" | "nearest" = "nearest",
): number | null {
  if (!candles.length || !Number.isFinite(containerX)) return null;
  const scale = chart.timeScale();
  const x = containerX - chart.priceScale("left").width();
  let lo = 0;
  let hi = candles.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const px = scale.timeToCoordinate(candles[mid].time);
    if (px === null) return null;
    if (px < x) lo = mid + 1;
    else hi = mid;
  }
  const rightX = scale.timeToCoordinate(candles[lo].time);
  if (rightX === null) return null;
  if (lo === 0 || rightX <= x || rounding === "ceil") return lo;
  if (rounding === "floor") return lo - 1;
  const leftX = scale.timeToCoordinate(candles[lo - 1].time);
  if (leftX === null) return null;
  return x - leftX < rightX - x ? lo - 1 : lo;
}

/** 用于主图上的半透明选区，返回相对 chart 容器左缘的坐标（含左价格轴宽度）。 */
export function computeRangeOverlayPx(
  chart: IChartApi,
  candles: CandlestickData[],
  i0: number,
  i1: number,
): { left: number; width: number } | null {
  if (!candles.length || i0 < 0 || i1 < 0 || i0 > i1 || i1 >= candles.length) {
    return null;
  }
  const t0 = candles[i0].time;
  const t1 = candles[i1].time;
  const x0 = chart.timeScale().timeToCoordinate(t0);
  const x1 = chart.timeScale().timeToCoordinate(t1);
  if (x0 === null || x1 === null) return null;
  // 相邻主 K 线之间可能有仅叠加资产交易的时点，不能用两根主 K 线的距离当柱宽。
  const half = chart.timeScale().options().barSpacing / 2;
  const offset = chart.priceScale("left").width();
  const left = offset + Math.min(x0, x1) - half;
  const right = offset + Math.max(x0, x1) + half;
  return { left, width: Math.max(4, right - left) };
}

export function computeKlineRangeStats(
  candles: CandlestickData[],
  volumes: number[],
  i0: number,
  i1: number,
  interval: string,
): KlineRangeStatsResult | null {
  const n = candles.length;
  if (!n || i0 < 0 || i1 < 0 || i0 > i1 || i1 >= n) return null;
  const slice = candles.slice(i0, i1 + 1);
  const volSlice =
    volumes.length === candles.length
      ? volumes.slice(i0, i1 + 1)
      : [];

  let maxHigh = -Infinity;
  let minLow = Infinity;
  let upBars = 0;
  let downBars = 0;
  let flatBars = 0;
  let totalVolume: number | null = volSlice.length === slice.length ? 0 : null;

  for (let k = 0; k < slice.length; k++) {
    const c = slice[k];
    maxHigh = Math.max(maxHigh, c.high);
    minLow = Math.min(minLow, c.low);
    if (c.close > c.open) upBars++;
    else if (c.close < c.open) downBars++;
    else flatBars++;
    if (totalVolume !== null) totalVolume = Number.isFinite(volSlice[k]) ? totalVolume + volSlice[k]! : null;
  }

  const firstOpen = slice[0].open;
  const lastClose = slice[slice.length - 1].close;
  const changePct =
    firstOpen !== 0 ? ((lastClose - firstOpen) / firstOpen) * 100 : 0;
  const amplitudePct =
    minLow !== 0 ? ((maxHigh - minLow) / minLow) * 100 : 0;

  return {
    startLabel: formatStatTime(slice[0].time, interval),
    endLabel: formatStatTime(slice[slice.length - 1].time, interval),
    count: slice.length,
    maxHigh,
    minLow,
    firstOpen,
    lastClose,
    changePct,
    amplitudePct,
    upBars,
    downBars,
    flatBars,
    totalVolume,
  };
}
