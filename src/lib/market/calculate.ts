import { applyMacroDerivedValue } from "@/lib/macroDerivedCalc";
import { applyMacroSeriesSteps } from "@/lib/macroCalculationEngine";
import { queryMarketData, type MarketSeries } from "./data";
import {
  calculateMarketAdminSchema,
  calculateMarketSchema,
  MACRO_PRO_MAX_POINTS,
  MACRO_PRO_SCALAR_MAX_POINTS,
  MarketError,
  parseMacroResample,
  validateResampleFrequency,
  type CalculateMarketInput,
  type MacroResampleTargetFrequency,
} from "./schema";

type Calculation = CalculateMarketInput;
type InputSeries = Pick<MarketSeries, "indicator" | "points">;
const dayMs = 86_400_000;
const SCALAR_SAMPLE_DATES_INLINE_LIMIT = 200;
const dateOnly = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function previousYear(date: string) {
  return `${String(Number(date.slice(0, 4)) - 1).padStart(4, "0")}${date.slice(4)}`;
}

function lookbackDateRange(firstEligible: string, lastEligible: string, requestStartDate: string, targetFreq: MacroResampleTargetFrequency | null) {
  const prevFirst = previousYear(firstEligible);
  const prevLast = previousYear(lastEligible);
  let startDate: string;
  let bucketEndExclusiveMs: number;

  if (targetFreq === "weekly") {
    // 周桶标签为 ISO 周五：周一 = 周五 - 4 天，下周一 = 周五 + 3 天
    startDate = dateOnly(Date.parse(`${prevFirst}T00:00:00Z`) - 4 * dayMs);
    bucketEndExclusiveMs = Date.parse(`${prevLast}T00:00:00Z`) + 3 * dayMs;
  } else if (targetFreq === "quarterly") {
    startDate = `${prevFirst.slice(0, 7)}-01`;
    const end = new Date(`${prevLast.slice(0, 7)}-01T00:00:00Z`);
    end.setUTCMonth(end.getUTCMonth() + 3);
    bucketEndExclusiveMs = end.getTime();
  } else if (targetFreq === "annual") {
    startDate = `${prevFirst.slice(0, 4)}-01-01`;
    const end = new Date(`${prevLast.slice(0, 4)}-01-01T00:00:00Z`);
    end.setUTCFullYear(end.getUTCFullYear() + 1);
    bucketEndExclusiveMs = end.getTime();
  } else {
    startDate = `${prevFirst.slice(0, 7)}-01`;
    const lastMonth = new Date(`${prevLast.slice(0, 7)}-01T00:00:00Z`);
    lastMonth.setUTCMonth(lastMonth.getUTCMonth() + 1);
    bucketEndExclusiveMs = lastMonth.getTime();
  }

  const endDate = dateOnly(Math.min(bucketEndExclusiveMs, Date.parse(requestStartDate)) - dayMs);
  return { startDate, endDate };
}

