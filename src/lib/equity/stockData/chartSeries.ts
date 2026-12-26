import { expandBatchPeriod } from "./batchPeriods";
import { defaultStockChartFrequency, stockChartSchema, STOCK_CHART_YEARS, validStockChart, parseStockChartSymbols, type StockChart, type StockChartFrequency, type StockChartMetric, type StockChartTransform, type StockChartYears } from "./chartConfig";
import { getIndicator, normalizeParams } from "./indicatorRegistry";
import { shiftDays, shiftMonths } from "./marketResolve";
import { parseColumns, StockDataRequestError } from "./request";
import type { CellStatus, ColumnParams, ColumnSpec, IndicatorUnit, StockDataResponse } from "./types";

export type StockChartPoint = { value: number | null; status: CellStatus; actualDate?: string; actualPeriod?: string };
export type StockChartSeries = {
  key: string;
  indicatorId: string;
  transform?: StockChartTransform;
  symbol?: string;
  axis: "left" | "right";
  unit: IndicatorUnit | "index" | "pp";
  points: StockChartPoint[];
};
export type StockChartResult = { categories: string[]; series: StockChartSeries[]; baseDate?: string; generatedAt: string };
export type ChartMetricRole = "left" | "right";

export function readStockChartQuery(value: unknown) {
  const { symbols, chart, years } = (value ?? {}) as { symbols?: unknown; chart?: unknown; years?: unknown };
  const config = stockChartSchema.parse(chart);
  if (!validStockChart(config) || !STOCK_CHART_YEARS.includes(years as StockChartYears)) {
    throw new StockDataRequestError("图表指标、频率或配置不兼容");
  }
  return { symbols: parseStockChartSymbols(symbols), chart: config, years: years as StockChartYears };
}

const fromDate = (date: string) => new Date(date + "T00:00:00Z");

export function chartWindow(today: string, years: StockChartYears): { from: string; to: string } {
  return { from: shiftDays(shiftMonths(today, -12 * years), 1), to: today };
}

export function recentFiscalQuarter(today: string): NonNullable<StockChart["fiscalQuarter"]> {
  const end = fromDate(today);
  const previousMonth = new Date(Date.UTC(end.getUTCFullYear(), Math.floor(end.getUTCMonth() / 3) * 3, 0));
  return { year: previousMonth.getUTCFullYear(), q: (Math.floor(previousMonth.getUTCMonth() / 3) + 1) as 1 | 2 | 3 | 4 };
}

export function transformLag(frequency: StockChartFrequency, transform?: StockChartTransform): number {
  if (!transform || transform === "index100") return 0;
  if (transform === "pop" || transform === "popDiff") return 1;
  switch (frequency) {
    case "quarter":
    case "calendarQuarter":
      return 4;
    case "year":
      return 1;
    case "month":
      return 12;
    case "week":
      return 52;
    case "day":
      return 252;
  }
}

export function chartMetricPlan(chart: StockChart, metric: StockChartMetric, years: StockChartYears, today: string) {
  const lastQuarter = recentFiscalQuarter(today);
  const endYear = fromDate(today).getUTCFullYear() - 1;
  const window = chartWindow(today, chart.years ?? years);
  const def = getIndicator(metric.indicatorId)!;
  const lag = chart.mode === "history" ? transformLag(chart.frequency, metric.transform) : 0;
  let periods: ColumnParams[];
  let trimLeading = 0;
  let fetchWindow = window;

  if (chart.mode === "snapshot") {
    if (chart.asOfDate && chart.asOfDate > today) throw new StockDataRequestError("图表截止日不能晚于今天");
    periods = [{
      period: { kind: "FQ", ...(chart.fiscalQuarter ?? lastQuarter) },
      asOf: chart.asOfDate ? { kind: "date", date: chart.asOfDate } : { kind: "latest" },
      range: metric.range ?? { kind: "preset", preset: "ytd" },
    }];
  } else if (chart.frequency === "quarter") {
    const visibleQuarters = (chart.years ?? years) * 4;
    const index = lastQuarter.year * 4 + lastQuarter.q - (visibleQuarters + lag);
    periods = expandBatchPeriod({
      mode: "period",
      from: { year: Math.floor(index / 4), q: ((index % 4 + 4) % 4 + 1) as 1 | 2 | 3 | 4 },
      to: lastQuarter,
    }, today);
    trimLeading = Math.max(0, periods.length - visibleQuarters);
  } else if (chart.frequency === "year") {
    const visibleYears = chart.years ?? years;
    const length = visibleYears + lag;
    periods = Array.from({ length }, (_, i) => ({ period: { kind: "FY", year: endYear - length + 1 + i } }));
    trimLeading = Math.max(0, length - visibleYears);
  } else {
    const frequency = chart.frequency === "calendarQuarter" ? "quarter" : chart.frequency;
    if (frequency === "day") {
      if (lag > 0) {
        fetchWindow = {
          from: lag >= 200 ? shiftMonths(window.from, -12) : shiftDays(window.from, -14),
          to: window.to,
        };
      }
      return { window, fetchWindow, trimLeading: 0, columns: [], categories: [] };
    }
    const visiblePeriods = expandBatchPeriod({ mode: "asOf", value: { kind: "sample", ...window, frequency } }, today);
    if (lag > 0) {
      const paddedFrom =
        metric.transform === "yoy" || metric.transform === "yoyDiff"
          ? shiftMonths(window.from, -12)
          : frequency === "month"
            ? shiftMonths(window.from, -1)
            : frequency === "quarter"
              ? shiftMonths(window.from, -3)
              : shiftDays(window.from, -14);
      fetchWindow = { from: paddedFrom, to: window.to };
      periods = expandBatchPeriod({ mode: "asOf", value: { kind: "sample", ...fetchWindow, frequency } }, today);
      trimLeading = Math.max(0, periods.length - visiblePeriods.length);
    } else {
      periods = visiblePeriods;
    }
  }
  const columns = periods.map((period, i) => ({
    key: `p${i}`, indicatorId: metric.indicatorId,
    params: normalizeParams(def, { ...period, basis: metric.basis, adjust: metric.adjust }),
  }));
  // The existing table parser validates user-selected snapshot dates and custom ranges.
  if (chart.mode === "snapshot") parseColumns(columns);
  return {
    window, fetchWindow, trimLeading, columns,
    categories: columns.map(({ params }) => {
      const p = params.period;
      if (p?.kind === "FQ") return `FY${p.year} Q${p.q}`;
      if (p?.kind === "FY") return `FY${p.year}`;
      return params.asOf?.kind === "date" ? params.asOf.date : today;
    }),
  };
}

