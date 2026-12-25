/**
 * 「股票数据」列模板：系统内置模板（写在代码里，spec §5）与用户模板的校验。纯函数，前后端共用。
 */

import { INDUSTRY_VALUATION_FEATURE_ID } from "@/lib/access/featureCatalog";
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
  /** 可选功能开关：未开放给当前身份时从模板面板与公开列表中隐藏 */
  featureId?: string;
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
const latestQTtm = { period: { kind: "latestQ" as const }, basis: "ttm" as const };
/** 标普 500 按市值前 50（与单次上限一致） */
const SP500_TOP50 = { id: "sp500", limit: 50, label: "标普 500 前 50" } as const;

const SYSTEM: {
  id: string;
  name: string;
  kind: StockDataTemplateKind;
  featureId?: string;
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
  // ── 9 套子行业估值方法跟踪模板（与 industryValuationCatalog 一一对应） ──
  {
    id: "sys:val-pe-fcf",
    name: "行业估值 · 成熟盈利与现金牛",
    kind: "metrics",
    featureId: INDUSTRY_VALUATION_FEATURE_ID,
    defaultPool: { id: "sector:Consumer Staples", limit: 40, label: "GICS · 必需消费" },
    items: [
      { id: "sec.gicsSubIndustry" },
      { id: "val.marketCap" },
      { id: "val.pe" },
      { id: "val.fcfYield" },
      { id: "val.evToEbitda" },
      { id: "val.dividendYield" },
      { id: "val.buybackYield" },
      { id: "ratio.roeTtm", params: latestQ },
      { id: "ratio.ocfToNetIncome", params: latestQ },
      { id: "fs.opMargin", params: latestQ },
      { id: "growth.revenueYoY", params: latestQ },
      { id: "growth.epsYoY", params: latestQ },
    ],
    chartMetrics: [
      { indicatorId: "val.pe" },
      { indicatorId: "val.fcfYield" },
      { indicatorId: "ratio.roeTtm" },
      { indicatorId: "fs.opMargin" },
    ],
  },
  {
    id: "sys:val-growth-ps",
    name: "行业估值 · 高成长与软件平台",
    kind: "metrics",
    featureId: INDUSTRY_VALUATION_FEATURE_ID,
    defaultPool: { id: "industry:451030", limit: 40, label: "GICS · 软件" },
    items: [
      { id: "sec.gicsSubIndustry" },
      { id: "val.marketCap" },
      { id: "val.evToSales" },
      { id: "val.ps" },
      { id: "val.fcfYield" },
      { id: "val.pe" },
      { id: "growth.revenueYoY", params: latestQ },
      { id: "growth.revenueAccel", params: latestQ },
      { id: "fs.grossMargin", params: latestQ },
      { id: "fs.opMargin", params: latestQ },
      { id: "ratio.buybackRate", params: latestQ },
    ],
    chartMetrics: [
      { indicatorId: "val.evToSales" },
      { indicatorId: "fs.revenue", transform: "yoy" },
      { indicatorId: "fs.grossMargin" },
      { indicatorId: "val.fcfYield" },
    ],
  },
  {
    id: "sys:val-cyclical-ev",
    name: "行业估值 · 重资产与周期工业",
    kind: "metrics",
    featureId: INDUSTRY_VALUATION_FEATURE_ID,
    defaultPool: { id: "sector:Energy", limit: 40, label: "GICS · 能源" },
    items: [
      { id: "sec.gicsSubIndustry" },
      { id: "val.marketCap" },
      { id: "val.evToEbitda" },
      { id: "val.evToOcf" },
      { id: "val.pb" },
      { id: "val.pe" },
      { id: "val.fcfYield" },
      { id: "ratio.ebitdaTtm", params: latestQ },
      { id: "fs.opMargin", params: latestQ },
      { id: "fs.capex", params: latestQTtm },
      { id: "ratio.debtRatio", params: latestQ },
      { id: "ratio.interestCoverage", params: latestQ },
    ],
    chartMetrics: [
      { indicatorId: "val.evToEbitda" },
      { indicatorId: "val.pb" },
      { indicatorId: "fs.opMargin" },
      { indicatorId: "val.fcfYield" },
    ],
  },
  {
    id: "sys:val-bank-pb-roe",
    name: "行业估值 · 银行与信贷机构",
    kind: "metrics",
    featureId: INDUSTRY_VALUATION_FEATURE_ID,
    defaultPool: { id: "industry:401010", limit: 40, label: "GICS · 银行" },
    items: [
      { id: "sec.gicsSubIndustry" },
      { id: "val.marketCap" },
      { id: "val.pb" },
      { id: "val.pe" },
      { id: "val.dividendYield" },
      { id: "val.buybackYield" },
      { id: "ratio.roeTtm", params: latestQ },
      { id: "ratio.roaTtm", params: latestQ },
      { id: "ratio.bvps", params: latestQ },
      { id: "fs.netInterestIncome", params: latestQTtm },
      { id: "fs.noninterestIncome", params: latestQTtm },
      { id: "fs.provisionCreditLosses", params: latestQTtm },
    ],
    chartMetrics: [
      { indicatorId: "val.pb" },
      { indicatorId: "ratio.roeTtm" },
      { indicatorId: "val.dividendYield" },
      { indicatorId: "ratio.bvps" },
    ],
  },
  {
    id: "sys:val-insurer-pb",
    name: "行业估值 · 保险机构",
    kind: "metrics",
    featureId: INDUSTRY_VALUATION_FEATURE_ID,
    defaultPool: { id: "industry:403010", limit: 40, label: "GICS · 保险" },
    items: [
      { id: "sec.gicsSubIndustry" },
      { id: "val.marketCap" },
      { id: "val.pb" },
      { id: "val.pe" },
      { id: "val.dividendYield" },
      { id: "val.buybackYield" },
      { id: "ratio.roeTtm", params: latestQ },
      { id: "ratio.bvps", params: latestQ },
      { id: "fs.premiumsEarned", params: latestQTtm },
      { id: "fs.policyBenefits", params: latestQTtm },
      { id: "fs.netInvestmentIncome", params: latestQTtm },
      { id: "ratio.buybackRate", params: latestQ },
    ],
    chartMetrics: [
      { indicatorId: "val.pb" },
      { indicatorId: "ratio.roeTtm" },
      { indicatorId: "ratio.bvps" },
      { indicatorId: "val.pe" },
    ],
  },
  {
    id: "sys:val-cap-markets",
    name: "行业估值 · 资本市场与金融服务",
    kind: "metrics",
    featureId: INDUSTRY_VALUATION_FEATURE_ID,
    defaultPool: { id: "industry:402030", limit: 40, label: "GICS · 资本市场" },
    items: [
      { id: "sec.gicsSubIndustry" },
      { id: "val.marketCap" },
      { id: "val.pe" },
      { id: "val.pb" },
      { id: "val.fcfYield" },
      { id: "val.dividendYield" },
      { id: "val.buybackYield" },
      { id: "fs.opMargin", params: latestQ },
      { id: "ratio.roeTtm", params: latestQ },
      { id: "growth.revenueYoY", params: latestQ },
      { id: "fs.commissionRevenue", params: latestQTtm },
      { id: "fs.investmentBankingRevenue", params: latestQTtm },
    ],
    chartMetrics: [
      { indicatorId: "val.pe" },
      { indicatorId: "fs.opMargin" },
      { indicatorId: "ratio.roeTtm" },
      { indicatorId: "fs.revenue", transform: "yoy" },
    ],
  },
  {
    id: "sys:val-reit-ffo",
    name: "行业估值 · REITs 不动产",
    kind: "metrics",
    featureId: INDUSTRY_VALUATION_FEATURE_ID,
    defaultPool: { id: "sector:Real Estate", limit: 40, label: "GICS · 房地产" },
    items: [
      { id: "sec.gicsSubIndustry" },
      { id: "val.marketCap" },
      { id: "val.pToFfo" },
      { id: "val.dividendYield" },
      { id: "val.evToEbitda" },
      { id: "val.pb" },
      { id: "ratio.ffoPerShareTtm", params: latestQ },
      { id: "fs.rentalRevenue", params: latestQTtm },
      { id: "growth.revenueYoY", params: latestQ },
      { id: "ratio.netDebt", params: latestQ },
      { id: "ratio.debtRatio", params: latestQ },
      { id: "ratio.interestCoverage", params: latestQ },
    ],
    chartMetrics: [
      { indicatorId: "val.pToFfo" },
      { indicatorId: "val.dividendYield" },
      { indicatorId: "ratio.ffoPerShareTtm" },
      { indicatorId: "ratio.debtRatio" },
    ],
  },
  {
    id: "sys:val-utility-yield",
    name: "行业估值 · 公用事业与稳定高息",
    kind: "metrics",
    featureId: INDUSTRY_VALUATION_FEATURE_ID,
    defaultPool: { id: "sector:Utilities", limit: 40, label: "GICS · 公用事业" },
    items: [
      { id: "sec.gicsSubIndustry" },
      { id: "val.marketCap" },
      { id: "val.dividendYield" },
      { id: "val.pe" },
      { id: "val.evToEbitda" },
      { id: "val.pb" },
      { id: "ratio.payoutRatioTtm", params: latestQ },
      { id: "ratio.roeTtm", params: latestQ },
      { id: "fs.opMargin", params: latestQ },
      { id: "fs.capex", params: latestQTtm },
      { id: "ratio.debtRatio", params: latestQ },
      { id: "ratio.interestCoverage", params: latestQ },
    ],
    chartMetrics: [
      { indicatorId: "val.dividendYield" },
      { indicatorId: "val.pe" },
      { indicatorId: "val.evToEbitda" },
      { indicatorId: "ratio.debtRatio" },
    ],
  },
  {
    id: "sys:val-biotech-rd",
    name: "行业估值 · 研发驱动与生物科技",
    kind: "metrics",
    featureId: INDUSTRY_VALUATION_FEATURE_ID,
    defaultPool: { id: "industry:352010", limit: 40, label: "GICS · 生物科技" },
    items: [
      { id: "sec.gicsSubIndustry" },
      { id: "val.marketCap" },
      { id: "val.evToSales" },
      { id: "val.ps" },
      { id: "val.pe" },
      { id: "val.fcfYield" },
      { id: "fs.revenue", params: latestQTtm },
      { id: "growth.revenueYoY", params: latestQ },
      { id: "fs.grossMargin", params: latestQ },
      { id: "fs.researchAndDevelopment", params: latestQTtm },
      { id: "fs.cash", params: latestQ },
      { id: "fs.ocf", params: latestQTtm },
    ],
    chartMetrics: [
      { indicatorId: "val.evToSales" },
      { indicatorId: "fs.revenue", transform: "yoy" },
      { indicatorId: "fs.researchAndDevelopment" },
      { indicatorId: "val.pe" },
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
    ...(t.featureId ? { featureId: t.featureId } : {}),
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