export function calculateSeries(p: Calculation, left: InputSeries, right?: InputSeries, lookback: MarketSeries["points"] = []) {
  const binary = ["spread", "ratio", "correlation"].includes(p.operation);
  if (binary && !right) throw new MarketError("INVALID_INPUT", "该运算需要 rightIndicatorId");
  const resampleSpec = validateResampleFrequency(left.indicator.frequency, p.resample ?? "none", left.indicator.name);
  if (binary && right) {
    validateResampleFrequency(right.indicator.frequency, p.resample ?? "none", right.indicator.name);
  }
  const leftFreq = resampleSpec ? resampleSpec.targetFreq : left.indicator.frequency;
  const rightFreq = right ? (resampleSpec ? resampleSpec.targetFreq : right.indicator.frequency) : undefined;

  let unit = left.indicator.unit, factor = 1;
  if (p.leftConversion !== "none") {
    if (unit !== "USD/gal") throw new MarketError("UNIT_MISMATCH", "每加仑转每桶仅适用于已核实的 USD/gal 指标");
    factor = 42; unit = "USD/bbl";
  }
  if (binary && right) {
    if (leftFreq !== rightFreq || leftFreq === "unknown") {
      throw new MarketError("FREQUENCY_MISMATCH", "禁止静默混用不同或未知频率；如需跨频计算，请显式传入 resample 参数（如 weekly_last / monthly_mean）");
    }
    if (unit == null || unit !== right.indicator.unit) throw new MarketError("UNIT_MISMATCH", "单位不一致或未知；请明确使用受支持换算");
    if (left.indicator.instrumentType !== right.indicator.instrumentType && !p.allowDifferentInstrumentTypes) {
      throw new MarketError("BASIS_MISMATCH", "现货、期货等口径不同；只有用户明确同意后才能启用 allowDifferentInstrumentTypes");
    }
  }
  const points = left.points.map(x => ({ date: x.date, value: x.value == null ? null : x.value * factor }));
  const r = new Map(right?.points.map(x => [x.date, x.value]) ?? []);
  let formula = "", outputUnit = unit;
  let values: (number | null)[] = [];
  let statistic: number | null | undefined;
  const missingBaseDates: string[] = [], zeroBaseDates: string[] = [];
  const dates = points.map(pt => pt.date), numbers = points.map(pt => pt.value);
  if (p.operation === "spread" || p.operation === "ratio") {
    const op = p.operation;
    formula = p.operation === "spread" ? `${factor} × left(t) - right(t)` : `${factor} × left(t) / right(t)`;
    values = points.map(x => x.value == null || r.get(x.date) == null ? null : applyMacroDerivedValue(x.value, r.get(x.date)!, op));
    if (p.operation === "ratio") outputUnit = "ratio";
  } else if (p.operation === "rolling_mean") {
    formula = `完整 ${p.window} 个连续观测值的算术均值；包含缺失值的窗口为 null`;
    values = applyMacroSeriesSteps(dates, numbers, [{ id: "mean", type: "rollingMean", window: p.window, minPeriods: p.window }]).data;
  } else if (["min", "max", "quantile", "correlation"].includes(p.operation)) {
    const valid = points.filter(x => x.value != null && (p.operation !== "correlation" || r.get(x.date) != null));
    const nums = valid.map(x => x.value!);
    formula = p.operation === "correlation" ? "Pearson correlation on exact-date complete pairs" : p.operation === "quantile" ? `线性插值分位数 q=${p.quantile}, index=(n-1)q；仅统计分位数插值，不补原始缺失观测` : p.operation;
    if (!nums.length) statistic = null;
    else if (p.operation === "min") statistic = Math.min(...nums);
    else if (p.operation === "max") statistic = Math.max(...nums);
    else if (p.operation === "quantile") {
      nums.sort((a, b) => a - b); const index = (nums.length - 1) * p.quantile;
      statistic = nums[Math.floor(index)]! + (nums[Math.ceil(index)]! - nums[Math.floor(index)]!) * (index % 1);
    } else {
      const mean = nums.reduce((s, v) => s + v, 0) / nums.length;
      const ys = valid.map(x => r.get(x.date)!); const ymean = ys.reduce((s, v) => s + v, 0) / ys.length;
      const denominator = Math.sqrt(nums.reduce((s, x) => s + (x - mean) ** 2, 0) * ys.reduce((s, y) => s + (y - ymean) ** 2, 0));
      statistic = nums.length < 2 || !denominator ? null : nums.reduce((s, x, i) => s + (x - mean) * (ys[i]! - ymean), 0) / denominator;
      outputUnit = "correlation";
    }
    const sampleRange = valid.length ? { from: valid[0]!.date, to: valid.at(-1)!.date } : null;
    const includeSampleDates = valid.length <= SCALAR_SAMPLE_DATES_INLINE_LIMIT;
    return {
      formula,
      unit: outputUnit,
      statistic,
      sampleRange,
      ...(includeSampleDates ? { sampleDates: valid.map(x => x.date) } : { sampleDatesOmitted: true }),
      extremumDates: p.operation === "min" || p.operation === "max" ? valid.filter(x => x.value === statistic).map(x => x.date) : undefined,
      validSamples: valid.length,
      missingSamples: points.length - valid.length,
      points: [],
    };
  } else {
    const baselinePoints = p.operation === "yoy" && lookback.length
      ? [...lookback.map(point => ({ date: point.date, value: point.value == null ? null : point.value * factor })), ...points]
      : points;
    const map = new Map(baselinePoints.map(x => [x.date, x.value]));
    const periodMap = new Map(baselinePoints.map(x => [x.date.slice(0, 7), x.value]));
    if (p.operation === "mom" && leftFreq !== "monthly") {
      throw new MarketError("FREQUENCY_MISMATCH", "环比百分比仅支持原生月度或显式降频至月度（monthly_last/monthly_mean）的序列，不静默聚合日度数据");
    }
    formula = p.operation === "weekly_change" ? "x(t) - x(t-7 calendar days); exact date" : p.operation === "yoy" ? "100 × (x(t)-x(prior year))/abs(x(prior year)); 月频同月，其他频率同日" : p.operation === "mom" ? "100 × (x(month)-x(previous month))/abs(x(previous month))" : p.operation === "pct_change" ? "100 × (x(t)-x(previous observed date))/abs(x(previous observed date))" : "x(t)-x(previous observed date)";
    values = points.map((x, i) => {
      let previous = i > 0 ? points[i - 1]?.value ?? null : null;
      if (p.operation === "weekly_change") previous = map.get(new Date(Date.parse(x.date) - 7 * 86400000).toISOString().slice(0, 10)) ?? null;
      if (p.operation === "yoy") {
        const yearAgo = previousYear(x.date);
        previous = leftFreq === "monthly" ? periodMap.get(yearAgo.slice(0, 7)) ?? null : map.get(yearAgo) ?? null;
        if (x.value != null) {
          if (previous == null) missingBaseDates.push(x.date);
          else if (previous === 0) zeroBaseDates.push(x.date);
        }
      }
      if (p.operation === "mom") { const prev = new Date(`${x.date.slice(0, 7)}-01`); prev.setUTCMonth(prev.getUTCMonth() - 1); previous = periodMap.get(prev.toISOString().slice(0, 7)) ?? null; }
      if (x.value == null || previous == null) return null;
      if (["pct_change", "mom", "yoy"].includes(p.operation)) return previous === 0 ? null : (x.value - previous) / Math.abs(previous) * 100;
      return x.value - previous;
    });
    if (["pct_change", "mom", "yoy"].includes(p.operation)) outputUnit = "%";
  }
  return {
    formula, unit: outputUnit,
    points: dates.map((date, i) => ({ date, value: values[i] != null && Number.isFinite(values[i]) ? values[i] : null })),
    validSamples: values.filter(v => v != null && Number.isFinite(v)).length,
    missingSamples: values.filter(v => v == null || !Number.isFinite(v)).length,
    ...(p.operation === "yoy" && { yoyCoverage: { baseAlignment: leftFreq === "monthly" ? "same_month" : "exact_date", missingBaseDates, zeroBaseDates } }),
  };
}

