import type { CandlestickData } from "lightweight-charts";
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
import type { Tr } from "@/i18n/text";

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

export function candlesToTimedBars(
  candles: CandlestickData[],
): { time: number }[] {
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

export function rangePanelTitle(index: number, tr: Tr): string {
  return index === 0 ? tr("区间统计") : tr("区间统计{n}", { n: index + 1 });
}
