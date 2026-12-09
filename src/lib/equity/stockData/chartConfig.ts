import { z } from "zod";
import { getIndicator } from "./indicatorRegistry";
import { normalizeUsTicker } from "./request";
import { RANGE_PRESETS, type ColumnSpec } from "./types";

export const MAX_STOCK_CHARTS = 6;
export const MAX_STOCK_CHART_SYMBOLS = 5;
export const MAX_STOCK_CHART_DERIVED = 24;
export const STOCK_CHART_FREQUENCIES = ["quarter", "year", "day", "week", "month", "calendarQuarter"] as const;
export type StockChartFrequency = typeof STOCK_CHART_FREQUENCIES[number];
export const STOCK_CHART_TRANSFORMS = ["yoy", "pop", "yoyDiff", "popDiff", "index100"] as const;
export type StockChartTransform = typeof STOCK_CHART_TRANSFORMS[number];
export const STOCK_CHART_YEARS = [1, 2, 3, 5, 8] as const;
export type StockChartYears = typeof STOCK_CHART_YEARS[number];
export const STOCK_CHART_LAYOUTS = [1, 2, 3, 4, 5, 6] as const;
export type StockChartLayout = typeof STOCK_CHART_LAYOUTS[number];
export const STOCK_CHART_LEGEND_POSITIONS = ["bottom", "top"] as const;
export type StockChartLegendPosition = typeof STOCK_CHART_LEGEND_POSITIONS[number];
const layoutSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
]);
const legendPositionSchema = z.enum(STOCK_CHART_LEGEND_POSITIONS);
const yearsSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(5), z.literal(8)]);
const fiscalQuarter = z.object({ year: z.number().int().min(1990).max(2100), q: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]) }).strict();
const chartSymbol = z.string().max(24).regex(/^[A-Z][A-Z0-9]{0,9}(?:-[A-Z0-9]{1,3})?$/);
const chartColors = z.record(chartSymbol, z.string().regex(/^#[0-9a-f]{6}$/i)).refine((colors) => Object.keys(colors).length <= MAX_STOCK_CHART_SYMBOLS);

export const stockChartMetricSchema = z.object({
  indicatorId: z.string().min(1).max(80),
  transform: z.enum(STOCK_CHART_TRANSFORMS).optional(),
  basis: z.enum(["single", "ttm"]).optional(),
  adjust: z.enum(["forward", "none"]).optional(),
  range: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("preset"), preset: z.enum(RANGE_PRESETS) }).strict(),
    z.object({ kind: z.literal("custom"), from: z.iso.date(), to: z.iso.date() }).strict(),
  ]).optional(),
}).strict();

export const stockChartDerivedMetricSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/),
  sourceIndicatorId: z.string().min(1).max(80),
  transform: z.enum(STOCK_CHART_TRANSFORMS),
}).strict();

export const stockChartSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/),
  mode: z.enum(["history", "snapshot"]),
  primary: stockChartMetricSchema,
  secondary: stockChartMetricSchema.optional(),
  style: z.enum(["line", "bar", "area"]),
  frequency: z.enum(STOCK_CHART_FREQUENCIES),
  years: yearsSchema.optional(),
  rebase: z.boolean().optional(),
  fiscalQuarter: fiscalQuarter.optional(),
  asOfDate: z.iso.date().optional(),
  title: z.string().max(60).optional(),
  colors: chartColors.optional(),
  showLegend: z.boolean().optional(),
  legendPosition: legendPositionSchema.optional(),
  yMin: z.number().finite().optional(),
  yMax: z.number().finite().optional(),
  yLog: z.boolean().optional(),
  showEndLabel: z.boolean().optional(),
}).strict();

export const stockChartBoardSchema = z.object({
  years: yearsSchema,
  symbols: z.array(chartSymbol).max(MAX_STOCK_CHART_SYMBOLS).optional(),
  charts: z.array(stockChartSchema).max(MAX_STOCK_CHARTS),
  derivedMetrics: z.array(stockChartDerivedMetricSchema).max(MAX_STOCK_CHART_DERIVED).optional(),
  colors: chartColors.optional(),
  layout: layoutSchema.optional(),
  showLegend: z.boolean().optional(),
  legendPosition: legendPositionSchema.optional(),
  showEndLabel: z.boolean().optional(),
}).strict();

