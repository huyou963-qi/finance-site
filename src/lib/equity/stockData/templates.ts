/**
 * 「股票数据」列模板：系统内置模板（写在代码里，spec §5）与用户模板的校验。纯函数，前后端共用。
 */

import { buildColumns } from "./columns";
import { newStockChart, parseStockChartBoard, type StockChartBoard, type StockChartMetric } from "./chartConfig";
import { getIndicator, publicIndicator } from "./indicatorRegistry";
import { parseColumns, parseSymbols, StockDataRequestError } from "./request";
import { MAX_SYMBOLS, type ColumnParams, type ColumnSpec, type MultiPeriod } from "./types";

export const MAX_TEMPLATES = 50;
export const MAX_TEMPLATE_NAME = 60;

export type StockDataTemplateKind = "workspace" | "metrics";

export type StockDataTemplate = {
  id: string;
  name: string;
  kind?: StockDataTemplateKind;
  columns: ColumnSpec[];
  symbols: string[] | null;
  charts?: StockChartBoard;
  updatedAt?: string;
  system?: boolean;
  /**
   * 系统模板可选默认股票池：点「连同股票应用」时按市值取前 limit 只。
   * 不把成分写死进模板，避免过期；运行时走 /api/equity/stock-data/pools。
   */
  defaultPool?: { id: string; limit: number; label: string } | null;
};

export function templateKind(t: Pick<StockDataTemplate, "symbols" | "kind">): StockDataTemplateKind {
  if (t.kind) return t.kind;
  return t.symbols?.length ? "workspace" : "metrics";
}

type Item = { id: string; params?: ColumnParams; multi?: MultiPeriod };

function pairedBoard(metrics: StockChartMetric[], symbols?: string[]): StockChartBoard {
  const layout = (metrics.length <= 1 ? 1 : metrics.length === 2 ? 2 : metrics.length <= 4 ? 4 : 6) as 1 | 2 | 4 | 6;
  return {
    years: 8,
    layout,
    ...(symbols?.length ? { symbols } : {}),
    charts: metrics.map((metric, idx) => newStockChart(`sys_c${idx + 1}`, metric)),
  };
}

const THIS_YEAR = new Date().getFullYear();
const threeYears: MultiPeriod = { fromYear: THIS_YEAR - 3, toYear: THIS_YEAR - 1, slots: ["FY"] };
const latestQ = { period: { kind: "latestQ" as const } };
/** 标普 500 按市值前 50（与单次上限一致） */
const SP500_TOP50 = { id: "sp500", limit: 50, label: "标普 500 前 50" } as const;

