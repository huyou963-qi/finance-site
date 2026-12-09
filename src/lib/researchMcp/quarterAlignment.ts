import { z } from "zod";
import { getRawDailyBarWindowsDbOnly } from "@/lib/equity/equityPriceStore";
import { BENCHMARK_ETF } from "@/lib/equity/gicsCatalog";
import type { RawDailyBar, SplitEvent } from "@/lib/equity/priceAdjustment";
import { resolveValuationSharesFromHistory } from "@/lib/equity/sharesValidation";
import { computeTtm } from "@/lib/equity/ttm";
import { readMarketSeries } from "@/lib/market/data";
import { day, indicatorId, MarketError, queryMarketAdminSchema, queryMarketSchema } from "@/lib/market/schema";
import { pearson } from "@/lib/quant/factorResearch";
import { loadResearchQuarters, quarterlyFinancialsInput, quarterlyStatementFields, quarterlyValues } from "./equity";

const dayMs = 86_400_000;
const transform = z.enum(["level", "yoy_difference", "yoy_percent"]);
type Transform = z.infer<typeof transform>;

const EXTENDED_QUARTER_METRICS = {
  "val.pe": { id: "val.pe", unit: "multiple", label: "季末 TTM 市盈率 (P/E)" },
  "val.pb": { id: "val.pb", unit: "multiple", label: "季末市净率 (P/B)" },
  "mkt.quarterReturn": { id: "mkt.quarterReturn", unit: "pct", label: "财季前复权收益率" },
  "mkt.quarterExcessReturn": { id: "mkt.quarterExcessReturn", unit: "pct", label: "财季相对 SPY 超额收益" },
} as const;
type ExtendedQuarterMetricId = keyof typeof EXTENDED_QUARTER_METRICS;

function isExtendedQuarterMetric(id: string): id is ExtendedQuarterMetricId {
  return Object.hasOwn(EXTENDED_QUARTER_METRICS, id);
}

const fiscalAlignmentBaseFields = {
  symbol: quarterlyFinancialsInput.shape.symbol,
  startDate: quarterlyFinancialsInput.shape.startDate,
  endDate: quarterlyFinancialsInput.shape.endDate,
  financialIndicatorId: z.string().min(1).max(80)
    .describe("股票财季指标 ID：支持任意 fs.* 报表指标（如 fs.revenue、fs.grossMargin），以及估值/收益指标 val.pe、val.pb、mkt.quarterReturn、mkt.quarterExcessReturn。"),
  financialTransform: transform.default("level"),
  detailLevel: z.enum(["summary", "full"]).default("summary")
    .describe("默认 summary（返回相关系数、样本数、双尾 pValue、最近 4 季摘要，省 80%+ 上下文）；需全量逐季明细时传 full 或 includeSeries=true。"),
  includeSeries: z.boolean().optional()
    .describe("兼容别名：传 true 等价于 detailLevel='full'，返回完整逐季对齐数组。"),
  splitDate: day.optional()
    .describe("可选分体制/分时期分界日 YYYY-MM-DD（如 2022-03-01），额外返回分界日前 vs 后的相关系数与 pValue 对比。"),
};

export const fiscalAlignmentInput = z.object({
  ...fiscalAlignmentBaseFields,
  macroIndicators: z.array(z.object({ indicatorId, transform: transform.default("level") }).strict()).min(1).max(4),
  macroLeadQuarters: z.array(z.number().int().min(0).max(2)).min(1).max(3).default([0, 1, 2])
    .describe("0 为同期，正数使用较早的宏观财季，与后续公司财季比较。"),
}).strict();

export const fiscalAlignmentAdminInput = z.object({
  ...fiscalAlignmentBaseFields,
  macroIndicators: z.array(z.object({ indicatorId, transform: transform.default("level") }).strict()).min(1),
  macroLeadQuarters: z.array(z.number().int().min(0).max(8)).min(1).default([0, 1, 2])
    .describe("0 为同期，正数使用较早的宏观财季（管理员最多支持领先 8 季）。"),
}).strict();

export type FiscalAlignmentInput =
  | z.output<typeof fiscalAlignmentInput>
  | z.output<typeof fiscalAlignmentAdminInput>;

type Observation = { date: string; value: number | null };

// ──────────────────────── 统计显著性：双尾 Pearson t 检验 p 值 ────────────────────────

function logGamma(z: number): number {
  const coeff = [
    76.18009172947146,
    -86.50532032941677,
    24.01409824083091,
    -1.231739572450155,
    0.001208650973866179,
    -0.000005395239384953,
  ];
  let x = z;
  let y = z;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < coeff.length; j++) {
    y += 1;
    ser += coeff[j]! / y;
  }
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