export async function calculateMarketSeries(raw: unknown, options?: { unrestricted?: boolean }) {
  const unrestricted = Boolean(options?.unrestricted);
  const p = unrestricted ? calculateMarketAdminSchema.parse(raw) : calculateMarketSchema.parse(raw);
  const resampleSpec = parseMacroResample(p.resample);
  const isScalarOp = ["min", "max", "quantile", "correlation"].includes(p.operation);
  const proMaxPoints = isScalarOp ? MACRO_PRO_SCALAR_MAX_POINTS : MACRO_PRO_MAX_POINTS;

  const queryOptions = unrestricted ? { unrestricted: true } : { maxPointsOverride: proMaxPoints };
  const result = await queryMarketData({
    indicatorIds: [p.leftIndicatorId, ...(p.rightIndicatorId ? [p.rightIndicatorId] : [])],
    startDate: p.startDate,
    endDate: p.endDate,
    resample: p.resample,
    ...(unrestricted ? {} : { maxPoints: proMaxPoints }),
  }, queryOptions);
  if (!unrestricted && result.truncated) {
    throw new MarketError(
      "RANGE_TOO_LARGE",
      `计算输入超过${proMaxPoints}个日期，请缩短区间或显式传入 resample 降频；禁止基于截断输入返回统计结果`,
    );
  }
  const left = result.series[0]!;
  let lookback: MarketSeries | undefined;
  const eligible = p.operation === "yoy" ? left.points.filter(point => point.value != null && !point.date.startsWith("0000-")) : [];
  if (eligible.length) {
    const { startDate, endDate } = lookbackDateRange(eligible[0]!.date, eligible.at(-1)!.date, p.startDate, resampleSpec?.targetFreq ?? null);
    if (startDate <= endDate) {
      const history = await queryMarketData({
        indicatorIds: [p.leftIndicatorId],
        startDate,
        endDate,
        resample: p.resample,
        ...(unrestricted ? {} : { maxPoints: proMaxPoints }),
      }, queryOptions);
      if (!unrestricted && history.truncated) throw new MarketError("RANGE_TOO_LARGE", "同比基期输入被截断，请缩短区间");
      lookback = history.series[0];
    }
  }
  const calculated = calculateSeries(p, left, p.rightIndicatorId === p.leftIndicatorId ? left : result.series[1], lookback?.points);
  const effectiveFrequency = resampleSpec ? resampleSpec.targetFreq : left.indicator.frequency;
  return {
    ...calculated,
    inputs: result.series.map(s => ({ ...s.indicator, revisionFingerprint: s.revisionFingerprint })),
    ...(p.operation === "yoy" && { lookback: lookback ? { startDate: lookback.query.startDate, endDate: lookback.query.endDate, revisionFingerprint: lookback.revisionFingerprint } : null }),
    alignment: p.resample === "none" ? "exact_date" : `resampled:${p.resample}`,
    resample: p.resample,
    effectiveFrequency,
    missingValuePolicy: p.operation === "yoy"
      ? "只输出请求区间；自动读取上年基期，月频按上年同月，其他频率按上年同日；基期缺失或为零时返回 null。"
      : p.resample !== "none"
        ? "先按显式 resample 规则降频分桶再计算；桶内仅使用实际有效观测，不插值补点；窗口和滞后项仅从请求区间内取数，不足时为 null"
        : "不补值，不使用最近日期替代同日值；窗口和滞后项仅从请求区间内取数，不足时为 null",
    query: { startDate: p.startDate, endDate: p.endDate, resample: p.resample },
    warnings: p.allowDifferentInstrumentTypes ? ["调用者明确允许比较不同品种口径；不是可互换价格"] : [],
  };
}
