import type {
  BusinessDay,
  CandlestickData,
  LineData,
  Time,
} from "lightweight-charts";
import { resolvePriceScaleId, type AxisBinding } from "@/lib/chart/chartLayers";
import {
  computeKlineRangeStats,
  type KlineRangeStatsResult,
} from "@/lib/chart/klineRangeStats";
import {
  computeAllLayerRangeStats,
  type LayerRangeSeriesInput,
  type LayerRangeStatsResult,
} from "@/lib/chart/layerRangeStats";
import type { RangeStatWireSegment } from "@/lib/klinePageSyncChannel";
import { randomUUID } from "@/lib/randomId";

/** 十字光标当前柱 OHLCV（图内浮动框） */
export type CrosshairOhlcv = {
  timeLabel: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** 相对图宽的横坐标，用于决定浮窗靠左/靠右避让光标 */
  cursorX: number;
  /** 叠加层在该时间点的值 */
  layers?: { label: string; color: string; value: number | null }[];
};

/** 与 lightweight-charts 内部 MIN_PANE_HEIGHT 一致 */
export const MIN_PANE_PX = 30;

/** 多区间统计：每条区间独立颜色（竖线与弹窗标题同色） */
export const RANGE_PALETTE = [
  "#f59e0b",
  "#22d3ee",
  "#a78bfa",
  "#fb7185",
  "#84cc16",
  "#fb923c",
];

export type RangeStatEntry = {
  id: string;
  color: string;
  i0: number;
  i1: number;
  stats: KlineRangeStatsResult;
  /** 叠加资产 / 运算层在同区间内的统计 */
  layerStats: LayerRangeStatsResult[];
};

/**
 * 将 lightweight-charts 横轴 `Time`（UTCTimestamp / BusinessDay / ISO 串）统一为 Unix 秒。
 * 日/周 K 的 `getVisibleRange().from` 常为 BusinessDay，若用 `typeof === "number"` 判断会永远为 false，导致向左预取历史从不触发。
 */
function isBusinessDayTime(t: Time): t is BusinessDay {
  return (
    typeof t === "object" &&
    t !== null &&
    "year" in t &&
    "month" in t &&
    "day" in t &&
    typeof t.year === "number" &&
    typeof t.month === "number" &&
    typeof t.day === "number"
  );
}

export function horzTimeToUnixSec(t: Time): number | null {
  if (typeof t === "number" && Number.isFinite(t)) return t;
  if (typeof t === "string") {
    const ms = Date.parse(t);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  }
  if (isBusinessDayTime(t)) {
    return Math.floor(Date.UTC(t.year, t.month - 1, t.day) / 1000);
  }
  return null;
}

/** Layer 绑到哪个 pane / priceScale */
export function resolveLayerPlacement(
  axis: AxisBinding,
  sub1Visible: boolean,
  sub2Visible: boolean,
): { paneIndex: number; priceScaleId: string } {
  if (axis.mode === "pane") {
    if (axis.paneSlot === "sub1" && sub1Visible) {
      return { paneIndex: 1, priceScaleId: "right" };
    }
    if (axis.paneSlot === "sub2" && sub2Visible) {
      return { paneIndex: sub1Visible ? 2 : 1, priceScaleId: "right" };
    }
    return {
      paneIndex: 0,
      priceScaleId: resolvePriceScaleId({
        mode: "scale",
        scaleId: `pane_fb_${axis.paneSlot}`,
      }),
    };
  }
  return { paneIndex: 0, priceScaleId: resolvePriceScaleId(axis) };
}

export function valueAtTime(points: LineData[], time: Time): number | null {
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i]!;
    if (p.time === time) return p.value;
    if (typeof p.time === "number" && typeof time === "number" && p.time < time) {
      return p.value;
    }
  }
  return null;
}

