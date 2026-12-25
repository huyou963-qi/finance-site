/**
 * 「股票数据」页的指标目录（浏览器可用：只有 ID、名称、树路径、单位和参数，不含取数规则）。
 *
 * 每个经济口径只登记一次，全部复用现有底座：
 * - 三张报表科目直接由 STATEMENT_LINES 生成（标准化科目 + FCF）；
 * - 财务指标取 fundamentalRatios.computeQuarterRatios 的口径；
 * - 证券信息取 equity_security 与上市目录。
 * 取数实现在 resolve.ts（纯函数）与 query.ts（服务端）。
 */

import {
  STATEMENT_LINES,
  STATEMENT_NAMES,
  type StatementLine,
  type StatementLineKind,
} from "@/lib/equity/statementTemplate";
import type {
  AsOfSpec,
  Basis,
  ColumnParams,
  IndicatorDef,
  IndicatorUnit,
  ParamKind,
  PeriodSpec,
  PriceAdjust,
  RangePreset,
  RangeSpec,
  Scale,
} from "./types";
import { identityTr, type Tr } from "@/i18n/text";

export type SecurityField =
  | "name" | "exchange" | "gicsSector" | "gicsIndustryGroup" | "gicsIndustry" | "gicsSubIndustry"
  | "marketCap" | "website" | "statementProfile" | "latestFiscalDate" | "latestReportedAt";

export type RatioField =
  | "roeTtm" | "roaTtm" | "netMarginTtm" | "ebitdaTtm" | "assetTurnoverTtm" | "equityMultiplier" | "debtRatio"
  | "netDebt" | "payoutRatioTtm" | "buybackRate" | "bvps" | "fcfPerShareTtm" | "epsTtm" | "ffoPerShareTtm"
  | "ocfToNetIncome" | "accrualsToAssets" | "currentRatio" | "interestCoverage";

export type GrowthField = "revenueYoY" | "epsYoY" | "revenueAccel";

/** 估值：全部由 factorCompute.computeFundamentalFactors 的收益率口径换算，市值取截止日 */
export type ValuationField =
  | "marketCap" | "pe" | "pb" | "ps" | "evToSales" | "evToOcf" | "evToEbitda" | "pToFfo"
  | "earningsYield" | "fcfYield" | "dividendYield" | "buybackYield";

export type PriceField = "close" | "rangeReturn" | "rangeAmount" | "rangeTurnover";

/** 趋势与风险：factorCompute.computeTechnicalFactors 的输出键 */
export type TrendFactorKey =
  | "ret1m" | "ret3m" | "ret6m" | "ret12m" | "mom12_1" | "dist52wHigh"
  | "vol60d" | "beta252d" | "maxDrawdown12m";

/** 技术指标：日线现场计算，不入库 */
export type TechnicalField = "sma20" | "sma60" | "smaBias20" | "rsi14" | "macdDif" | "macdDea" | "macdHist";

/** 内部人：DERA Tier B，强制 P/S、anomaly is null；用股数口径（金额校验覆盖不足） */
export type InsiderField =
  | "netBuyRatio" | "buyBreadth" | "buyShares" | "sellShares" | "netShares" | "buyTxns" | "sellTxns";

/** 机构持仓（SEC Form 13F，按季度报告期 + 50 日可见窗口，严格 PIT；仅计普通股正股，不含期权） */
export type InstitutionalField =
  | "ownershipPct" | "ownershipChgQoQ" | "holderCount" | "hhi" | "totalValue";

/** 服务端用来分派取数的来源（随定义一起登记，客户端忽略） */
export type IndicatorSource =
  | { kind: "security"; field: SecurityField }
  | { kind: "statement"; line: StatementLine }
  | { kind: "ratio"; field: RatioField }
  | { kind: "growth"; field: GrowthField }
  | { kind: "valuation"; field: ValuationField }
  | { kind: "price"; field: PriceField }
  | { kind: "trend"; key: TrendFactorKey }
  | { kind: "technical"; field: TechnicalField }
  | { kind: "insider"; field: InsiderField }
  | { kind: "institutional"; field: InstitutionalField };

