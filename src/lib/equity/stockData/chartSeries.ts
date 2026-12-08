import { expandBatchPeriod } from "./batchPeriods";
import { defaultStockChartFrequency, stockChartSchema, STOCK_CHART_YEARS, validStockChart, parseStockChartSymbols, type StockChart, type StockChartMetric, type StockChartYears } from "./chartConfig";
import { getIndicator, normalizeParams } from "./indicatorRegistry";
import { shiftDays, shiftMonths } from "./marketResolve";
import { parseColumns, StockDataRequestError } from "./request";
import type { CellStatus, ColumnParams, ColumnSpec, IndicatorUnit, StockDataResponse } from "./types";

export type StockChartPoint = { value: number | null; status: CellStatus; actualDate?: string; actualPeriod?: string };
export type StockChartSeries = {
  key: string;
  indicatorId: string;
  symbol?: string;
  axis: "left" | "right";
  unit: IndicatorUnit | "index";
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

export function chartMetricPlan(chart: StockChart, metric: StockChartMetric, years: StockChartYears, today: string) {
  const lastQuarter = recentFiscalQuarter(today);
  const endYear = fromDate(today).getUTCFullYear() - 1;
  const window = chartWindow(today, chart.years ?? years);
  const def = getIndicator(metric.indicatorId)!;
  let periods: ColumnParams[];
  if (chart.mode === "snapshot") {
    if (chart.asOfDate && chart.asOfDate > today) throw new StockDataRequestError("图表截止日不能晚于今天");
    periods = [{
      period: { kind: "FQ", ...(chart.fiscalQuarter ?? lastQuarter) },
      asOf: chart.asOfDate ? { kind: "date", date: chart.asOfDate } : { kind: "latest" },
      range: metric.range ?? { kind: "preset", preset: "ytd" },
    }];
  } else if (chart.frequency === "quarter") {
    const index = lastQuarter.year * 4 + lastQuarter.q - (chart.years ?? years) * 4;
    periods = expandBatchPeriod({
      mode: "period",
      from: { year: Math.floor(index / 4), q: (index % 4 + 1) as 1 | 2 | 3 | 4 },
      to: lastQuarter,
    }, today);
  } else if (chart.frequency === "year") {
    const length = chart.years ?? years;
    periods = Array.from({ length }, (_, i) => ({ period: { kind: "FY", year: endYear - length + 1 + i } }));
  } else {
    const frequency = chart.frequency === "calendarQuarter" ? "quarter" : chart.frequency;
    if (frequency === "day") return { window, columns: [], categories: [] };
    periods = expandBatchPeriod({ mode: "asOf", value: { kind: "sample", ...window, frequency } }, today);
  }
  const columns = periods.map((period, i) => ({
    key: `p${i}`, indicatorId: metric.indicatorId,
    params: normalizeParams(def, { ...period, basis: metric.basis, adjust: metric.adjust }),
  }));
  // The existing table parser validates user-selected snapshot dates and custom ranges.
  if (chart.mode === "snapshot") parseColumns(columns);
  return {
    window, columns,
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
    key: `${axis}:${symbol}`, indicatorId: metric.indicatorId, symbol, axis, unit,
    points: columns.map(({ key }) => stockChartPoint(rows.get(symbol)?.[key])),
  }));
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