export type StockChart = z.infer<typeof stockChartSchema>;
export type StockChartMetric = z.infer<typeof stockChartMetricSchema>;
export type StockChartDerivedMetric = z.infer<typeof stockChartDerivedMetricSchema>;
export type StockChartBoard = z.infer<typeof stockChartBoardSchema>;

export const EMPTY_STOCK_CHART_BOARD: StockChartBoard = { years: 8, charts: [] };

export function stockChartFrequencies(indicatorId: string): readonly StockChartFrequency[] {
  const def = getIndicator(indicatorId);
  if (def?.params.includes("period")) return ["quarter", "year"];
  if (indicatorId === "px.close") return ["day", "week", "month", "calendarQuarter"];
  if (def?.source.kind === "valuation" || def?.source.kind === "insider") return ["month", "calendarQuarter"];
  if (def?.params.includes("asOf")) return ["week", "month", "calendarQuarter"];
  return [];
}

export function isStockChartMetric(indicatorId: string): boolean {
  const def = getIndicator(indicatorId);
  return !!def && def.unit !== "text" && def.unit !== "date" && (stockChartFrequencies(indicatorId).length > 0 || def.params.includes("range"));
}

export function defaultStockChartFrequency(indicatorId: string): StockChartFrequency {
  return stockChartFrequencies(indicatorId).includes("quarter") ? "quarter" : "month";
}

export function stockMetricFromColumn(column: ColumnSpec): StockChartMetric {
  const { basis, adjust, range } = column.params;
  return {
    indicatorId: column.indicatorId,
    ...(basis ? { basis } : {}),
    ...(adjust ? { adjust } : {}),
    ...(range ? { range } : {}),
  };
}

export function newStockChart(id: string, primary: StockChartMetric): StockChart {
  const history = stockChartFrequencies(primary.indicatorId).length > 0;
  return {
    id, mode: history ? "history" : "snapshot", primary,
    frequency: defaultStockChartFrequency(primary.indicatorId),
    style: !history || primary.indicatorId === "fs.revenue" ? "bar" : "line",
    ...(primary.indicatorId === "px.close" ? { rebase: true } : {}),
  };
}

export function validStockChart(chart: StockChart): boolean {
  if (!isStockChartMetric(chart.primary.indicatorId)) return false;
  if (chart.mode === "snapshot") {
    return !chart.secondary && !chart.primary.transform && chart.style === "bar" && !chart.rebase;
  }
  const primary = stockChartFrequencies(chart.primary.indicatorId);
  const secondary = chart.secondary;
  const sameMetricAndTransform =
    !!secondary &&
    secondary.indicatorId === chart.primary.indicatorId &&
    (secondary.transform ?? "none") === (chart.primary.transform ?? "none");
  return (
    primary.includes(chart.frequency) &&
    (!secondary || (!sameMetricAndTransform && stockChartFrequencies(secondary.indicatorId).includes(chart.frequency)))
  );
}

export function parseStockChartBoard(value: unknown): StockChartBoard {
  const board = stockChartBoardSchema.parse(value);
  if (new Set(board.charts.map((chart) => chart.id)).size !== board.charts.length || board.charts.some((chart) => !validStockChart(chart))) {
    throw new Error("图表指标、频率或配置不兼容");
  }
  return { ...board, ...(board.symbols ? { symbols: [...new Set(board.symbols)] } : {}) };
}

export function readStockChartBoard(value: unknown): StockChartBoard | undefined {
  // Drop a retired indicator without hiding the rest of an older saved layout.
  const parsed = stockChartBoardSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const seen = new Set<string>();
  const charts = parsed.data.charts.filter((chart) => {
    if (!validStockChart(chart) || seen.has(chart.id)) return false;
    seen.add(chart.id);
    return true;
  });
  const derivedMetrics = parsed.data.derivedMetrics?.filter(
    (item) => isStockChartMetric(item.sourceIndicatorId) && stockChartFrequencies(item.sourceIndicatorId).length > 0,
  );
  return { ...parsed.data, charts, ...(derivedMetrics ? { derivedMetrics } : {}) };
}

export function parseStockChartSymbols(input: unknown): string[] {
  const raw = z.array(z.string().min(1).max(24)).min(1).max(MAX_STOCK_CHART_SYMBOLS).parse(input);
  const symbols = raw.map(normalizeUsTicker);
  if (symbols.some((symbol) => !symbol)) throw new Error("请提供有效的美股代码");
  return [...new Set(symbols as string[])];
}
