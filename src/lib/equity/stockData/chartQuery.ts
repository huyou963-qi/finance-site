import { getRawDailyBarWindowsDbOnly } from "@/lib/equity/equityPriceStore";
import { adjustDailyBars, sanitizeRawDailyBars } from "@/lib/equity/priceAdjustment";
import { chartMetricPlan, emptyChartPoint, rebaseChartPrices, resolvedChartSeries, stockChartPoint, type ChartMetricRole, type StockChartPoint, type StockChartResult, type StockChartSeries } from "./chartSeries";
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

async function readDailyPrices(symbols: string[], chart: StockChart, window: { from: string; to: string }): Promise<StockChartResult> {
  const { bars, splits } = await getRawDailyBarWindowsDbOnly({
    symbols: symbols.flatMap((symbol) => [symbol, symbol.replace("-", ".")]),
    from: new Date(window.from + "T00:00:00Z"), to: new Date(window.to + "T00:00:00Z"),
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
  const categories = [...new Set([...points.values()].flatMap((byDate) => [...byDate.keys()]))].sort();
  const series: StockChartSeries[] = symbols.map((symbol) => ({
    key: `left:${symbol}`, indicatorId: "px.close", symbol, axis: "left", unit: "perShare",
    points: categories.map((date) => points.get(symbol)?.get(date) ?? emptyChartPoint()),
  }));
  const baseDate = chart.rebase ? rebaseChartPrices(categories, series) : undefined;
  return { categories, series, baseDate, generatedAt: new Date().toISOString() };
}

export async function queryStockChart(symbols: string[], chart: StockChart, years: StockChartYears, today = new Date().toISOString().slice(0, 10)): Promise<StockChartResult> {
  const primary = chartMetricPlan(chart, chart.primary, years, today);
  if (chart.mode === "history" && chart.frequency === "day") return readDailyPrices(symbols, chart, primary.window);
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
  const series = resolvedChartSeries(symbols, chart.primary, "left", primary.columns, data);
  if (chart.secondary) {
    const axis: ChartMetricRole = "right";
    const plan = chartMetricPlan(chart, chart.secondary, years, today);
    const rightData = await readChartColumns(symbols, plan.columns, chart.secondary);
    series.push(...resolvedChartSeries(symbols, chart.secondary, axis, plan.columns, rightData));
  }
  const baseDate = chart.rebase ? rebaseChartPrices(primary.categories, series) : undefined;
  return { categories: primary.categories, series, baseDate, generatedAt: data.generatedAt };
}