export function emptyChartPoint(): StockChartPoint {
  return { value: null, status: "uncovered" };
}

export function stockChartPoint(cell: StockDataResponse["rows"][number]["cells"][string] | undefined): StockChartPoint {
  if (!cell) return emptyChartPoint();
  const value = cell.s === "ok" && typeof cell.v === "number" && Number.isFinite(cell.v) ? cell.v : null;
  const date = cell.d ?? (/^\d{4}-\d{2}-\d{2}$/.test(cell.p ?? "") ? cell.p : undefined);
  return { value, status: value == null && cell.s === "ok" ? "noValue" : cell.s, actualDate: date, actualPeriod: cell.p };
}

export function resolvedChartSeries(symbols: readonly string[], metric: StockChartMetric, axis: ChartMetricRole, columns: ColumnSpec[], data: StockDataResponse): StockChartSeries[] {
  const rows = new Map(data.rows.map((row) => [row.symbol, row.cells]));
  const unit = getIndicator(metric.indicatorId)!.unit;
  return symbols.map((symbol) => ({
    key: `${axis}:${symbol}`,
    indicatorId: metric.indicatorId,
    ...(metric.transform ? { transform: metric.transform } : {}),
    symbol,
    axis,
    unit,
    points: columns.map(({ key }) => stockChartPoint(rows.get(symbol)?.[key])),
  }));
}

/**
 * Apply time-series transform (yoy, pop, yoyDiff, popDiff, index100) to a group of series
 * belonging to the same axis, then trim padded lookback periods so output aligns with the visible window.
 */
export function applySeriesTransform(
  categories: readonly string[],
  series: StockChartSeries[],
  frequency: StockChartFrequency,
  transform: StockChartTransform | undefined,
  trimLeading = 0,
): { categories: string[]; series: StockChartSeries[]; baseDate?: string } {
  if (!transform) {
    const start = Math.min(trimLeading, categories.length);
    return {
      categories: categories.slice(start),
      series: start > 0 ? series.map((item) => ({ ...item, points: item.points.slice(start) })) : series,
    };
  }
  if (transform === "index100") {
    const start = Math.min(trimLeading, categories.length);
    const trimmedCats = categories.slice(start);
    const trimmedSeries = series.map((item) => ({
      ...item,
      transform,
      points: item.points.slice(start),
    }));
    const covered = trimmedSeries.filter((item) => item.points.some(({ value }) => value !== null && value > 0));
    if (!covered.length) return { categories: trimmedCats, series: trimmedSeries };
    const base = trimmedCats.findIndex((_, i) => covered.every((item) => (item.points[i]?.value ?? 0) > 0));
    if (base < 0) return { categories: trimmedCats, series: trimmedSeries };
    for (const item of trimmedSeries) {
      const initial = item.points[base]?.value;
      item.unit = "index";
      item.points = item.points.map((point, i) => ({
        ...point,
        ...(point.value != null && initial && i >= base
          ? { value: (point.value / initial) * 100 }
          : { value: null, status: point.value != null ? "noValue" : point.status }),
      }));
    }
    return { categories: trimmedCats, series: trimmedSeries, baseDate: trimmedCats[base] };
  }

  const lag = transformLag(frequency, transform);
  const isRate = transform === "yoy" || transform === "pop";
  const start = Math.min(trimLeading, categories.length);
  const transformed = series.map((item) => {
    const nextUnit: StockChartSeries["unit"] = isRate
      ? "pct"
      : item.unit === "pct"
        ? "pp"
        : item.unit;
    const nextPoints = item.points.map((point, i): StockChartPoint => {
      const prev = i >= lag ? item.points[i - lag] : undefined;
      if (point.value == null || !prev || prev.value == null) {
        return { ...point, value: null, status: point.value == null ? point.status : "noValue" };
      }
      if (isRate) {
        // Negative or zero base makes percentage growth misleading; omit point cleanly.
        if (prev.value <= 0) return { ...point, value: null, status: "noValue" };
        return { ...point, value: (point.value - prev.value) / prev.value, status: "ok" };
      }
      return { ...point, value: point.value - prev.value, status: "ok" };
    });
    return { ...item, transform, unit: nextUnit, points: nextPoints.slice(start) };
  });
  return { categories: categories.slice(start), series: transformed };
}