const SYSTEM: {
  id: string;
  name: string;
  kind: StockDataTemplateKind;
  symbols?: string[];
  items: Item[];
  chartMetrics?: StockChartMetric[];
  defaultPool?: { id: string; limit: number; label: string };
}[] = [
  {
    id: "sys:semi-leaders",
    name: "半导体龙头对比",
    kind: "workspace",
    symbols: ["NVDA", "AMD", "AVGO"],
    items: [
      { id: "fs.revenue", params: latestQ },
      { id: "fs.grossMargin", params: latestQ },
      { id: "val.pe" },
      { id: "px.close" },
    ],
    chartMetrics: [
      { indicatorId: "fs.revenue" },
      { indicatorId: "fs.grossMargin" },
      { indicatorId: "val.pe" },
      { indicatorId: "px.close", transform: "index100" },
    ],
  },
  {
    id: "sys:valuation",
    name: "估值快照",
    kind: "metrics",
    defaultPool: SP500_TOP50,
    items: [
      "sec.gicsSector",
      "val.marketCap",
      "val.pe",
      "val.pb",
      "val.ps",
      "val.evToOcf",
      "val.earningsYield",
      "val.dividendYield",
      "val.fcfYield",
    ].map((id) => ({ id })),
    chartMetrics: [
      { indicatorId: "val.pe" },
      { indicatorId: "val.pb" },
      { indicatorId: "val.ps" },
      { indicatorId: "val.fcfYield" },
    ],
  },
  {
    id: "sys:income3y",
    name: "三年利润表",
    kind: "metrics",
    items: ["fs.revenue", "fs.grossProfit", "fs.operatingIncome", "fs.ebitda", "fs.netIncome", "fs.eps"].map((id) => ({
      id,
      multi: threeYears,
    })),
    chartMetrics: [
      { indicatorId: "fs.revenue" },
      { indicatorId: "fs.grossProfit" },
      { indicatorId: "fs.operatingIncome" },
      { indicatorId: "fs.netIncome" },
    ],
  },
  {
    id: "sys:quality",
    name: "质量与回报",
    kind: "metrics",
    defaultPool: SP500_TOP50,
    items: [
      "ratio.roeTtm",
      "ratio.roaTtm",
      "ratio.netMarginTtm",
      "fs.grossMargin",
      "fs.opMargin",
      "ratio.debtRatio",
      "ratio.currentRatio",
      "ratio.ocfToNetIncome",
      "ratio.accrualsToAssets",
      "ratio.payoutRatioTtm",
      "ratio.buybackRate",
      "growth.revenueYoY",
      "growth.epsYoY",
      "growth.revenueAccel",
    ].map((id) => ({ id, params: latestQ })),
    chartMetrics: [
      { indicatorId: "ratio.roeTtm" },
      { indicatorId: "fs.grossMargin" },
      { indicatorId: "fs.opMargin" },
      { indicatorId: "ratio.netMarginTtm" },
    ],
  },
  {
    id: "sys:growth",
    name: "成长快照",
    kind: "metrics",
    defaultPool: SP500_TOP50,
    items: [
      { id: "sec.gicsSector" },
      { id: "fs.revenue", params: latestQ },
      { id: "fs.netIncome", params: latestQ },
      { id: "fs.eps", params: latestQ },
      { id: "growth.revenueYoY", params: latestQ },
      { id: "growth.epsYoY", params: latestQ },
      { id: "growth.revenueAccel", params: latestQ },
      { id: "trend.ret12m" },
      { id: "trend.mom12_1" },
    ],
    chartMetrics: [
      { indicatorId: "fs.revenue", transform: "yoy" },
      { indicatorId: "fs.netIncome" },
      { indicatorId: "fs.eps" },
      { indicatorId: "px.close", transform: "index100" },
    ],
  },
  {
    id: "sys:trend",
    name: "趋势与风险",
    kind: "metrics",
    defaultPool: SP500_TOP50,
    items: [
      { id: "px.close" },
      { id: "px.rangeReturn", params: { range: { kind: "preset", preset: "ytd" } } },
      ...[
        "trend.ret1m",
        "trend.ret3m",
        "trend.ret12m",
        "trend.mom12_1",
        "trend.dist52wHigh",
        "trend.vol60d",
        "trend.beta252d",
        "trend.maxDrawdown12m",
      ].map((id) => ({ id })),
    ],
    chartMetrics: [
      { indicatorId: "px.close", transform: "index100" },
      { indicatorId: "px.close" },
    ],
  },
  {
    id: "sys:technical",
    name: "技术常用",
    kind: "metrics",
    items: [
      { id: "px.close" },
      { id: "tech.sma20" },
      { id: "tech.sma60" },
      { id: "tech.smaBias20" },
      { id: "tech.rsi14" },
      { id: "tech.macdDif" },
      { id: "tech.macdDea" },
      { id: "tech.macdHist" },
      { id: "trend.ret1m" },
      { id: "trend.ret3m" },
    ],
    chartMetrics: [
      { indicatorId: "px.close" },
      { indicatorId: "px.close", transform: "index100" },
    ],
  },
];

/** 系统模板展开成具体的列与配套图表（每次应用都生成新的列标识） */
export function systemTemplates(newKey: () => string): StockDataTemplate[] {
  return SYSTEM.map((t) => ({
    id: t.id,
    name: t.name,
    kind: t.kind,
    system: true,
    symbols: t.symbols ?? null,
    defaultPool: t.defaultPool ?? null,
    columns: t.items.flatMap((it) => {
      const def = getIndicator(it.id);
      return def ? buildColumns(publicIndicator(def), it.params ?? {}, it.multi, newKey) : [];
    }),
    ...(t.chartMetrics?.length ? { charts: pairedBoard(t.chartMetrics, t.symbols) } : {}),
  }));
}

/** 用户模板的写入校验：名称、列（与查询同一套校验）、可选的股票列表 */
export function parseTemplateInput(body: unknown): { name: string; columns: ColumnSpec[]; symbols: string[] | null; charts?: StockChartBoard } {
  const o = (body ?? {}) as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name.trim() : "";
  if (!name) throw new StockDataRequestError("请填写模板名称");
  if (name.length > MAX_TEMPLATE_NAME) throw new StockDataRequestError(`模板名称最多 ${MAX_TEMPLATE_NAME} 个字`);
  let symbols: string[] | null = null;
  if (Array.isArray(o.symbols) && o.symbols.length) {
    symbols = parseSymbols(o.symbols).symbols.slice(0, MAX_SYMBOLS);
  }
  let charts: StockChartBoard | undefined;
  if (o.charts !== undefined) {
    try {
      charts = parseStockChartBoard(o.charts);
    } catch {
      throw new StockDataRequestError("请核对图表模板配置");
    }
  }
  const columns = charts?.charts.length && Array.isArray(o.columns) && !o.columns.length ? [] : parseColumns(o.columns);
  return { name, columns, symbols, ...(charts ? { charts } : {}) };
}

/** 库里读出的模板：列定义随注册表演进，读出时再校验一遍，失效的列丢掉 */
export function readStoredColumns(raw: unknown): ColumnSpec[] {
  if (!Array.isArray(raw)) return [];
  const valid = raw.filter((c) => c && typeof c === "object" && getIndicator((c as ColumnSpec).indicatorId));
  try {
    return valid.length ? parseColumns(valid) : [];
  } catch {
    return [];
  }
}