function betacf(a: number, b: number, x: number): number {
  const maxIter = 200;
  const eps = 3e-12;
  const fpMin = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) d = fpMin;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < eps) break;
  }
  return h;
}

function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(a, b, x)) / a;
  }
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/**
 * 双尾 Pearson 相关系数显著性 p 值（Student-t 分布，df = n - 2）。
 * 等价于正则化不完全 Beta 函数 I_{1 - r^2}(df / 2, 1 / 2)。
 */
export function twoTailedPearsonPValue(r: number | null, n: number): number | null {
  if (r == null || !Number.isFinite(r) || n < 3) return null;
  const absR = Math.abs(r);
  if (absR >= 1 - 1e-15) return 0;
  const df = n - 2;
  const p = regularizedIncompleteBeta(1 - absR * absR, df / 2, 0.5);
  return Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : null;
}

function summarizePairs(pairs: readonly { periodEnd: string; x: number; y: number }[]) {
  const n = pairs.length;
  const r = n < 3 ? null : pearson(pairs.map(p => p.x), pairs.map(p => p.y));
  const pValue = twoTailedPearsonPValue(r, n);
  return {
    pairCount: n,
    pearson: r,
    pValue,
    significantAt5Pct: pValue != null ? pValue < 0.05 : null,
    from: n ? pairs[0]!.periodEnd : null,
    to: n ? pairs.at(-1)!.periodEnd : null,
  };
}

export function fiscalWindowMean(points: readonly Observation[], frequency: "daily" | "weekly" | "monthly", previousEnd: string, end: string) {
  const observed = points.filter(point => point.date > previousEnd && point.date <= end && point.value != null && Number.isFinite(point.value));
  const days = (Date.parse(end) - Date.parse(previousEnd)) / dayMs;
  const minimumObservations = frequency === "monthly"
    ? 3
    : frequency === "weekly"
      ? Math.floor(days / 7)
      : Math.max(20, Math.floor(days * 0.5));
  const distinctPeriods = new Set(observed.map(p => frequency === "monthly"
    ? p.date.slice(0, 7)
    : frequency === "weekly"
      ? Math.floor((Date.parse(p.date) + 3 * dayMs) / (7 * dayMs))
      : p.date));
  const complete = distinctPeriods.size >= minimumObservations;
  return {
    value: complete ? observed.reduce((sum, p) => sum + p.value! / observed.length, 0) : null,
    observations: observed.length, minimumObservations,
  };
}

function applyTransform(current: number | null, prior: number | null, mode: Transform) {
  if (mode === "level" || current == null) return current;
  if (prior == null || (mode === "yoy_percent" && prior <= 0)) return null;
  const value = mode === "yoy_difference" ? current - prior : current / prior - 1;
  return Number.isFinite(value) ? value : null;
}

function barAtOrBefore(bars: readonly RawDailyBar[], isoDate: string, maxLagDays = 10): RawDailyBar | null {
  if (!bars.length) return null;
  const targetSec = Math.floor(Date.parse(`${isoDate}T00:00:00Z`) / 1000);
  let lo = 0;
  let hi = bars.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid]!.time <= targetSec) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best < 0) return null;
  const bar = bars[best]!;
  if (targetSec - bar.time > maxLagDays * 86400) return null;
  return bar;
}

function splitFactorAfter(isoDate: string, splits: readonly SplitEvent[]): number {
  let factor = 1;
  for (const s of splits) {
    if (s.exDate > isoDate && Number.isFinite(s.ratio) && s.ratio > 0) factor *= s.ratio;
  }
  return factor;
}