export type RegisteredIndicator = IndicatorDef & { source: IndicatorSource };

const ROOT_INFO = "证券信息";
const ROOT_FS = "财务报表";
const ROOT_FA = "财务指标";
const ROOT_VAL = "估值指标";
const ROOT_PX = "行情指标";
const ROOT_TREND = "趋势与风险";
const ROOT_TECH = "技术指标";
const ROOT_INSIDER = "内部人";
const ROOT_INSTITUTIONAL = "机构持仓";

function unitOfLine(kind: StatementLineKind): IndicatorUnit {
  if (kind === "ratio") return "pct";
  if (kind === "perShare") return "perShare";
  if (kind === "sharesFlow" || kind === "sharesInstant") return "shares";
  return "money";
}

/** 期末余额类科目没有单季/TTM 之分 */
function lineParams(kind: StatementLineKind): ParamKind[] {
  return kind === "instant" || kind === "sharesInstant" ? ["period"] : ["period", "basis"];
}

const security = (field: SecurityField, label: string, unit: IndicatorUnit, note?: string): RegisteredIndicator => ({
  id: `sec.${field}`, label, path: [ROOT_INFO], unit, params: [], note, source: { kind: "security", field },
});

const ratio = (group: string, field: RatioField, label: string, unit: IndicatorUnit, note: string): RegisteredIndicator => ({
  id: `ratio.${field}`, label, path: [ROOT_FA, group], unit, params: ["period"], note, source: { kind: "ratio", field },
});

const growth = (field: GrowthField, label: string, note: string): RegisteredIndicator => ({
  id: `growth.${field}`, label, path: [ROOT_FA, "成长能力"], unit: "pct", params: ["period"], note, source: { kind: "growth", field },
});

const valuation = (field: ValuationField, label: string, unit: IndicatorUnit, note: string): RegisteredIndicator => ({
  id: `val.${field}`, label, path: [ROOT_VAL], unit, params: ["asOf"], note, source: { kind: "valuation", field },
});

const price = (field: PriceField, label: string, unit: IndicatorUnit, params: ParamKind[], note: string): RegisteredIndicator => ({
  id: `px.${field}`, label, path: [ROOT_PX], unit, params, note, source: { kind: "price", field },
});

const trend = (group: string, key: TrendFactorKey, label: string, unit: IndicatorUnit, note: string): RegisteredIndicator => ({
  id: `trend.${key}`, label, path: [ROOT_TREND, group], unit, params: ["asOf"], note, source: { kind: "trend", key },
});

const technical = (field: TechnicalField, label: string, unit: IndicatorUnit, note: string): RegisteredIndicator => ({
  id: `tech.${field}`, label, path: [ROOT_TECH], unit, params: ["asOf", "adjust"], note, source: { kind: "technical", field },
});

const insider = (field: InsiderField, label: string, unit: IndicatorUnit, note: string): RegisteredIndicator => ({
  id: `insider.${field}`, label, path: [ROOT_INSIDER], unit, params: ["asOf"], note, source: { kind: "insider", field },
});

const institutional = (field: InstitutionalField, label: string, unit: IndicatorUnit, note: string): RegisteredIndicator => ({
  id: `inst.${field}`, label, path: [ROOT_INSTITUTIONAL], unit, params: ["asOf"], note, source: { kind: "institutional", field },
});