/** Only rebase price, using a single visible point where all covered securities overlap. */
export function rebaseChartPrices(categories: readonly string[], series: StockChartSeries[]): string | undefined {
  const prices = series.filter((item) => item.indicatorId === "px.close");
  const covered = prices.filter((item) => item.points.some(({ value }) => value !== null && value > 0));
  if (!covered.length) return undefined;
  const base = categories.findIndex((_, i) => covered.every((item) => (item.points[i]?.value ?? 0) > 0));
  if (base < 0) return undefined;
  for (const item of prices) {
    const initial = item.points[base]?.value;
    item.unit = "index";
    item.points = item.points.map((point, i) => ({
      ...point,
      ...(point.value != null && initial && i >= base
        ? { value: point.value / initial * 100 }
        : { value: null, status: point.value != null ? "noValue" : point.status }),
    }));
  }
  return categories[base];
}

export function chartWithMetric(chart: StockChart, primary: StockChartMetric): StockChart {
  const candidate = { ...chart, primary };
  if (validStockChart(candidate)) return candidate;
  const withoutSecondary = { ...candidate, secondary: undefined };
  if (validStockChart(withoutSecondary)) return withoutSecondary;
  const withDefaultFrequency = { ...withoutSecondary, frequency: defaultStockChartFrequency(primary.indicatorId) };
  return validStockChart(withDefaultFrequency) ? withDefaultFrequency
    : { ...withDefaultFrequency, mode: "snapshot", style: "bar", rebase: false };
}

/**
 * 判断该图表结果是否可按单只股票独立缓存与增量合并：
 * - 非日频历史图、且无跨标的共同基期归一化（rebase / index100）时，
 *   categories 仅由图表配置与时间窗口决定，每只股票的序列彼此独立。
 */
export function canCacheStockChartPerSymbol(
  chart: Pick<StockChart, "mode" | "frequency" | "rebase" | "primary" | "secondary">,
): boolean {
  return (
    chart.mode === "history" &&
    chart.frequency !== "day" &&
    !chart.rebase &&
    chart.primary.transform !== "index100" &&
    chart.secondary?.transform !== "index100"
  );
}

export function categoriesEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** 将服务端返回的图表序列按 symbol 建索引（包含无数据标的的空数组，防止重复回源） */
export function indexChartSeriesBySymbol(
  symbols: readonly string[],
  result: StockChartResult,
): Map<string, StockChartSeries[]> {
  const out = new Map<string, StockChartSeries[]>();
  for (const symbol of symbols) out.set(symbol, []);
  for (const item of result.series) {
    if (!item.symbol) continue;
    const list = out.get(item.symbol) ?? [];
    list.push(item);
    out.set(item.symbol, list);
  }
  return out;
}

/** 按与 queryStockChart 一致的顺序（先全部 left 再全部 right，各自按 symbols 顺序）拼装缓存结果 */
export function mergeCachedStockChartResult(
  categories: string[],
  generatedAt: string,
  symbols: readonly string[],
  seriesBySymbol: ReadonlyMap<string, readonly StockChartSeries[]>,
): StockChartResult {
  const left: StockChartSeries[] = [];
  const right: StockChartSeries[] = [];
  for (const symbol of symbols) {
    const items = seriesBySymbol.get(symbol);
    if (!items) continue;
    for (const item of items) {
      if (item.axis === "right") right.push(item);
      else left.push(item);
    }
  }
  return { categories, series: [...left, ...right], generatedAt };
}
