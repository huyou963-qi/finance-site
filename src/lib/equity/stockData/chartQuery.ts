import { getRawDailyBarWindowsDbOnly } from "@/lib/equity/equityPriceStore";
import { adjustDailyBars, sanitizeRawDailyBars, type RawDailyBar, type SplitEvent } from "@/lib/equity/priceAdjustment";
import { createBoundedCache, estimateJsonBytes } from "@/lib/observability/boundedCache";
import { applySeriesTransform, chartMetricPlan, emptyChartPoint, rebaseChartPrices, resolvedChartSeries, stockChartPoint, type ChartMetricRole, type StockChartPoint, type StockChartResult, type StockChartSeries } from "./chartSeries";
import type { StockChart, StockChartYears } from "./chartConfig";
import { getIndicator } from "./indicatorRegistry";
import { createSingleFlight, queryStockData } from "./query";
import type { ColumnSpec, StockDataResponse } from "./types";

type CachedDailyBars = { bars: RawDailyBar[]; splits: SplitEvent[] };

const dailyBarsCache = createBoundedCache<CachedDailyBars>({
  name: "equity:stock-chart-daily-bars",
  maxEntries: 600,
  ttlMs: 5 * 60_000,
  maxBytes: 24 * 1024 * 1024,
  sizeOf: estimateJsonBytes,
});
const dailyBarsSingleFlight = createSingleFlight<Awaited<ReturnType<typeof getRawDailyBarWindowsDbOnly>>>();

async function readChartColumns(symbols: string[], columns: ColumnSpec[]): Promise<StockDataResponse> {
  // 多日期 PIT 已在 buildPitRowsBatch 内合并为单事务批量取数，无需再按 12 列串行切批。
  return queryStockData(symbols, columns, [], { dbOnly: true });
}

async function readDailyPrices(
  symbols: string[],
  chart: StockChart,
  visibleWindow: { from: string; to: string },
  fetchWindow: { from: string; to: string },
): Promise<StockChartResult> {
  const winKey = `${fetchWindow.from}\0${fetchWindow.to}`;
  const cachedBySymbol = new Map<string, CachedDailyBars>();
  const missing: string[] = [];
  for (const symbol of symbols) {
    const hit = dailyBarsCache.get(`${symbol}\0${winKey}`);
    if (hit) cachedBySymbol.set(symbol, hit);
    else missing.push(symbol);
  }
  if (missing.length > 0) {
    const flightKey = `${[...missing].sort().join(",")}\0${winKey}`;
    const { bars, splits } = await dailyBarsSingleFlight.run(flightKey, () =>
      getRawDailyBarWindowsDbOnly({
        symbols: missing.flatMap((symbol) => [symbol, symbol.replace("-", ".")]),
        from: new Date(fetchWindow.from + "T00:00:00Z"), to: new Date(fetchWindow.to + "T00:00:00Z"),
      }),
    );
    for (const symbol of missing) {
      const alias = symbol.replace("-", ".");
      const selected = bars.get(symbol)?.length ? symbol : alias;
      const entry: CachedDailyBars = {
        bars: sanitizeRawDailyBars(bars.get(selected) ?? []),
        splits: splits.get(selected) ?? [],
      };
      dailyBarsCache.set(`${symbol}\0${winKey}`, entry);
      cachedBySymbol.set(symbol, entry);
    }
  }
  const points = new Map(symbols.map((symbol) => {
    const entry = cachedBySymbol.get(symbol) ?? { bars: [], splits: [] };
    const prices = adjustDailyBars(entry.bars, entry.splits, chart.primary.adjust ?? "forward");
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
  const secondaryPlan = chart.secondary ? chartMetricPlan(chart, chart.secondary, years, today) : null;
  const [data, rightData] = await Promise.all([
    readChartColumns(symbols, primary.columns),
    secondaryPlan ? readChartColumns(symbols, secondaryPlan.columns) : Promise.resolve(null),
  ]);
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
  if (chart.secondary && secondaryPlan && rightData) {
    const axis: ChartMetricRole = "right";
    const rightRaw = resolvedChartSeries(symbols, chart.secondary, axis, secondaryPlan.columns, rightData);
    const right = applySeriesTransform(secondaryPlan.categories, rightRaw, chart.frequency, chart.secondary.transform, secondaryPlan.trimLeading);
    series.push(...right.series);
    if (!baseDate && right.baseDate) baseDate = right.baseDate;
  }
  if (!baseDate && chart.rebase && !chart.primary.transform && !chart.secondary?.transform) {
    baseDate = rebaseChartPrices(left.categories, series);
  }
  return { categories: left.categories, series, baseDate, generatedAt: data.generatedAt };
}