export const INDICATORS: readonly RegisteredIndicator[] = [
  security("name", "证券名称", "text"),
  security("exchange", "上市交易所", "text"),
  security("gicsSector", "GICS 一级行业", "text", "仅标普 500 成分有 GICS 分类"),
  security("gicsIndustryGroup", "GICS 二级行业", "text", "仅标普 500 成分有 GICS 分类"),
  security("gicsIndustry", "GICS 三级行业", "text", "仅标普 500 成分有 GICS 分类"),
  security("gicsSubIndustry", "GICS 四级行业", "text", "仅标普 500 成分有 GICS 分类"),
  security("marketCap", "总市值", "money", "最近一次更新的总市值（美元）"),
  security("website", "公司官网", "text"),
  security("statementProfile", "报表格式", "text", "按公司披露的科目判定：一般企业、银行、保险、券商或 REIT"),
  security("latestFiscalDate", "最新报告期截止日", "date"),
  security("latestReportedAt", "最新财报披露日", "date"),

  ...STATEMENT_LINES.map((line): RegisteredIndicator => ({
    id: `fs.${line.code}`,
    label: line.label,
    path: [ROOT_FS, STATEMENT_NAMES[line.statement], line.group],
    unit: unitOfLine(line.kind),
    params: lineParams(line.kind),
    note: line.code === "ebitda"
      ? "仅收发行人直接披露的 XBRL EBITDA 标签（美股极少打标）；推导口径请用 ratio.ebitdaTtm 与 val.evToEbitda"
      : line.outflow
        ? "现金流出按负数显示"
        : undefined,
    source: { kind: "statement", line },
  })),

  ratio("盈利能力", "roeTtm", "ROE（TTM）", "pct", "滚动 4 季净利润 / 平均股东权益"),
  ratio("盈利能力", "roaTtm", "ROA（TTM）", "pct", "滚动 4 季净利润 / 平均总资产"),
  ratio("盈利能力", "netMarginTtm", "净利率（TTM）", "pct", "滚动 4 季净利润 / 滚动 4 季营收"),
  ratio("盈利能力", "ebitdaTtm", "EBITDA（TTM，推导）", "money", "滚动 4 季（营业利润或 EBIT + 折旧摊销），读时计算不落库；美股财报极少直接打标 fs.ebitda"),
  ratio("营运与杠杆", "assetTurnoverTtm", "总资产周转率（TTM）", "multiple", "滚动 4 季营收 / 平均总资产"),
  ratio("营运与杠杆", "equityMultiplier", "权益乘数", "multiple", "平均总资产 / 平均股东权益"),
  ratio("营运与杠杆", "debtRatio", "资产负债率", "pct", "期末总负债 / 总资产"),
  ratio("营运与杠杆", "netDebt", "净债务", "money", "期末长期债务 − 现金"),
  ratio("盈余质量", "ocfToNetIncome", "现金含量（TTM）", "multiple", "滚动 4 季经营现金流 / 滚动 4 季净利润；净利≤0 时无法计算"),
  ratio("盈余质量", "accrualsToAssets", "应计比率（TTM）", "pct", "（滚动 4 季净利 − 滚动 4 季经营现金流）/ 平均总资产；越高盈余质量越差"),
  ratio("营运与杠杆", "currentRatio", "流动比率", "multiple", "期末流动资产 / 流动负债；缺披露时无法计算"),
  ratio("营运与杠杆", "interestCoverage", "利息保障倍数（TTM）", "multiple", "滚动 4 季 EBIT / 滚动 4 季利息负担（利润表利息费用；住宅建筑商等利息资本化公司取发生利息总额）；缺披露或利息为 0 时无法计算"),
  ratio("股东回报", "payoutRatioTtm", "派息率（TTM）", "pct", "滚动 4 季分红 / 滚动 4 季净利润"),
  ratio("股东回报", "buybackRate", "近 4 季净回购率", "pct", "（4 季前股本 − 期末股本）/ 4 季前股本"),
  ratio("每股指标", "epsTtm", "EPS（TTM）", "perShare", "滚动 4 季稀释 EPS 之和"),
  ratio("每股指标", "bvps", "每股净资产", "perShare", "期末股东权益 / 流通股本"),
  ratio("每股指标", "fcfPerShareTtm", "每股自由现金流（TTM）", "perShare", "滚动 4 季（经营现金流 − 资本开支）/ 流通股本"),
  ratio("每股指标", "ffoPerShareTtm", "每股 FFO（TTM）", "perShare", "REIT 常用：滚动 4 季（净利润 + 折旧摊销 − 投资损益）/ 流通股本"),
  growth("revenueYoY", "营收同比", "年报：比上一财年；季报：比上年同季"),
  growth("epsYoY", "EPS 同比", "年报：比上一财年；季报：比上年同季"),
  growth("revenueAccel", "营收加速度", "本期营收同比 − 上期营收同比；季报要求相邻季间隔 45–130 天"),

  valuation("marketCap", "总市值（截止日）", "money", "截止日收盘价 × 截止日前已披露的最新股本"),
  valuation("pe", "市盈率 PE（TTM）", "multiple", "截止日市值 / 截止日前已披露的滚动 4 季净利润；亏损为负"),
  valuation("pb", "市净率 PB", "multiple", "截止日市值 / 截止日前已披露的最新股东权益"),
  valuation("ps", "市销率 PS（TTM）", "multiple", "截止日市值 / 截止日前已披露的滚动 4 季营收"),
  valuation("evToSales", "EV / 营收（TTM）", "multiple", "（市值 + 长期债务 − 现金）/ 滚动 4 季营收；EV 或营收 ≤ 0 时留空"),
  valuation("evToOcf", "EV / 经营现金流（TTM）", "multiple", "（市值 + 长期债务 − 现金）/ 滚动 4 季经营现金流"),
  valuation("evToEbitda", "EV / EBITDA（TTM）", "multiple", "（市值 + 长期债务 − 现金）/ 滚动 4 季推导 EBITDA（EBIT + 折旧摊销）；EBITDA ≤ 0 时留空"),
  valuation("pToFfo", "市价 / FFO（TTM）", "multiple", "REIT 常用：截止日市值 / 滚动 4 季 FFO（净利润 + 折旧摊销 − 投资损益）；FFO ≤ 0 时留空"),
  valuation("earningsYield", "盈利收益率（E/P）", "pct", "滚动 4 季净利润 / 截止日市值，即 PE 的倒数"),
  valuation("fcfYield", "自由现金流收益率", "pct", "滚动 4 季（经营现金流 − 资本开支）/ 截止日市值"),
  valuation("dividendYield", "股息率（TTM）", "pct", "滚动 4 季分红 / 截止日市值"),
  valuation("buybackYield", "回购收益率（TTM）", "pct", "滚动 4 季回购支出 / 截止日市值"),

  price("close", "收盘价", "perShare", ["asOf", "adjust"], "截止日或之前最近一个交易日的收盘价"),
  price("rangeReturn", "区间涨跌幅", "pct", ["range", "adjust"], "区间末收盘价 / 区间开始前一交易日收盘价 − 1；前复权含分红再投资"),
  price("rangeAmount", "区间成交额", "money", ["range"], "区间内每日收盘价 × 成交量之和"),
  price("rangeTurnover", "区间换手率", "pct", ["range"], "区间成交量 / 区间末已披露的最新股本"),

  trend("动量", "ret1m", "近 1 月收益", "pct", "21 个交易日总收益（前复权）"),
  trend("动量", "ret3m", "近 3 月收益", "pct", "63 个交易日总收益（前复权）"),
  trend("动量", "ret6m", "近 6 月收益", "pct", "126 个交易日总收益（前复权）"),
  trend("动量", "ret12m", "近 12 月收益", "pct", "252 个交易日总收益（前复权）"),
  trend("动量", "mom12_1", "12−1 动量", "pct", "截止日前 12 个月到前 1 个月的总收益，剔除最近一个月"),
  trend("动量", "dist52wHigh", "距 52 周高点", "pct", "收盘价 / 252 个交易日内最高收盘价 − 1；0 表示创新高"),
  trend("风险", "vol60d", "60 日年化波动率", "pct", "60 个日对数收益的标准差 × √252"),
  trend("风险", "beta252d", "Beta（252 日）", "multiple", "对标普 500 指数基金日收益回归的斜率，至少需要 200 个重叠交易日"),
  trend("风险", "maxDrawdown12m", "12 月最大回撤", "pct", "252 个交易日内收盘价相对此前最高点的最大跌幅"),

  technical("sma20", "20 日均线", "perShare", "截止日前 20 个交易日收盘均价"),
  technical("sma60", "60 日均线", "perShare", "截止日前 60 个交易日收盘均价"),
  technical("smaBias20", "20 日均线偏离", "pct", "收盘价 / 20 日均线 − 1"),
  technical("rsi14", "RSI（14）", "number", "Wilder 平滑 14 日相对强弱，0–100"),
  technical("macdDif", "MACD DIF", "perShare", "EMA12 − EMA26"),
  technical("macdDea", "MACD DEA", "perShare", "DIF 的 9 日 EMA"),
  technical("macdHist", "MACD 柱", "perShare", "DIF − DEA"),

  insider("netBuyRatio", "内部人净买入比例", "multiple", "近 6 个月 (买入股数−卖出股数)/(买+卖)；只计公开市场 P/S，不足 3 笔不出值"),
  insider("buyBreadth", "内部人买入广度", "number", "近 6 个月含公开市场买入的申报份数"),
  insider("buyShares", "内部人买入股数", "shares", "近 6 个月公开市场买入（P）股数合计"),
  insider("sellShares", "内部人卖出股数", "shares", "近 6 个月公开市场卖出（S）股数合计"),
  insider("netShares", "内部人净买入股数", "shares", "近 6 个月买入股数 − 卖出股数"),
  insider("buyTxns", "内部人买入笔数", "number", "近 6 个月公开市场买入笔数"),
  insider("sellTxns", "内部人卖出笔数", "number", "近 6 个月公开市场卖出笔数"),

  institutional("ownershipPct", "机构持股比例", "pct", "13F 机构合计持股 / 截止日可见总股本（拆股归一，不含期权）；稀疏覆盖期不出值"),
  institutional("ownershipChgQoQ", "机构持股环比", "pct", "13F 机构合计持股相对上一报告期变化率（拆股归一）；需当期与上期均达全市场覆盖门槛"),
  institutional("holderCount", "持仓机构家数", "number", "当期 13F 持有该股正股的机构总数（不含纯期权持仓）"),
  institutional("hhi", "机构持仓集中度（HHI）", "multiple", "Σ(w_i²)，w_i 为单家机构占全部机构持股比例；越接近 1 越集中"),
  institutional("totalValue", "机构合计持仓市值", "money", "当期 13F 机构持有正股报告市值之和（美元）"),
];

