/**
 * 「股票数据」行情、估值、趋势类单元格（纯函数）。口径不在这里实现：
 * - 复权：priceAdjustment.adjustDailyBars（不复权）/ adjClose（前复权，总收益口径）；
 * - 趋势与风险：factorCompute.computeTechnicalFactors（与月度因子快照同一函数）；
 * - 估值：factorCompute.computeFundamentalFactors 在 pitCrossSection.buildPitRows 装配的
 *   截止日可见数据上计算（同上），这里只把收益率换算成倍数。
 */

import { computeDerivedEbitdaTtm } from "@/lib/equity/fundamentalRatios";
import { ffoOf, type OverviewQuarter } from "@/lib/equity/overviewDimensions";
import { adjustDailyBars, sanitizeRawDailyBars, type RawDailyBar, type SplitEvent } from "@/lib/equity/priceAdjustment";
import { formatSharesAnomalySummary } from "@/lib/equity/sharesValidation";
import { computeTtm } from "@/lib/equity/ttm";
import {
  MAX_QUARTER_STALE_DAYS,
  buildBenchmarkReturns,
  buildTechSeries,
  computeFundamentalFactors,
  computeTechnicalFactors,
  type TechFactorResult,
  type TechSeries,
} from "@/lib/quant/factorCompute";
import type { PitEquityRow } from "@/lib/quant/pitCrossSection";
import { computeFundingFactors, type PeriodAgg } from "@/lib/quant/fundingFactors";
import type { InsiderMonthAgg } from "@/lib/quant/insiderFactors";
import { MIN_INSIDER_TRANSACTIONS, aggregateInsiderWindow } from "@/lib/quant/insiderFactors";
import type { InsiderField, InstitutionalField, PriceField, TechnicalField, TrendFactorKey, ValuationField } from "./indicatorRegistry";
import { TECHNICAL_LOOKBACK_DAYS, computeTechnicalPoint } from "./technicalResolve";
import type { AsOfSpec, Cell, ColumnParams, RangeSpec } from "./types";

const DAY_SEC = 86_400;
const DAY_MS = 86_400_000;
/** 截止日前这么多天内没有成交，视为无行情（停牌、退市），与因子快照一致 */
export const PRICE_STALE_DAYS = 7;
/** asOf="latest" 相对基准（SPY）最新交易日落后超过这么多自然日（约 >2 个交易日）时标记 stale */
export const LATEST_BENCHMARK_STALE_DAYS = 3;
/** pitByDate 中存放「按每标的最新有效收盘日」装配的 PIT 行键名，避免与显式指定 today 日期冲突 */
export const LATEST_PIT_KEY = "__latest__";
/** 趋势类因子需要的回看：252 个交易日以上 */
export const TREND_LOOKBACK_DAYS = 400;
/** 区间涨跌要取区间开始前一个交易日，多读几天跨过长假 */
export const RANGE_BASE_LOOKBACK_DAYS = 14;
export { TECHNICAL_LOOKBACK_DAYS };

const isoToSec = (d: string) => Date.parse(`${d}T00:00:00Z`) / 1000;
const secToIso = (s: number) => new Date(s * 1000).toISOString().slice(0, 10);