export function prepareFiscalAlignment(input: FiscalAlignmentInput) {
  const days = (Date.parse(input.endDate) - Date.parse(input.startDate)) / dayMs;
  if (days < 0) throw new MarketError("INVALID_INPUT", "财季区间必须按时间升序");
  if (new Set(input.macroIndicators.map(item => item.indicatorId)).size !== input.macroIndicators.length) {
    throw new MarketError("INVALID_INPUT", "请移除重复的宏观指标 ID");
  }
  const extendedMetric = isExtendedQuarterMetric(input.financialIndicatorId)
    ? EXTENDED_QUARTER_METRICS[input.financialIndicatorId]
    : null;
  const fields = extendedMetric ? null : quarterlyStatementFields([input.financialIndicatorId]);
  const lags = [...new Set(input.macroLeadQuarters)].sort((a, b) => a - b);
  const fullSeries = input.includeSeries === true || input.detailLevel === "full";

  return {
    cost: 4 + input.macroIndicators.length * (2 + Math.ceil(days / 730)),
    run: async ({ adminExempt = false }: { adminExempt?: boolean } = {}) => {
      if (!adminExempt) {
        if (days > 3660) throw new MarketError("INVALID_INPUT", "财季区间必须按时间升序且不超过 10 年");
        if (input.macroIndicators.length > 4) throw new MarketError("INVALID_INPUT", "单次最多对齐 4 个宏观指标");
        if (lags.length > 3 || lags.some(l => l > 2)) throw new MarketError("INVALID_INPUT", "Pro 用户最多支持 3 个领先期（0–2 季）");
      }

      const maxLead = Math.max(0, ...lags);
      const lookbackDays = Math.max(900, (maxLead + 6) * 95);
      const historyStart = new Date(Date.parse(input.startDate) - lookbackDays * dayMs).toISOString().slice(0, 10);
      const { symbol, quarters } = await loadResearchQuarters(input.symbol, historyStart, input.endDate);

      let stockBars: RawDailyBar[] = [];
      let spyBars: RawDailyBar[] = [];
      let splits: SplitEvent[] = [];
      if (extendedMetric) {
        const barFrom = new Date(Date.parse(historyStart) - 14 * dayMs);
        const barTo = new Date(`${input.endDate}T00:00:00Z`);
        const symbolsToLoad = extendedMetric.id === "mkt.quarterExcessReturn" ? [symbol, BENCHMARK_ETF] : [symbol];
        const { bars: barMap, splits: splitMap } = await getRawDailyBarWindowsDbOnly({
          symbols: symbolsToLoad,
          from: barFrom,
          to: barTo,
        });
        stockBars = barMap.get(symbol) ?? [];
        spyBars = barMap.get(BENCHMARK_ETF) ?? [];
        splits = splitMap.get(symbol) ?? [];
      }

      // Do not shift across gaps in underlying fiscal quarters.
      const runs: number[] = [];
      const financial = quarters.map((quarter, index) => {
        const previous = quarters[index - 1]?.fiscalDate;
        const gap = previous ? (Date.parse(quarter.fiscalDate) - Date.parse(previous)) / dayMs : 0;
        runs[index] = gap >= 60 && gap <= 120 ? (runs[index - 1] ?? 0) + 1 : 0;

        if (!extendedMetric) {
          const { values, grossMarginSource } = quarterlyValues(quarter, fields!);
          return { periodEnd: quarter.fiscalDate, value: values[0] ?? null, grossMarginSource };
        }

        let value: number | null = null;
        if (extendedMetric.id === "mkt.quarterReturn" || extendedMetric.id === "mkt.quarterExcessReturn") {
          if (previous && runs[index]! >= 1) {
            const bPrev = barAtOrBefore(stockBars, previous);
            const bCurr = barAtOrBefore(stockBars, quarter.fiscalDate);
            if (bPrev && bCurr && bPrev.adjClose > 0 && bCurr.adjClose > 0) {
              const stockRet = bCurr.adjClose / bPrev.adjClose - 1;
              if (extendedMetric.id === "mkt.quarterReturn") {
                value = stockRet;
              } else {
                const sPrev = barAtOrBefore(spyBars, previous);
                const sCurr = barAtOrBefore(spyBars, quarter.fiscalDate);
                if (sPrev && sCurr && sPrev.adjClose > 0 && sCurr.adjClose > 0) {
                  value = stockRet - (sCurr.adjClose / sPrev.adjClose - 1);
                }
              }
            }
          }
        } else {
          // val.pe / val.pb：严格沿用 P0-1 股本校验（异常股本不静默兜底）
          const bar = barAtOrBefore(stockBars, quarter.fiscalDate);
          const sharesResolved = resolveValuationSharesFromHistory(quarters.slice(0, index + 1));
          if (bar && bar.close > 0 && sharesResolved.shares != null && !sharesResolved.anomaly) {
            const adjShares = sharesResolved.shares * splitFactorAfter(quarter.fiscalDate, splits);
            const mcap = bar.close * adjShares;
            if (Number.isFinite(mcap) && mcap > 0) {
              if (extendedMetric.id === "val.pb") {
                if (quarter.equity != null && Number.isFinite(quarter.equity) && quarter.equity > 0) {
                  value = mcap / quarter.equity;
                }
              } else if (runs[index]! >= 3) {
                const ttm = computeTtm(quarters.slice(index - 3, index + 1));
                if (ttm?.netIncome != null && Number.isFinite(ttm.netIncome) && ttm.netIncome > 0) {
                  value = mcap / ttm.netIncome;
                }
              }
            }
          }
        }
        return { periodEnd: quarter.fiscalDate, value: value != null && Number.isFinite(value) ? value : null, grossMarginSource: null };
      });

      const financialRows = financial.flatMap((row, index) => row.periodEnd < input.startDate ? [] : [{
        index, ...row,
        transformed: applyTransform(row.value, runs[index]! >= 4 ? financial[index - 4]!.value : null, input.financialTransform),
      }]);

      const macro = [];
      for (const requested of input.macroIndicators) {
        const readArgs = adminExempt
          ? {
              ...queryMarketAdminSchema.parse({
                indicatorIds: [requested.indicatorId],
                startDate: historyStart,
                endDate: input.endDate,
              }),
              maxPoints: null,
              unrestricted: true,
            }
          : {
              ...queryMarketSchema.parse({
                indicatorIds: [requested.indicatorId],
                startDate: historyStart,
                endDate: input.endDate,
                maxPoints: 1000,
              }),
              maxPoints: 5000,
              unrestricted: false,
            };
        const series = await readMarketSeries(readArgs, requested.indicatorId);
        const { frequency, name, unit, indicatorId: id } = series.indicator;
        if (frequency !== "monthly" && frequency !== "weekly" && frequency !== "daily") {
          throw new MarketError("FREQUENCY_MISMATCH", `仅支持原生月频、周频或日频指标，${name}的频率不适用`);
        }
        if (!adminExempt && series.coverage.truncated) {
          throw new MarketError("RANGE_TOO_LARGE", "宏观观测超出范围，请缩短财季区间");
        }
        const windows = financial.map((row, i) => {
          const previousEnd = financial[i - 1]?.periodEnd;
          return previousEnd && runs[i]! >= 1
            ? fiscalWindowMean(series.points, frequency, previousEnd, row.periodEnd) : null;
        });
        const comparisons = lags.map(lead => {
          const pairs: { periodEnd: string; x: number; y: number }[] = [];
          const aligned = financialRows.map(row => {
            const i = row.index - lead;
            const window = i >= 0 && runs[row.index]! >= lead ? windows[i] : null;
            const baseline = window && runs[i]! >= 4 ? windows[i - 4]?.value ?? null : null;
            const macroValue = applyTransform(window?.value ?? null, baseline, requested.transform);
            if (row.transformed != null && macroValue != null) {
              pairs.push({ periodEnd: row.periodEnd, x: row.transformed, y: macroValue });
            }
            return {
              financialPeriodEnd: row.periodEnd, macroPeriodEnd: window ? financial[i]!.periodEnd : null,
              macroPreviousPeriodEnd: window ? financial[i - 1]!.periodEnd : null,
              macroPeriodMean: window?.value ?? null, macroValue,
              observations: window?.observations ?? 0, minimumObservations: window?.minimumObservations ?? null,
              paired: row.transformed != null && macroValue != null,
            };
          });
          const overall = summarizePairs(pairs);
          const regimeComparison = input.splitDate
            ? (() => {
                const before = summarizePairs(pairs.filter(p => p.periodEnd < input.splitDate!));
                const after = summarizePairs(pairs.filter(p => p.periodEnd >= input.splitDate!));
                return {
                  splitDate: input.splitDate,
                  before,
                  after,
                  correlationShift: before.pearson != null && after.pearson != null
                    ? after.pearson - before.pearson
                    : null,
                };
              })()
            : undefined;
          return {
            macroLeadQuarters: lead,
            pairCount: overall.pairCount,
            pearson: overall.pearson,
            pValue: overall.pValue,
            significantAt5Pct: overall.significantAt5Pct,
            ...(regimeComparison ? { regimeComparison } : {}),
            ...(fullSeries
              ? { aligned }
              : { recentAligned: aligned.slice(-4), alignedOmitted: aligned.length > 4 }),
          };
        });
        macro.push({ indicatorId: id, name, unit, frequency, transform: requested.transform, comparisons });
      }

      const allQuarters = financialRows.map(({ periodEnd, value, transformed, grossMarginSource }) => ({
        periodEnd, value, transformed, grossMarginSource,
      }));
      return {
        symbol,
        startDate: input.startDate,
        endDate: input.endDate,
        detailLevel: fullSeries ? "full" : "summary",
        financial: {
          id: extendedMetric ? extendedMetric.id : fields![0]!.id,
          unit: extendedMetric ? extendedMetric.unit : fields![0]!.unit,
          transform: input.financialTransform,
          totalQuarters: allQuarters.length,
          ...(fullSeries
            ? { quarters: allQuarters }
            : { recentQuarters: allQuarters.slice(-4), quartersOmitted: allQuarters.length > 4 }),
        },
        macro,
        aggregation: "arithmetic_mean",
        methodNote: "日/周/月观测按日期落入（上一财季末，当前财季末]，月频至少 3 个月、周频至少区间天数/7、日频至少 50% 交易日。缺失不补；配对只用双方皆有值。Pearson 至少 3 组配对并附双尾 Student-t 检验 pValue；默认 summary 模式仅返回最近 4 季样本，需全量逐季数组请传 detailLevel='full' 或 includeSeries=true。",
      };
    },
  };
}