const BY_ID = new Map(INDICATORS.map((d) => [d.id, d]));

export function getIndicator(id: string): RegisteredIndicator | undefined {
  return BY_ID.get(id);
}

/** 只发给浏览器的公开字段 */
export function publicIndicator(d: RegisteredIndicator): IndicatorDef {
  return { id: d.id, label: d.label, path: d.path, unit: d.unit, params: d.params, note: d.note };
}

export const DEFAULT_PERIOD: PeriodSpec = { kind: "latestFY" };
export const DEFAULT_BASIS: Basis = "single";
export const DEFAULT_AS_OF: AsOfSpec = { kind: "latest" };
export const DEFAULT_RANGE: RangeSpec = { kind: "preset", preset: "1y" };
export const DEFAULT_ADJUST: PriceAdjust = "forward";

/** 金额、股数类指标可选显示单位 */
export const takesScale = (def: Pick<IndicatorDef, "unit">) => def.unit === "money" || def.unit === "shares";

/** 填上该指标需要、但请求里缺省的参数，并丢弃它不接受的参数 */
export function normalizeParams(def: IndicatorDef, params: ColumnParams): ColumnParams {
  const out: ColumnParams = {};
  if (def.params.includes("period")) out.period = params.period ?? DEFAULT_PERIOD;
  if (def.params.includes("basis") && out.period && (out.period.kind === "latestQ" || out.period.kind === "FQ")) {
    out.basis = params.basis ?? DEFAULT_BASIS;
  }
  if (def.params.includes("asOf")) out.asOf = params.asOf ?? DEFAULT_AS_OF;
  if (def.params.includes("range")) out.range = params.range ?? DEFAULT_RANGE;
  if (def.params.includes("adjust")) out.adjust = params.adjust ?? DEFAULT_ADJUST;
  if (takesScale(def) && params.scale && params.scale !== "auto") out.scale = params.scale;
  return out;
}