export function shiftDays(d: string, days: number): string {
  return new Date(Date.parse(`${d}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** 日历月加减（月末对齐：3-31 减 1 月是 2-28/29） */
export function shiftMonths(d: string, months: number): string {
  const [y, m, day] = d.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return new Date(Date.UTC(ny, nm, Math.min(day, last))).toISOString().slice(0, 10);
}

export function resolveAsOfDate(a: AsOfSpec | undefined, today: string): string {
  return a?.kind === "date" ? a.date : today;
}

/**
 * 区间起止（含两端）。预设区间以 today 为终点，起点取 N 个月前的次日，
 * 这样「区间开始前一交易日」正好是 N 个月前那天（或之前最近一个交易日）的收盘。
 */
export function resolveRangeDates(r: RangeSpec | undefined, today: string): { from: string; to: string } {
  if (!r || r.kind === "preset") {
    const preset = r?.preset ?? "1y";
    if (preset === "ytd") return { from: `${today.slice(0, 4)}-01-01`, to: today };
    const months = { "1m": 1, "3m": 3, "6m": 6, "1y": 12, "3y": 36, "5y": 60 }[preset];
    return { from: shiftDays(shiftMonths(today, -months), 1), to: today };
  }
  return { from: r.from, to: r.to };
}

/** 需要读取的日线区间（含回看），供服务端合并后批量读取 */
export function barWindowFor(
  kind: "close" | "range" | "trend" | "technical",
  params: ColumnParams,
  today: string,
): { from: string; to: string } {
  if (kind === "range") {
    const { from, to } = resolveRangeDates(params.range, today);
    return { from: shiftDays(from, -RANGE_BASE_LOOKBACK_DAYS), to };
  }
  const asOf = resolveAsOfDate(params.asOf, today);
  const lookback =
    kind === "trend" ? TREND_LOOKBACK_DAYS : kind === "technical" ? TECHNICAL_LOOKBACK_DAYS : PRICE_STALE_DAYS + 7;
  return { from: shiftDays(asOf, -lookback), to: asOf };
}

/** 把若干区间合并成互不重叠的读取窗口（相邻 30 天内的并成一个） */
export function mergeWindows(ws: readonly { from: string; to: string }[]): { from: string; to: string }[] {
  const sorted = [...ws].sort((a, b) => a.from.localeCompare(b.from));
  const out: { from: string; to: string }[] = [];
  for (const w of sorted) {
    const last = out[out.length - 1];
    if (last && shiftDays(last.to, 30) >= w.from) {
      if (w.to > last.to) last.to = w.to;
    } else out.push({ ...w });
  }
  return out;
}

function lastIndexAtOrBefore(bars: readonly RawDailyBar[], sec: number): number {
  let lo = 0;
  let hi = bars.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid]!.time <= sec) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

export function toTechSeries(bars: readonly RawDailyBar[]): TechSeries {
  return buildTechSeries(bars.map((b) => ({ ...b, date: new Date(b.time * 1000) })));
}

export function benchmarkReturns(bars: readonly RawDailyBar[] | undefined): Map<number, number> | null {
  return bars?.length ? buildBenchmarkReturns(toTechSeries(bars)) : null;
}

export type MarketInput = {
  /** 原始日线（升序，未清洗也可） */
  bars: readonly RawDailyBar[];
  splits: readonly SplitEvent[];
  /** 截止日 → 该日可见的基本面与市值（buildPitRows 的输出） */
  pitByDate: ReadonlyMap<string, PitEquityRow>;
  isFund: boolean;
  /** 按 filedAt 归月的内部人聚合；无 DERA 数据时为空数组 */
  insiderMonths?: readonly InsiderMonthAgg[];
  /** 13F 机构持仓按报告期聚合（升序）；无 13F 数据时为空数组 */
  institutionalPeriods?: readonly PeriodAgg[];
};

export type MarketContext = {
  today: string;
  benchmark: Map<number, number> | null;
  /** 基准（SPY）库内最新交易日 YYYY-MM-DD，用于判断 asOf="latest" 时个股是否滞后 */
  benchmarkLatestDate?: string | null;
  /** 全市场 13F filer 数达覆盖门槛的报告期集合（undefined 表示不做门槛过滤） */
  adequate13fPeriods?: ReadonlySet<string>;
};

const ok = (v: number, p: string, d?: string): Cell => (Number.isFinite(v) ? { v, s: "ok", p, ...(d ? { d } : {}) } : { v: null, s: "noValue", p });

/**
 * 一只股票的行情类取值器：日线只清洗一次，趋势因子与估值按截止日记忆，
 * 同一截止日的多列只算一遍。
 */
export function createMarketResolver(input: MarketInput, ctx: MarketContext) {
  const bars = sanitizeRawDailyBars(input.bars);
  let series: TechSeries | null = null;
  const trendMemo = new Map<string, TechFactorResult | null>();
  const fundMemo = new Map<string, Record<string, number>>();

  const freshIndex = (date: string): number => {
    const i = lastIndexAtOrBefore(bars, isoToSec(date));
    return i >= 0 && isoToSec(date) - bars[i]!.time <= PRICE_STALE_DAYS * DAY_SEC ? i : -1;
  };

  const isLatestAsOf = (a: AsOfSpec | undefined) => !a || a.kind === "latest";

  const isStaleLatestDate = (barDate: string): boolean => {
    if (ctx.benchmarkLatestDate) {
      return (isoToSec(ctx.benchmarkLatestDate) - isoToSec(barDate)) / DAY_SEC > LATEST_BENCHMARK_STALE_DAYS;
    }
    return (isoToSec(ctx.today) - isoToSec(barDate)) / DAY_SEC > PRICE_STALE_DAYS;
  };

  const resolveBarIndex = (a: AsOfSpec | undefined): { index: number; asOf: string; stale: boolean } => {
    const asOf = resolveAsOfDate(a, ctx.today);
    if (isLatestAsOf(a)) {
      const i = lastIndexAtOrBefore(bars, isoToSec(asOf));
      if (i < 0) return { index: -1, asOf, stale: false };
      return { index: i, asOf, stale: isStaleLatestDate(secToIso(bars[i]!.time)) };
    }
    return { index: freshIndex(asOf), asOf, stale: false };
  };

  const withStale = (cell: Cell, stale: boolean): Cell => (stale && cell.s === "ok" ? { ...cell, stale: true } : cell);

  const nominal = (i: number) => adjustDailyBars([bars[i]!], input.splits, "none")[0]!.close;
  const priceAt = (i: number, adjust: ColumnParams["adjust"]) => (adjust === "none" ? nominal(i) : bars[i]!.adjClose);

  function trend(key: TrendFactorKey, params: ColumnParams): Cell {
    const { index: i, asOf, stale } = resolveBarIndex(params.asOf);
    if (i < 0) return { v: null, s: "noPrice", p: asOf };
    const effectiveAsOf = isLatestAsOf(params.asOf) ? secToIso(bars[i]!.time) : asOf;
    if (!trendMemo.has(effectiveAsOf)) {
      series ??= toTechSeries(bars);
      trendMemo.set(
        effectiveAsOf,
        series.times.length ? computeTechnicalFactors(series, isoToSec(effectiveAsOf), ctx.benchmark) : null,
      );
    }
    const res = trendMemo.get(effectiveAsOf);
    if (!res) return { v: null, s: "noPrice", p: effectiveAsOf };
    const v = res.values[key];
    return v == null ? { v: null, s: "noValue", p: effectiveAsOf } : withStale(ok(v, secToIso(bars[i]!.time)), stale);
  }

  function priceCell(field: PriceField, params: ColumnParams): Cell {
    if (field === "close") {
      const { index: i, asOf, stale } = resolveBarIndex(params.asOf);
      if (i < 0) return { v: null, s: "noPrice", p: asOf };
      return withStale(ok(priceAt(i, params.adjust), secToIso(bars[i]!.time)), stale);
    }
    const isPresetRange = !params.range || params.range.kind === "preset";
    const { from, to } = resolveRangeDates(params.range, ctx.today);
    let end = freshIndex(to);
    let stale = false;
    if (end < 0 && isPresetRange) {
      end = lastIndexAtOrBefore(bars, isoToSec(to));
      if (end >= 0) stale = isStaleLatestDate(secToIso(bars[end]!.time));
    }
    if (end < 0) return { v: null, s: "noPrice", p: `${from} 至 ${to}` };
    const fromSec = isoToSec(from);
    const first = bars.findIndex((b) => b.time >= fromSec);
    if (first < 0 || first > end) return { v: null, s: "noPrice", p: `${from} 至 ${to}` };
    const label = `${secToIso(bars[first]!.time)} 至 ${secToIso(bars[end]!.time)}`;

    if (field === "rangeReturn") {
      // 区间开始前一交易日的收盘为基准；区间内才上市的，以上市首日收盘为基准
      const base = first > 0 ? first - 1 : first;
      const v = priceAt(end, params.adjust) / priceAt(base, params.adjust) - 1;
      return withStale(ok(v, base === first ? `${label}（上市以来）` : label), stale);
    }

    let amount = 0;
    let volume = 0;
    for (let k = first; k <= end; k++) {
      const vol = bars[k]!.volume;
      if (vol == null || !Number.isFinite(vol) || vol < 0) continue;
      // 库内收盘价与成交量同为拆股调整后口径，相乘即当日名义成交额
      amount += bars[k]!.close * vol;
      volume += vol;
    }
    if (field === "rangeAmount") return withStale(ok(amount, label), stale);

    const pit = (isPresetRange ? input.pitByDate.get(LATEST_PIT_KEY) : undefined) ?? input.pitByDate.get(to);
    if (input.isFund) return { v: null, s: "notApplicable" };
    if (!pit?.quarters.length) return { v: null, s: "uncovered" };
    if (pit.sharesAnomaly) {
      return { v: null, s: "dataAnomaly", p: label, anomaly: formatSharesAnomalySummary(pit.sharesAnomaly) };
    }
    // 股本已归一到最新拆股刻度，与库内成交量同口径
    const shares = pit.sharesCurrent;
    return shares && shares > 0 ? withStale(ok(volume / shares, label), stale) : { v: null, s: "noValue", p: label };
  }

  function valuation(field: ValuationField, params: ColumnParams): Cell {
    if (input.isFund) return { v: null, s: "notApplicable" };
    const latestMode = isLatestAsOf(params.asOf);
    const asOf = resolveAsOfDate(params.asOf, ctx.today);
    const pitKey = latestMode && input.pitByDate.has(LATEST_PIT_KEY) ? LATEST_PIT_KEY : asOf;
    const pit = input.pitByDate.get(pitKey);
    if (!pit?.quarters.length) return { v: null, s: "uncovered" };
    const label = pit.closeDate ?? asOf;
    if (pit.close == null) return { v: null, s: "noPrice", p: asOf };
    if (pit.sharesAnomaly) {
      return { v: null, s: "dataAnomaly", p: label, anomaly: formatSharesAnomalySummary(pit.sharesAnomaly) };
    }
    const stale = latestMode && pit.closeDate != null ? isStaleLatestDate(pit.closeDate) : false;
    const basisMeta = pit.sharesBasis ? { sharesBasis: pit.sharesBasis } : {};
    if (field === "marketCap") {
      return pit.marketCap != null
        ? withStale({ ...ok(pit.marketCap, label), ...basisMeta }, stale)
        : { v: null, s: "noValue", p: label };
    }

    const memoKey = pitKey;
    const calcAsOf = latestMode && pit.closeDate ? pit.closeDate : asOf;
    if (!fundMemo.has(memoKey)) fundMemo.set(memoKey, computeFundamentalFactors(pit, calcAsOf));
    const f = fundMemo.get(memoKey)!;
    const inverse = (key: string): Cell => {
      const y = f[key];
      return y == null || y === 0 ? { v: null, s: "noValue", p: label } : withStale({ ...ok(1 / y, label), ...basisMeta }, stale);
    };
    const direct = (key: string): Cell =>
      f[key] == null ? { v: null, s: "noValue", p: label } : withStale({ ...ok(f[key]!, label), ...basisMeta }, stale);
    switch (field) {
      case "pe": return inverse("earningsYield");
      case "pb": return inverse("bookYield");
      case "ps": return inverse("salesYield");
      case "evToOcf": return inverse("ocfToEv");
      case "evToSales": {
        const latest = pit.latestQuarter;
        if (!latest || pit.marketCap == null || pit.marketCap <= 0) {
          return { v: null, s: "noValue", p: label };
        }
        const staleDays = (Date.parse(`${calcAsOf}T00:00:00Z`) - Date.parse(`${latest.fiscalDate}T00:00:00Z`)) / DAY_MS;
        if (staleDays > MAX_QUARTER_STALE_DAYS) return { v: null, s: "noValue", p: label };
        const ev = pit.marketCap + (latest.longTermDebt ?? 0) - (latest.cash ?? 0);
        const ttm = computeTtm(pit.quarters);
        return ev > 0 && ttm?.revenue != null && ttm.revenue > 0
          ? withStale({ ...ok(ev / ttm.revenue, label), ...basisMeta }, stale)
          : { v: null, s: "noValue", p: label };
      }
      case "evToEbitda": {
        const latest = pit.latestQuarter;
        if (!latest || pit.marketCap == null || pit.marketCap <= 0) {
          return { v: null, s: "noValue", p: label };
        }
        const staleDays = (Date.parse(`${calcAsOf}T00:00:00Z`) - Date.parse(`${latest.fiscalDate}T00:00:00Z`)) / DAY_MS;
        if (staleDays > MAX_QUARTER_STALE_DAYS) return { v: null, s: "noValue", p: label };
        const ev = pit.marketCap + (latest.longTermDebt ?? 0) - (latest.cash ?? 0);
        const ebitdaTtm = computeDerivedEbitdaTtm(pit.quarters, pit.quarters.length - 1);
        return ev > 0 && ebitdaTtm != null && ebitdaTtm > 0
          ? withStale({ ...ok(ev / ebitdaTtm, label), ...basisMeta }, stale)
          : { v: null, s: "noValue", p: label };
      }
      case "pToFfo": {
        const latest = pit.latestQuarter;
        if (!latest || pit.marketCap == null || pit.marketCap <= 0) {
          return { v: null, s: "noValue", p: label };
        }
        const staleDays = (Date.parse(`${calcAsOf}T00:00:00Z`) - Date.parse(`${latest.fiscalDate}T00:00:00Z`)) / DAY_MS;
        if (staleDays > MAX_QUARTER_STALE_DAYS) return { v: null, s: "noValue", p: label };
        const ffoTtm = computeFfoTtm(pit.quarters);
        return ffoTtm != null && ffoTtm > 0
          ? withStale({ ...ok(pit.marketCap / ffoTtm, label), ...basisMeta }, stale)
          : { v: null, s: "noValue", p: label };
      }
      default: return direct(field);
    }
  }

  function technical(field: TechnicalField, params: ColumnParams): Cell {
    const { index: end, asOf, stale } = resolveBarIndex(params.asOf);
    if (end < 0) return { v: null, s: "noPrice", p: asOf };
    const slice = bars.slice(0, end + 1);
    const px = params.adjust === "none"
      ? adjustDailyBars(slice, input.splits, "none").map((b) => b.close)
      : slice.map((b) => b.adjClose);
    const point = computeTechnicalPoint(px);
    const label = secToIso(bars[end]!.time);
    const v = point[field];
    return v == null ? { v: null, s: "noValue", p: label } : withStale(ok(v, label), stale);
  }

  function insider(field: InsiderField, params: ColumnParams): Cell {
    if (input.isFund) return { v: null, s: "notApplicable" };
    const asOf = resolveAsOfDate(params.asOf, ctx.today);
    const months = input.insiderMonths ?? [];
    if (!months.length) return { v: null, s: "uncovered", p: asOf };
    const stats = aggregateInsiderWindow([...months], asOf);
    if (!stats) return { v: null, s: "noValue", p: asOf };
    // 比例/广度与因子一致：不足笔数门槛不出值，避免单笔极值
    if ((field === "netBuyRatio" || field === "buyBreadth") && stats.txns < MIN_INSIDER_TRANSACTIONS) {
      return { v: null, s: "noValue", p: asOf };
    }
    const map: Record<InsiderField, number> = {
      netBuyRatio: stats.buyShares + stats.sellShares > 0
        ? (stats.buyShares - stats.sellShares) / (stats.buyShares + stats.sellShares)
        : NaN,
      buyBreadth: stats.buyFilings,
      buyShares: stats.buyShares,
      sellShares: stats.sellShares,
      netShares: stats.netShares,
      buyTxns: stats.buyTxns,
      sellTxns: stats.sellTxns,
    };
    const v = map[field];
    return Number.isFinite(v) ? ok(v, asOf) : { v: null, s: "noValue", p: asOf };
  }

  function institutional(field: InstitutionalField, params: ColumnParams): Cell {
    if (field === "ownershipPct" && input.isFund) return { v: null, s: "notApplicable" };
    const asOf = resolveAsOfDate(params.asOf, ctx.today);
    const periods = input.institutionalPeriods ?? [];
    if (!periods.length) return { v: null, s: "uncovered", p: asOf };
    // asOf="latest" 在申报季早期仅快轨几家入库时，回退到最新全市场覆盖充分的季度（不跨过中间断档）
    let effectivePeriods = periods;
    if (isLatestAsOf(params.asOf) && ctx.adequate13fPeriods) {
      let end = periods.length;
      while (
        end > 0 &&
        periods[end - 1]!.visibilityIso <= asOf &&
        !ctx.adequate13fPeriods.has(periods[end - 1]!.periodEndIso)
      ) {
        end--;
      }
      effectivePeriods = periods.slice(0, end);
    }
    const visible = effectivePeriods.filter((p) => p.visibilityIso <= asOf);
    if (!visible.length) return { v: null, s: "noValue", p: asOf };
    const cur = visible[visible.length - 1]!;
    if (ctx.adequate13fPeriods && !ctx.adequate13fPeriods.has(cur.periodEndIso)) {
      return { v: null, s: "noValue", p: cur.periodEndIso };
    }
    const pit = isLatestAsOf(params.asOf)
      ? input.pitByDate.get(LATEST_PIT_KEY)
      : input.pitByDate.get(asOf);
    const sharesOut = pit?.sharesCurrent ?? null;
    const factors = computeFundingFactors([...effectivePeriods], asOf, sharesOut, ctx.adequate13fPeriods);
    let v: number | undefined;
    switch (field) {
      case "ownershipPct": v = factors.instOwnershipPct; break;
      case "ownershipChgQoQ": v = factors.instOwnershipChgQoQ; break;
      case "holderCount": v = factors.instHolderCount; break;
      case "hhi": v = factors.instConcentration; break;
      case "totalValue": v = cur.totalValue > 0 ? cur.totalValue : undefined; break;
    }
    return v != null && Number.isFinite(v) ? ok(v, cur.periodEndIso) : { v: null, s: "noValue", p: cur.periodEndIso };
  }

  return { trend, priceCell, valuation, technical, insider, institutional };
}

/** 滚动 4 季总 FFO（NAREIT 简化口径：净利润 + 折旧摊销 − 投资损益），沿用 computeTtm 的 4 季连续性校验 */
export function computeFfoTtm(
  quarters: readonly (OverviewQuarter & Parameters<typeof computeTtm>[0][number])[],
): number | null {
  const sorted = [...quarters].sort((a, b) => a.fiscalDate.localeCompare(b.fiscalDate));
  if (!computeTtm(sorted)) return null;
  const last4 = sorted.slice(-4);
  let total = 0;
  for (const q of last4) {
    const v = ffoOf(q);
    if (v == null || !Number.isFinite(v)) return null;
    total += v;
  }
  return total;
}

export type MarketResolver = ReturnType<typeof createMarketResolver>;