/** 十字光标 / 时间轴统一日期：YYYY/MM/DD（UTC 日历日） */
export function formatYyyyMmDdUtc(sec: number): string {
  const d = new Date(sec * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}/${m}/${day}`;
}

export function formatBarTimeLabel(
  t: Time,
  intervalRaw: string,
  intradayOffsetSec = 0,
): string {
  const sec = horzTimeToUnixSec(t);
  if (sec == null) return String(t);
  const iv = intervalRaw;
  if (iv === "15m" || iv === "1h" || iv === "4h") {
    const localSec = sec + intradayOffsetSec;
    const d = new Date(localSec * 1000);
    const h = String(d.getUTCHours()).padStart(2, "0");
    const mi = String(d.getUTCMinutes()).padStart(2, "0");
    return `${formatYyyyMmDdUtc(localSec)} ${h}:${mi}`;
  }
  return formatYyyyMmDdUtc(sec);
}

export function chartTimeFormatter(t: Time): string {
  const sec = horzTimeToUnixSec(t);
  if (sec == null) return "";
  return formatYyyyMmDdUtc(sec);
}

export function fmtPriceCompact(x: number): string {
  if (!Number.isFinite(x)) return "—";
  const a = Math.abs(x);
  if (a >= 1000) return x.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  if (a >= 1) return x.toLocaleString("zh-CN", { maximumFractionDigits: 4 });
  return x.toLocaleString("zh-CN", { maximumFractionDigits: 6 });
}

export function fmtVolumeZh(v: number): string {
  if (!Number.isFinite(v) || v < 0) return "—";
  if (v >= 1e8) return `${(v / 1e8).toFixed(2)} 亿`;
  if (v >= 1e4) return `${(v / 1e4).toFixed(2)} 万`;
  return v.toLocaleString("zh-CN", { maximumFractionDigits: 0 });
}

export function derivedToLayerRangeInputs(
  derived: { label: string; color: string; points: { time: unknown; value: number }[] }[],
): LayerRangeSeriesInput[] {
  return derived.map((d) => ({
    label: d.label,
    color: d.color,
    points: d.points
      .map((p) => {
        const time =
          typeof p.time === "number"
            ? p.time
            : typeof p.time === "string"
              ? Math.floor(Date.parse(p.time) / 1000)
              : NaN;
        return { time, value: p.value };
      })
      .filter((p) => Number.isFinite(p.time) && Number.isFinite(p.value)),
  }));
}

export function candlesToTimedBars(candles: CandlestickData[]): { time: number }[] {
  const out: { time: number }[] = [];
  for (const c of candles) {
    const t =
      typeof c.time === "number"
        ? c.time
        : typeof c.time === "string"
          ? Math.floor(Date.parse(c.time) / 1000)
          : null;
    out.push({ time: t != null && Number.isFinite(t) ? t : Number.NaN });
  }
  return out;
}

export function buildRangeStatEntry(
  candles: CandlestickData[],
  volumes: number[],
  i0: number,
  i1: number,
  interval: string,
  color: string,
  layerInputs: LayerRangeSeriesInput[],
  id?: string,
): RangeStatEntry | null {
  const stats = computeKlineRangeStats(candles, volumes, i0, i1, interval);
  if (!stats) return null;
  return {
    id: id ?? randomUUID(),
    color,
    i0,
    i1,
    stats,
    layerStats: computeAllLayerRangeStats(
      candlesToTimedBars(candles),
      i0,
      i1,
      layerInputs,
    ),
  };
}

export function nearestBarIndexForTime(
  candles: CandlestickData[],
  targetTime: number,
): number {
  if (!candles.length) return 0;
  let bestI = 0;
  let bestD = Infinity;
  for (let i = 0; i < candles.length; i++) {
    const tt = candles[i].time as number;
    const d = Math.abs(tt - targetTime);
    if (d < bestD) {
      bestD = d;
      bestI = i;
    }
  }
  return bestI;
}

export function mapTimePairToBarIndices(
  candles: CandlestickData[],
  fromTime: number,
  toTime: number,
): { i0: number; i1: number } | null {
  if (!candles.length) return null;
  let f = fromTime;
  let t = toTime;
  if (f > t) [f, t] = [t, f];
  let i0 = nearestBarIndexForTime(candles, f);
  let i1 = nearestBarIndexForTime(candles, t);
  if (i0 > i1) [i0, i1] = [i1, i0];
  return { i0, i1 };
}

export function serializeRangeEntriesToWire(
  entries: RangeStatEntry[],
  candles: CandlestickData[],
): RangeStatWireSegment[] {
  const out: RangeStatWireSegment[] = [];
  for (const r of entries) {
    const t0 = candles[r.i0]?.time;
    const t1 = candles[r.i1]?.time;
    if (typeof t0 !== "number" || typeof t1 !== "number") continue;
    out.push({ color: r.color, fromTime: t0, toTime: t1 });
  }
  return out;
}

export function wireSpecsToRangeEntries(
  specs: RangeStatWireSegment[],
  candles: CandlestickData[],
  volumes: number[],
  interval: string,
  layerInputs: LayerRangeSeriesInput[] = [],
): RangeStatEntry[] {
  const out: RangeStatEntry[] = [];
  for (const s of specs) {
    const m = mapTimePairToBarIndices(candles, s.fromTime, s.toTime);
    if (!m) continue;
    const entry = buildRangeStatEntry(
      candles,
      volumes,
      m.i0,
      m.i1,
      interval,
      s.color,
      layerInputs,
    );
    if (!entry) continue;
    out.push(entry);
  }
  return out;
}

export function rangePanelTitle(index: number): string {
  return index === 0 ? "区间统计" : `区间统计${index + 1}`;
}