export function periodLabel(p: PeriodSpec, tr: Tr = identityTr): string {
  switch (p.kind) {
    case "latestFY": return tr("最新年报");
    case "latestQ": return tr("最新一期");
    case "FY": return tr("FY{year} 年报", { year: p.year });
    case "FQ": return `FY${p.year} Q${p.q}`;
  }
}

export function basisLabel(b: Basis, tr: Tr = identityTr): string {
  return b === "ttm" ? "TTM" : tr("单季");
}

export const RANGE_PRESET_LABELS: Record<RangePreset, string> = {
  "1m": "近 1 月", "3m": "近 3 月", "6m": "近 6 月", ytd: "今年以来", "1y": "近 1 年", "3y": "近 3 年", "5y": "近 5 年",
};

export const SCALE_LABELS: Record<Scale, string> = { auto: "自动", raw: "原值", k: "千", m: "百万", b: "十亿" };

export function asOfLabel(a: AsOfSpec, tr: Tr = identityTr): string {
  return a.kind === "latest" ? tr("最新") : tr("截至 {date}", { date: a.date });
}

export function rangeLabel(r: RangeSpec, tr: Tr = identityTr): string {
  return r.kind === "preset" ? tr(RANGE_PRESET_LABELS[r.preset]) : tr("{from} 至 {to}", { from: r.from, to: r.to });
}

