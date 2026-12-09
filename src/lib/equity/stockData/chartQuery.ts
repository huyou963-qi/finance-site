import { getRawDailyBarWindowsDbOnly } from "@/lib/equity/equityPriceStore";
import { adjustDailyBars, sanitizeRawDailyBars } from "@/lib/equity/priceAdjustment";
import { applySeriesTransform, chartMetricPlan, emptyChartPoint, rebaseChartPrices, resolvedChartSeries, stockChartPoint, type ChartMetricRole, type StockChartPoint, type StockChartResult, type StockChartSeries } from "./chartSeries";
import type { StockChart, StockChartMetric, StockChartYears } from "./chartConfig";
import { getIndicator } from "./indicatorRegistry";
import { queryStockData } from "./query";
import type { ColumnSpec, StockDataResponse } from "./types";

async function readChartColumns(symbols: string[], columns: ColumnSpec[], metric: StockChartMetric): Promise<StockDataResponse> {
  const kind = getIndicator(metric.indicatorId)!.source.kind;
  if (kind !== "valuation" || columns.length <= 12) return queryStockData(symbols, columns, [], { dbOnly: true });
  // Each valuation date computes its as-of fundamentals. Keep each transaction bounded.
  const rows = new Map<string, StockDataResponse["rows"][number]>();
  let generatedAt = "";
  for (let i = 0; i < columns.length; i += 12) {
    const result = await queryStockData(symbols, columns.slice(i, i + 12), [], { dbOnly: true });
    generatedAt = result.generatedAt;
    for (const row of result.rows) {
      const prior = rows.get(row.symbol);
      if (prior) Object.assign(prior.cells, row.cells);
      else rows.set(row.symbol, { ...row, cells: { ...row.cells } });
    }
  }
  return { rows: [...rows.values()], ignored: symbols.filter((symbol) => !rows.has(symbol)), generatedAt };
}

async function readDailyPrices(
  symbols: string[],
  chart: StockChart,
  visibleWindow: { from: string; to: string },
  fetchWindow: { from: string; to: string },
): Promise<StockChartResult> {
  const { bars, splits } = await getRawDailyBarWindowsDbOnly({
    symbols: symbols.flatMap((symbol) => [symbol, symbol.replace("-", ".")]),
    from: new Date(fetchWindow.from + "T00:00:00Z"), to: new Date(fetchWindow.to + "T00:00:00Z"),
  });
  const points = new Map(symbols.map((symbol) => {
    const alias = symbol.replace("-", ".");
    const selected = bars.get(symbol)?.length ? symbol : alias;
    const prices = adjustDailyBars(sanitizeRawDailyBars(bars.get(selected) ?? []), splits.get(selected) ?? [], chart.primary.adjust ?? "forward");
    const byDate = new Map<string, StockChartPoint>();
    for (const bar of prices) {
      const date = new Date(bar.time * 1000).toISOString().slice(0, 10);
      byDate.set(date, { value: bar.close, status: "ok", actualDate: date });
    }
    return [symbol, byDate] as const;
  }));
  const allCategories = [...new Set([...points.values()].flatMap((byDate) => [...byDate.keys()]))].sort();
  const rawSeries: StockChartSeries[] = symbols.map((symbol) => ({
    key: `left:${symbol}`,
    indicatorId: "px.close",
    ...(chart.primary.transform ? { transform: chart.primary.transform } : {}),
    symbol,
    axis: "left",
    unit: "perShare",
    points: allCategories.map((date) => points.get(symbol)?.get(date) ?? emptyChartPoint()),
  }));
  const trimLeading = Math.max(0, allCategories.findIndex((date) => date >= visibleWindow.from));
  const transformed = applySeriesTransform(allCategories, rawSeries, "day", chart.primary.transform, trimLeading);
  const baseDate =
    transformed.baseDate ??
    (chart.rebase && !chart.primary.transform ? rebaseChartPrices(transformed.categories, transformed.series) : undefined);
  return { categories: transformed.categories, series: transformed.series, baseDate, generatedAt: new Date().toISOString() };
}

export async function queryStockChart(symbols: string[], chart: StockChart, years: StockChartYears, today = new Date().toISOString().slice(0, 10)): Promise<StockChartResult> {
  const primary = chartMetricPlan(chart, chart.primary, years, today);
  if (chart.mode === "history" && chart.frequency === "day") {
    return readDailyPrices(symbols, chart, primary.window, primary.fetchWindow);
  }
  const data = await readChartColumns(symbols, primary.columns, chart.primary);
  if (chart.mode === "snapshot") {
    const bySymbol = new Map(data.rows.map((row) => [row.symbol, row.cells]));
    return {
      categories: symbols, generatedAt: data.generatedAt,
      series: [{
        key: "snapshot", indicatorId: chart.primary.indicatorId, axis: "left", unit: getIndicator(chart.primary.indicatorId)!.unit,
        points: symbols.map((symbol) => stockChartPoint(bySymbol.get(symbol)?.[primary.columns[0]!.key])),
      }],
    };
  }
  const leftRaw = resolvedChartSeries(symbols, chart.primary, "left", primary.columns, data);
  const left = applySeriesTransform(primary.categories, leftRaw, chart.frequency, chart.primary.transform, primary.trimLeading);
  const series = [...left.series];
  let baseDate = left.baseDate;
  if (chart.secondary) {
    const axis: ChartMetricRole = "right";
    const plan = chartMetricPlan(chart, chart.secondary, years, today);
    const rightData = await readChartColumns(symbols, plan.columns, chart.secondary);
    const rightRaw = resolvedChartSeries(symbols, chart.secondary, axis, plan.columns, rightData);
    const right = applySeriesTransform(plan.categories, rightRaw, chart.frequency, chart.secondary.transform, plan.trimLeading);
    series.push(...right.series);
    if (!baseDate && right.baseDate) baseDate = right.baseDate;
  }
  if (!baseDate && chart.rebase && !chart.primary.transform && !chart.secondary?.transform) {
    baseDate = rebaseChartPrices(left.categories, series);
  }
  return { categories: left.categories, series, baseDate, generatedAt: data.generatedAt };
}