/** 列头第二行：报告期 · 口径 · 截止日 / 区间 · 复权 */
export function columnParamLabel(params: ColumnParams, tr: Tr = identityTr): string {
  const parts: string[] = [];
  if (params.period) parts.push(periodLabel(params.period, tr));
  if (params.basis) parts.push(basisLabel(params.basis, tr));
  if (params.asOf) parts.push(asOfLabel(params.asOf, tr));
  if (params.range) parts.push(rangeLabel(params.range, tr));
  if (params.adjust) parts.push(params.adjust === "none" ? tr("不复权") : tr("前复权"));
  return parts.join(" · ");
}

export const UNIT_LABELS: Record<IndicatorUnit, string> = {
  money: "美元",
  pct: "%",
  perShare: "美元/股",
  shares: "股",
  multiple: "倍",
  number: "",
  text: "",
  date: "",
};

export type IndicatorTreeNode = { label: string; children: IndicatorTreeNode[]; indicators: IndicatorDef[] };

/** 按 path 组装成树，保持登记顺序 */
export function buildIndicatorTree(defs: readonly IndicatorDef[]): IndicatorTreeNode {
  const root: IndicatorTreeNode = { label: "", children: [], indicators: [] };
  for (const d of defs) {
    let node = root;
    for (const seg of d.path) {
      let child = node.children.find((c) => c.label === seg);
      if (!child) {
        child = { label: seg, children: [], indicators: [] };
        node.children.push(child);
      }
      node = child;
    }
    node.indicators.push(d);
  }
  return root;
}
