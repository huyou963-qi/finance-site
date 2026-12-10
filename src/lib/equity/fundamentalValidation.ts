/**
 * 美股底层财报数据完整性与自洽性校验引擎（L1 表内会计自洽 + L2 跨期/跨表/派生项校验）。
 *
 * 纯函数实现，不直接访问数据库，供只读体检脚本（scripts/equity/audit-fundamentals-integrity.ts）、
 * 单测与后续后台诊断/日批门禁复用。
 *
 * 设计原则：
 * - 区分 Hard Error（会计/时间/物理上不可能成立，或显著拆股/口径错位）与 Soft Warning（可能由真实业务事件触发，需复核）；
 * - 兼容一般企业、银行、保险、券商、REIT 五类报表格式，以及负股东权益、少数股东权益、夹层权益、多股类公司等正常会计现象；
 * - 仅报告可核验的偏差与诊断指标，绝不自动篡改或猜测修补数据。
 */

import { calendarQuarterLabel } from "./secFundamentals";
import { shiftFinancialQuarter } from "./industryFinancials";
import { detectStatementProfile, type StatementLines, type StatementProfile } from "./statementTemplate";

export type ValidationLayer = "L1" | "L2";
export type ValidationSeverity = "error" | "warning";
export type ValidationCategory =
  | "identity"
  | "scale_split"
  | "derivation"
  | "continuity"
  | "cross_table";

export type ValidationRuleMeta = {
  id: string;
  layer: ValidationLayer;
  category: ValidationCategory;
  defaultSeverity: ValidationSeverity;
  title: string;
  description: string;
};

export const FUNDAMENTAL_VALIDATION_RULES: readonly ValidationRuleMeta[] = [
  {
    id: "L1_IMPOSSIBLE_VALUE",
    layer: "L1",
    category: "identity",
    defaultSeverity: "error",
    title: "非有限值或不可能为负/非正的基础科目",
    description: "资产总计/流通股本/加权股数必须为正，总负债/现金/长期债务/流动资产/流动负债不可为负，所有数值必须有限。",
  },
  {
    id: "L1_BALANCE_SHEET_IDENTITY",
    layer: "L1",
    category: "identity",
    defaultSeverity: "error",
    title: "资产负债表恒等式偏差",
    description: "资产总计应等于负债合计 + 股东权益（含少数股东权益与夹层权益）；同时核对负债与权益总计是否等于资产总计。",
  },
  {
    id: "L1_PART_EXCEEDS_WHOLE",
    layer: "L1",
    category: "identity",
    defaultSeverity: "error",
    title: "子项超过合计数",
    description: "现金/流动资产不应超过总资产，流动负债不应超过总负债，长期债务不应大幅超过总负债。",
  },
  {
    id: "L1_GROSS_PROFIT_IDENTITY",
    layer: "L1",
    category: "identity",
    defaultSeverity: "warning",
    title: "毛利恒等式偏差（营收 − 成本 ≠ 毛利）",
    description: "营业收入减去营业成本应与毛利润一致；偏差过大通常说明 headline 营收与 lines 明细走了不同标签口径。",
  },
  {
    id: "L1_MARGIN_CONSISTENCY_AND_BOUNDS",
    layer: "L1",
    category: "derivation",
    defaultSeverity: "error",
    title: "利润率口径不一致或边界越界",
    description: "营收非正时不应产出利润率；headline 毛利率/营业利润率应与 lines 金额重算一致；毛利率不应超过 105%。",
  },
  {
    id: "L1_EPS_NET_INCOME_CONSISTENCY",
    layer: "L1",
    category: "scale_split",
    defaultSeverity: "error",
    title: "EPS 与 净利润 / 股本 严重偏离",
    description: "核对 EPS 与归母净利润（或归属普通股净利润）/ 股本的量级与符号，专门捕捉拆股归一错位、Q4 差分污染与单位错误。",
  },
  {
    id: "L1_SHARES_HEADLINE_VS_LINES",
    layer: "L1",
    category: "scale_split",
    defaultSeverity: "error",
    title: "期末流通股本与加权平均股数刻度不一致",
    description: "sharesOutstanding 与 lines 中的 sharesBasic/sharesDiluted 走两条独立拆股归一链，比值异常说明其中一条链错位。",
  },
  {
    id: "L1_OUTFLOW_SIGN_ANOMALY",
    layer: "L1",
    category: "derivation",
    defaultSeverity: "warning",
    title: "现金流出科目符号异常",
    description: "站内约定 capex/dividendsPaid/buybackPaid 以正数表示现金流出（FCF = OCF − CapEx），显著负值会反向放大 FCF 或收益率。",
  },
  {
    id: "L1_PRETAX_TAX_NETINCOME_IDENTITY",
    layer: "L1",
    category: "identity",
    defaultSeverity: "warning",
    title: "税前利润 − 所得税 与净利润偏离",
    description: "在无终止经营损益时，税前利润减所得税应接近含少数股东净利润，偏离过大提示利润表跨标签或差分口径错位。",
  },
  {
    id: "L2_PIT_DATE_LOGIC",
    layer: "L2",
    category: "continuity",
    defaultSeverity: "error",
    title: "财季日期、标签或 PIT 首披露日异常",
    description: "检查缺失 fiscalDate、重复 fiscalDate、period 与财季日期不符、firstReportedAt 早于 fiscalDate 或滞后超过 180 天。",
  },
  {
    id: "L2_QUARTER_SEQUENCE_GAP",
    layer: "L2",
    category: "continuity",
    defaultSeverity: "warning",
    title: "季度时间序列断档或重叠",
    description: "相邻季度间隔 <65 天为重叠异常，近 5 年内间隔 >125 天会破坏滚动 TTM 与同比计算。",
  },
  {
    id: "L2_SPLIT_SCALE_STALE_WINDOW",
    layer: "L2",
    category: "scale_split",
    defaultSeverity: "error",
    title: "拆股除权后财报股本/EPS 仍停留在拆前刻度",
    description: "equity_split 存在晚于最新财季的拆股事件时，日线收盘价已拆后，若财报未同步重述会导致市值与估值倍数错 N 倍。",
  },
  {
    id: "L2_MARKET_CAP_CROSS_CHECK",
    layer: "L2",
    category: "cross_table",
    defaultSeverity: "error",
    title: "现价 × 财报股本 与主档市值显著偏离",
    description: "交叉核对 EquityDailyBar.close × sharesOutstanding 与 EquitySecurity.marketCap，识别拆股错位、ADR 比例、外币混入与股本脏值。",
  },
  {
    id: "L2_SHARES_JUMP_WITHOUT_SPLIT",
    layer: "L2",
    category: "scale_split",
    defaultSeverity: "warning",
    title: "相邻季度股本剧烈跳变（疑似漏归一拆股）",
    description: "库内 sharesOutstanding 应已统一至最新拆股刻度，若相邻季出现接近整数倍的大幅跳变，说明后向拆股归一失效或被脏点毒化。",
  },
  {
    id: "L2_Q4_DIFF_ANOMALY",
    layer: "L2",
    category: "derivation",
    defaultSeverity: "warning",
    title: "Q4 差分推导异常或四季之和与年报不符",
    description: "核对连续四季之和与 FY 年报快照差异，以及 Q4 相对同财年 Q1–Q3 的异常突变（捕捉 10-K 重述但 YTD9 未重述导致的差分污染）。",
  },
  {
    id: "L2_YOY_CONSISTENCY",
    layer: "L2",
    category: "derivation",
    defaultSeverity: "warning",
    title: "存储的同比值与序列重算结果不一致",
    description: "检查落库的 revenueYoY / epsYoY 与同序列上年同季重算结果是否偏离超过 2 个百分点。",
  },
  {
    id: "L2_ISSUER_REPORT_INTEGRITY",
    layer: "L2",
    category: "cross_table",
    defaultSeverity: "error",
    title: "外国发行人/年报主体（issuer_financial_report）校验异常",
    description: "检查报告起止期时长与频率匹配、申报日不早于期末、资产负债表恒等式与资本开支符号。",
  },
] as const;

export type ValidationRuleId = (typeof FUNDAMENTAL_VALIDATION_RULES)[number]["id"];

export type ValidationIssue = {
  ruleId: ValidationRuleId;
  layer: ValidationLayer;
  severity: ValidationSeverity;
  category: ValidationCategory;
  symbol: string;
  period?: string;
  fiscalDate?: string;
  profile: StatementProfile;
  message: string;
  metrics?: Record<string, number | string | boolean | null>;
};

export type QuarterlySnapshotInput = {
  period: string;
  fiscalDate: string | null;
  fiscalQuarter: number | null;
  firstReportedAt: string | null;
  revenue: number | null;
  revenueYoY: number | null;
  grossMargin: number | null;
  opMargin: number | null;
  netIncome: number | null;
  eps: number | null;
  epsYoY: number | null;
  ocf: number | null;
  capex: number | null;
  dividendsPaid: number | null;
  buybackPaid: number | null;
  totalAssets: number | null;
  totalLiabilities: number | null;
  equity: number | null;
  longTermDebt: number | null;
  cash: number | null;
  sharesOutstanding: number | null;
  lines?: StatementLines;
};

export type AnnualSnapshotInput = {
  period: string;
  fiscalDate: string | null;
  revenue: number | null;
  netIncome: number | null;
  ocf: number | null;
  capex: number | null;
};

export type SplitInput = {
  exDate: string;
  ratio: number;
};

export type LatestPriceInput = {
  date: string;
  close: number;
};

export type SecurityContextInput = {
  symbol: string;
  cik?: string | null;
  gicsSector?: string | null;
  marketCap?: number | null;
  marketCapAsOf?: string | null;
  isSp500?: boolean;
  isMultiClass?: boolean;
};

export type CompanyValidationInput = {
  security: SecurityContextInput;
  quarters: QuarterlySnapshotInput[];
  annuals?: AnnualSnapshotInput[];
  splits?: SplitInput[];
  latestPrice?: LatestPriceInput | null;
  /** 仅扫描最近 N 个季度（0 或未提供表示全历史）。跨期计算仍读取全序列，避免切断同比/Q4 上下文。 */
  recentQuarters?: number;
  /** 仅用于近 5 年断档判定的参考日期（YYYY-MM-DD），默认取最新季或今天。 */
  asOfDate?: string;
};

export type SymbolValidationResult = {
  symbol: string;
  profile: StatementProfile;
  isSp500: boolean;
  quartersChecked: number;
  totalQuarters: number;
  errorCount: number;
  warningCount: number;
  issues: ValidationIssue[];
};

export type IssuerReportInput = {
  cik: string;
  symbol?: string | null;
  frequency: string;
  periodStart: string;
  periodEnd: string;
  filedAt: string;
  accession: string;
  form: string;
  currency: string;
  taxonomy: string;
  fields: Record<string, number | undefined>;
};

export type ValidationSummary = {
  companiesAudited: number;
  sp500Audited: number;
  companiesWithErrors: number;
  companiesWithWarningsOnly: number;
  companiesClean: number;
  sp500WithErrors: number;
  sp500Clean: number;
  totalErrors: number;
  totalWarnings: number;
  issuerReportErrors: number;
  issuerReportWarnings: number;
  byRule: Record<string, { layer: ValidationLayer; errors: number; warnings: number; symbols: number }>;
  byCategory: Record<ValidationCategory, { errors: number; warnings: number }>;
  byProfile: Record<StatementProfile, { companies: number; withErrors: number; errors: number; warnings: number }>;
  topOffenders: Array<{
    symbol: string;
    profile: StatementProfile;
    isSp500: boolean;
    errorCount: number;
    warningCount: number;
    rules: string[];
  }>;
};

const DAY_MS = 86_400_000;
const INTEGER_SPLIT_FACTORS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 28, 30, 40, 50, 100];

function dateMs(iso: string): number {
  return Date.parse(`${iso}T00:00:00Z`);
}

function diffDays(earlierIso: string, laterIso: string): number {
  return Math.round((dateMs(laterIso) - dateMs(earlierIso)) / DAY_MS);
}

function isFiniteNum(v: number | null | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function round4(v: number): number {
  return Math.round(v * 1e4) / 1e4;
}

function looksLikeIntegerSplitRatio(ratio: number): number | null {
  if (!Number.isFinite(ratio) || ratio <= 0) return null;
  const mag = ratio >= 1 ? ratio : 1 / ratio;
  for (const f of INTEGER_SPLIT_FACTORS) {
    if (Math.abs(mag / f - 1) <= 0.1) return ratio >= 1 ? f : round4(1 / f);
  }
  return null;
}

function addIssue(
  out: ValidationIssue[],
  params: Omit<ValidationIssue, "layer">,
): void {
  const layer: ValidationLayer = params.ruleId.startsWith("L1_") ? "L1" : "L2";
  out.push({ layer, ...params });
}

/** 校验单个季度快照的 L1 规则（表内会计自洽、边界与内部一致性） */
function checkQuarterL1(
  q: QuarterlySnapshotInput,
  symbol: string,
  profile: StatementProfile,
  isMultiClass: boolean,
  issues: ValidationIssue[],
): void {
  const lines = q.lines ?? {};
  const ctx = { symbol, period: q.period, fiscalDate: q.fiscalDate ?? undefined, profile };

  // 1) 非有限值与不可能为负/非正的基础科目
  const numericFields: Array<[string, number | null | undefined]> = [
    ["revenue", q.revenue],
    ["revenueYoY", q.revenueYoY],
    ["grossMargin", q.grossMargin],
    ["opMargin", q.opMargin],
    ["netIncome", q.netIncome],
    ["eps", q.eps],
    ["epsYoY", q.epsYoY],
    ["ocf", q.ocf],
    ["capex", q.capex],
    ["dividendsPaid", q.dividendsPaid],
    ["buybackPaid", q.buybackPaid],
    ["totalAssets", q.totalAssets],
    ["totalLiabilities", q.totalLiabilities],
    ["equity", q.equity],
    ["longTermDebt", q.longTermDebt],
    ["cash", q.cash],
    ["sharesOutstanding", q.sharesOutstanding],
  ];
  for (const [name, val] of numericFields) {
    if (val != null && !Number.isFinite(val)) {
      addIssue(issues, {
        ...ctx,
        ruleId: "L1_IMPOSSIBLE_VALUE",
        severity: "error",
        category: "identity",
        message: `${name} 为非有限值（NaN/Infinity）`,
        metrics: { field: name, value: String(val) },
      });
    }
  }
  const mustBePositive: Array<[string, number | null | undefined]> = [
    ["totalAssets", q.totalAssets],
    ["sharesOutstanding", q.sharesOutstanding],
    ["lines.sharesBasic", lines.sharesBasic],
    ["lines.sharesDiluted", lines.sharesDiluted],
  ];
  for (const [name, val] of mustBePositive) {
    if (isFiniteNum(val) && val <= 0) {
      addIssue(issues, {
        ...ctx,
        ruleId: "L1_IMPOSSIBLE_VALUE",
        severity: "error",
        category: "identity",
        message: `${name} 非正（${val}）`,
        metrics: { field: name, value: val },
      });
    }
  }
  const mustBeNonNegative: Array<[string, number | null | undefined]> = [
    ["totalLiabilities", q.totalLiabilities],
    ["cash", q.cash],
    ["longTermDebt", q.longTermDebt],
    ["lines.currentAssets", lines.currentAssets],
    ["lines.currentLiabilities", lines.currentLiabilities],
  ];
  for (const [name, val] of mustBeNonNegative) {
    if (isFiniteNum(val) && val < -1) {
      addIssue(issues, {
        ...ctx,
        ruleId: "L1_IMPOSSIBLE_VALUE",
        severity: "error",
        category: "identity",
        message: `${name} 为负（${val}）`,
        metrics: { field: name, value: val },
      });
    }
  }

  // 2) 资产负债表恒等式
  if (isFiniteNum(q.totalAssets) && q.totalAssets > 0) {
    if (isFiniteNum(lines.liabilitiesAndEquity)) {
      const diff = Math.abs(lines.liabilitiesAndEquity - q.totalAssets);
      const rel = diff / q.totalAssets;
      if (rel > 0.01 && diff > 1e6) {
        addIssue(issues, {
          ...ctx,
          ruleId: "L1_BALANCE_SHEET_IDENTITY",
          severity: "error",
          category: "identity",
          message: `资产总计与负债及权益总计不相等（偏差 ${round4(rel * 100)}%）`,
          metrics: {
            totalAssets: q.totalAssets,
            liabilitiesAndEquity: lines.liabilitiesAndEquity,
            relDiff: round4(rel),
          },
        });
      }
    }

    if (isFiniteNum(q.totalLiabilities) && isFiniteNum(q.equity)) {
      const nci = isFiniteNum(lines.noncontrollingInterest) ? lines.noncontrollingInterest : 0;
      const tempEq = isFiniteNum(lines.temporaryEquity) ? lines.temporaryEquity : 0;
      const candidates: number[] = [
        q.totalLiabilities + q.equity,
        q.totalLiabilities + q.equity + nci,
        q.totalLiabilities + q.equity + tempEq,
        q.totalLiabilities + q.equity + nci + tempEq,
      ];
      if (isFiniteNum(lines.totalEquity)) {
        candidates.push(q.totalLiabilities + lines.totalEquity);
        candidates.push(q.totalLiabilities + lines.totalEquity + tempEq);
      }
      let bestRhs = candidates[0]!;
      let bestDiff = Math.abs(bestRhs - q.totalAssets);
      for (const c of candidates.slice(1)) {
        const d = Math.abs(c - q.totalAssets);
        if (d < bestDiff) {
          bestDiff = d;
          bestRhs = c;
        }
      }
      const rel = bestDiff / q.totalAssets;
      if (rel > 0.01 && bestDiff > 1e6) {
        const liabAndEqMatchesAssets =
          isFiniteNum(lines.liabilitiesAndEquity) &&
          Math.abs(lines.liabilitiesAndEquity - q.totalAssets) / q.totalAssets <= 0.01;
        const missingCustomMezzanine =
          liabAndEqMatchesAssets && bestRhs < q.totalAssets && !isFiniteNum(lines.temporaryEquity);
        addIssue(issues, {
          ...ctx,
          ruleId: "L1_BALANCE_SHEET_IDENTITY",
          severity: missingCustomMezzanine ? "warning" : rel > 0.05 ? "error" : "warning",
          category: "identity",
          message: missingCustomMezzanine
            ? `资产 ≠ 负债 + 权益（最佳口径偏差 ${round4(rel * 100)}%，但负债及权益总计与资产相等，疑似夹层权益使用自定义标签）`
            : `资产 ≠ 负债 + 权益（最佳口径偏差 ${round4(rel * 100)}%）`,
          metrics: {
            totalAssets: q.totalAssets,
            totalLiabilities: q.totalLiabilities,
            equity: q.equity,
            liabilitiesAndEquity: lines.liabilitiesAndEquity ?? null,
            noncontrollingInterest: lines.noncontrollingInterest ?? null,
            temporaryEquity: lines.temporaryEquity ?? null,
            bestRhs,
            relDiff: round4(rel),
          },
        });
      }
    }

    // 3) 子项超过合计
    if (isFiniteNum(lines.currentAssets) && lines.currentAssets > q.totalAssets * 1.01 && lines.currentAssets - q.totalAssets > 1e6) {
      addIssue(issues, {
        ...ctx,
        ruleId: "L1_PART_EXCEEDS_WHOLE",
        severity: "error",
        category: "identity",
        message: `流动资产超过资产总计（${round4(lines.currentAssets / q.totalAssets)}x）`,
        metrics: { currentAssets: lines.currentAssets, totalAssets: q.totalAssets },
      });
    }
    if (isFiniteNum(q.cash) && q.cash > q.totalAssets * 1.01 && q.cash - q.totalAssets > 1e6) {
      addIssue(issues, {
        ...ctx,
        ruleId: "L1_PART_EXCEEDS_WHOLE",
        severity: "error",
        category: "identity",
        message: `现金及等价物超过资产总计（${round4(q.cash / q.totalAssets)}x）`,
        metrics: { cash: q.cash, totalAssets: q.totalAssets },
      });
    }
  }

  if (isFiniteNum(q.totalLiabilities) && q.totalLiabilities > 0) {
    if (isFiniteNum(lines.currentLiabilities) && lines.currentLiabilities > q.totalLiabilities * 1.01 && lines.currentLiabilities - q.totalLiabilities > 1e6) {
      addIssue(issues, {
        ...ctx,
        ruleId: "L1_PART_EXCEEDS_WHOLE",
        severity: "error",
        category: "identity",
        message: `流动负债超过总负债（${round4(lines.currentLiabilities / q.totalLiabilities)}x）`,
        metrics: { currentLiabilities: lines.currentLiabilities, totalLiabilities: q.totalLiabilities },
      });
    }
    if (isFiniteNum(q.longTermDebt) && q.longTermDebt > q.totalLiabilities * 1.05 && q.longTermDebt - q.totalLiabilities > 1e6) {
      const ratio = q.longTermDebt / q.totalLiabilities;
      addIssue(issues, {
        ...ctx,
        ruleId: "L1_PART_EXCEEDS_WHOLE",
        severity: ratio > 1.25 ? "error" : "warning",
        category: "identity",
        message: `长期债务超过总负债（${round4(ratio)}x）`,
        metrics: { longTermDebt: q.longTermDebt, totalLiabilities: q.totalLiabilities, ratio: round4(ratio) },
      });
    }
  }

  // 4) 利润表毛利恒等式（营收 - 成本 ≈ 毛利；保险公司 costOfRevenue 仅涵盖非保单服务子项，豁免）
  if (
    profile !== "insurer" &&
    isFiniteNum(q.revenue) &&
    Math.abs(q.revenue) > 1e6 &&
    isFiniteNum(lines.costOfRevenue) &&
    isFiniteNum(lines.grossProfit)
  ) {
    const impliedGross = q.revenue - lines.costOfRevenue;
    const base = Math.max(Math.abs(q.revenue), Math.abs(lines.grossProfit));
    const diff = Math.abs(impliedGross - lines.grossProfit);
    const rel = diff / base;
    if (rel > 0.05 && diff > 1e6) {
      addIssue(issues, {
        ...ctx,
        ruleId: "L1_GROSS_PROFIT_IDENTITY",
        severity: rel > 0.25 ? "error" : "warning",
        category: "identity",
        message: `营收 − 营业成本 与毛利润偏差 ${round4(rel * 100)}%`,
        metrics: {
          revenue: q.revenue,
          costOfRevenue: lines.costOfRevenue,
          grossProfit: lines.grossProfit,
          impliedGross,
          relDiff: round4(rel),
        },
      });
    }
  }

  // 5) 利润率口径一致性与边界
  if (isFiniteNum(q.revenue) && q.revenue <= 0 && (isFiniteNum(q.grossMargin) || isFiniteNum(q.opMargin))) {
    addIssue(issues, {
      ...ctx,
      ruleId: "L1_MARGIN_CONSISTENCY_AND_BOUNDS",
      severity: "error",
      category: "derivation",
      message: `营收非正（${q.revenue}）却存在非空毛利率/营业利润率`,
      metrics: { revenue: q.revenue, grossMargin: q.grossMargin, opMargin: q.opMargin },
    });
  }
  if (isFiniteNum(q.revenue) && q.revenue > 0) {
    if (isFiniteNum(q.grossMargin) && isFiniteNum(lines.grossProfit)) {
      const expected = lines.grossProfit / q.revenue;
      const diff = Math.abs(q.grossMargin - expected);
      if (diff > 0.01) {
        addIssue(issues, {
          ...ctx,
          ruleId: "L1_MARGIN_CONSISTENCY_AND_BOUNDS",
          severity: "error",
          category: "derivation",
          message: `headline 毛利率（${round4(q.grossMargin)}）与 lines.grossProfit/revenue（${round4(expected)}）不一致`,
          metrics: { grossMargin: q.grossMargin, expected: round4(expected), diff: round4(diff) },
        });
      }
    }
    if (isFiniteNum(q.opMargin) && isFiniteNum(lines.operatingIncome)) {
      const expected = lines.operatingIncome / q.revenue;
      const diff = Math.abs(q.opMargin - expected);
      if (diff > 0.01) {
        addIssue(issues, {
          ...ctx,
          ruleId: "L1_MARGIN_CONSISTENCY_AND_BOUNDS",
          severity: "error",
          category: "derivation",
          message: `headline 营业利润率（${round4(q.opMargin)}）与 lines.operatingIncome/revenue（${round4(expected)}）不一致`,
          metrics: { opMargin: q.opMargin, expected: round4(expected), diff: round4(diff) },
        });
      }
    }
    if (isFiniteNum(q.grossMargin) && q.grossMargin > 1.05 && q.revenue > 1e6) {
      addIssue(issues, {
        ...ctx,
        ruleId: "L1_MARGIN_CONSISTENCY_AND_BOUNDS",
        severity: "error",
        category: "derivation",
        message: `毛利率超过 105%（${round4(q.grossMargin * 100)}%），疑似营收与毛利标签口径错配`,
        metrics: { revenue: q.revenue, grossMargin: round4(q.grossMargin) },
      });
    } else if (isFiniteNum(q.grossMargin) && q.grossMargin < -2.0 && q.revenue > 1e7) {
      addIssue(issues, {
        ...ctx,
        ruleId: "L1_MARGIN_CONSISTENCY_AND_BOUNDS",
        severity: "warning",
        category: "derivation",
        message: `毛利率极端为负（${round4(q.grossMargin * 100)}%）`,
        metrics: { revenue: q.revenue, grossMargin: round4(q.grossMargin) },
      });
    }
    if (isFiniteNum(q.opMargin) && (q.opMargin > 1.5 || q.opMargin < -5.0) && q.revenue > 1e7) {
      addIssue(issues, {
        ...ctx,
        ruleId: "L1_MARGIN_CONSISTENCY_AND_BOUNDS",
        severity: "warning",
        category: "derivation",
        message: `营业利润率落入极端区间（${round4(q.opMargin * 100)}%）`,
        metrics: { revenue: q.revenue, opMargin: round4(q.opMargin) },
      });
    }
  }

  // 6) EPS × 股本 vs 净利润交叉核对（抓拆股错位 & Q4 差分污染）
  const incomeForEps = isFiniteNum(lines.netIncomeCommon) ? lines.netIncomeCommon : q.netIncome;
  const epsShares =
    (isFiniteNum(lines.sharesDiluted) && lines.sharesDiluted > 0 ? lines.sharesDiluted : null) ??
    (isFiniteNum(lines.sharesBasic) && lines.sharesBasic > 0 ? lines.sharesBasic : null) ??
    (isFiniteNum(q.sharesOutstanding) && q.sharesOutstanding > 0 ? q.sharesOutstanding : null);

  if (
    isFiniteNum(incomeForEps) &&
    Math.abs(incomeForEps) >= 1e6 &&
    isFiniteNum(q.eps) &&
    Math.abs(q.eps) >= 0.05 &&
    epsShares != null
  ) {
    const expectedEps = incomeForEps / epsShares;
    if (Math.abs(expectedEps) >= 0.05) {
      const signMismatch =
        Math.sign(q.eps) !== Math.sign(incomeForEps) &&
        Math.abs(incomeForEps) > Math.max(1e7, Math.abs(lines.preferredDividends ?? 0) * 2) &&
        !isFiniteNum(lines.discontinuedOperations);
      const magRatio = Math.abs(q.eps / expectedEps);
      const usingWeightedShares = isFiniteNum(lines.sharesDiluted) || isFiniteNum(lines.sharesBasic);
      // 多股类且仅 fallback 到单类 sharesOutstanding 时放宽为 warning
      const singleClassFallback = !usingWeightedShares && isMultiClass;
      if (signMismatch || magRatio > 1.8 || magRatio < 0.55) {
        const severe = !singleClassFallback && (magRatio > 3.5 || magRatio < 0.28 || (signMismatch && Math.abs(q.eps - expectedEps) / Math.abs(expectedEps) > 2));
        addIssue(issues, {
          ...ctx,
          ruleId: "L1_EPS_NET_INCOME_CONSISTENCY",
          severity: severe ? "error" : "warning",
          category: "scale_split",
          message: signMismatch
            ? `EPS（${q.eps}）与净利润/股本（${round4(expectedEps)}）符号相反`
            : `EPS（${q.eps}）与净利润/股本（${round4(expectedEps)}）量级偏离 ${round4(magRatio)}x`,
          metrics: {
            eps: q.eps,
            expectedEps: round4(expectedEps),
            incomeUsed: incomeForEps,
            sharesUsed: epsShares,
            sharesSource: usingWeightedShares ? "weighted_lines" : "sharesOutstanding",
            magRatio: round4(magRatio),
            isMultiClass,
          },
        });
      }
    }
  }

  // 7) 期末流通股本 vs 加权平均股数两条拆股归一链一致性
  const weightedShares =
    (isFiniteNum(lines.sharesBasic) && lines.sharesBasic > 0 ? lines.sharesBasic : null) ??
    (isFiniteNum(lines.sharesDiluted) && lines.sharesDiluted > 0 ? lines.sharesDiluted : null);
  if (isFiniteNum(q.sharesOutstanding) && q.sharesOutstanding > 0 && weightedShares != null) {
    const sRatio = q.sharesOutstanding / weightedShares;
    if (sRatio > 1.8 || sRatio < 0.55) {
      const severe = !isMultiClass && (sRatio > 2.5 || sRatio < 0.4);
      addIssue(issues, {
        ...ctx,
        ruleId: "L1_SHARES_HEADLINE_VS_LINES",
        severity: severe ? "error" : "warning",
        category: "scale_split",
        message: `期末流通股本与加权股数比值异常（${round4(sRatio)}x），疑似拆股归一链不一致${isMultiClass ? "（多股类公司）" : ""}`,
        metrics: {
          sharesOutstanding: q.sharesOutstanding,
          weightedShares,
          ratio: round4(sRatio),
          isMultiClass,
        },
      });
    }
  }

  // 8) 现金流出项符号异常（站内约定正数流出）
  const outflowChecks: Array<[string, number | null]> = [
    ["capex", q.capex],
    ["dividendsPaid", q.dividendsPaid],
    ["buybackPaid", q.buybackPaid],
  ];
  for (const [name, val] of outflowChecks) {
    if (isFiniteNum(val) && val < -1e6) {
      addIssue(issues, {
        ...ctx,
        ruleId: "L1_OUTFLOW_SIGN_ANOMALY",
        severity: "warning",
        category: "derivation",
        message: `${name} 为显著负数（${val}），可能为符号反向或净额标签污染 FCF/收益率`,
        metrics: { field: name, value: val },
      });
    }
  }

  // 9) 税前利润 − 所得税 ≈ 净利润（无终止经营时）
  const niTotal = isFiniteNum(lines.netIncomeIncludingNci) ? lines.netIncomeIncludingNci : q.netIncome;
  if (
    isFiniteNum(lines.pretaxIncome) &&
    isFiniteNum(lines.incomeTax) &&
    isFiniteNum(niTotal) &&
    !isFiniteNum(lines.discontinuedOperations)
  ) {
    const expectedNi = lines.pretaxIncome - lines.incomeTax;
    const base = Math.max(Math.abs(lines.pretaxIncome), Math.abs(niTotal));
    const diff = Math.abs(expectedNi - niTotal);
    if (base > 1e7 && diff > 5e6 && diff / base > 0.15) {
      addIssue(issues, {
        ...ctx,
        ruleId: "L1_PRETAX_TAX_NETINCOME_IDENTITY",
        severity: "warning",
        category: "identity",
        message: `税前利润 − 所得税 与净利润偏离 ${round4((diff / base) * 100)}%`,
        metrics: {
          pretaxIncome: lines.pretaxIncome,
          incomeTax: lines.incomeTax,
          expectedNi,
          netIncome: niTotal,
          relDiff: round4(diff / base),
        },
      });
    }
  }
}

/**
 * 校验单家公司在库内的完整财报快照（L1 表内自洽 + L2 跨期/跨表/拆股/差分校验）。
 */
export function validateCompanyFundamentals(input: CompanyValidationInput): SymbolValidationResult {
  const { security, annuals = [], splits = [], latestPrice = null } = input;
  const symbol = security.symbol.toUpperCase();
  const isSp500 = Boolean(security.isSp500);
  const isMultiClass = Boolean(security.isMultiClass);

  // 按 fiscalDate 升序排列（缺 fiscalDate 的排前并先报错）
  const sorted = [...input.quarters].sort((a, b) => {
    if (!a.fiscalDate && !b.fiscalDate) return a.period.localeCompare(b.period);
    if (!a.fiscalDate) return -1;
    if (!b.fiscalDate) return 1;
    return a.fiscalDate.localeCompare(b.fiscalDate) || a.period.localeCompare(b.period);
  });

  const profile = detectStatementProfile(sorted);
  const issues: ValidationIssue[] = [];

  const recentLimit = input.recentQuarters && input.recentQuarters > 0 ? input.recentQuarters : sorted.length;
  const checkFromIdx = Math.max(0, sorted.length - recentLimit);
  const checkedPeriodSet = new Set(sorted.slice(checkFromIdx).map((q) => q.period));

  // ── L1 逐季表内校验 & L2 PIT 日期/标签校验 ──
  const seenFiscalDates = new Map<string, string>();
  for (let i = 0; i < sorted.length; i++) {
    const q = sorted[i]!;
    const inWindow = i >= checkFromIdx;

    if (!q.fiscalDate) {
      if (inWindow) {
        addIssue(issues, {
          ruleId: "L2_PIT_DATE_LOGIC",
          severity: "error",
          category: "continuity",
          symbol,
          period: q.period,
          profile,
          message: `季度 ${q.period} 缺少 fiscalDate`,
        });
      }
      continue;
    }

    const dupPeriod = seenFiscalDates.get(q.fiscalDate);
    if (dupPeriod && (inWindow || checkedPeriodSet.has(dupPeriod))) {
      addIssue(issues, {
        ruleId: "L2_PIT_DATE_LOGIC",
        severity: "error",
        category: "continuity",
        symbol,
        period: q.period,
        fiscalDate: q.fiscalDate,
        profile,
        message: `同一财季截止日 ${q.fiscalDate} 重复存在于 ${dupPeriod} 与 ${q.period}`,
        metrics: { duplicatePeriods: `${dupPeriod},${q.period}` },
      });
    } else {
      seenFiscalDates.set(q.fiscalDate, q.period);
    }

    if (!inWindow) continue;

    // L1 全部规则
    checkQuarterL1(q, symbol, profile, isMultiClass, issues);

    // period 标签与实际财季末对齐检查
    const canonical = calendarQuarterLabel(q.fiscalDate);
    if (canonical !== q.period) {
      addIssue(issues, {
        ruleId: "L2_PIT_DATE_LOGIC",
        severity: "warning",
        category: "continuity",
        symbol,
        period: q.period,
        fiscalDate: q.fiscalDate,
        profile,
        message: `季度标签 ${q.period} 与财季末 ${q.fiscalDate} 标准标签 ${canonical} 不一致`,
        metrics: { storedPeriod: q.period, canonicalPeriod: canonical },
      });
    }

    // PIT firstReportedAt 逻辑检查
    if (q.firstReportedAt) {
      const lag = diffDays(q.fiscalDate, q.firstReportedAt);
      if (lag < 0) {
        addIssue(issues, {
          ruleId: "L2_PIT_DATE_LOGIC",
          severity: "error",
          category: "continuity",
          symbol,
          period: q.period,
          fiscalDate: q.fiscalDate,
          profile,
          message: `首披露日（${q.firstReportedAt}）早于财季截止日（${q.fiscalDate}）`,
          metrics: { firstReportedAt: q.firstReportedAt, lagDays: lag },
        });
      } else if (lag > 180) {
        addIssue(issues, {
          ruleId: "L2_PIT_DATE_LOGIC",
          severity: "warning",
          category: "continuity",
          symbol,
          period: q.period,
          fiscalDate: q.fiscalDate,
          profile,
          message: `首披露日滞后财季末 ${lag} 天（>180 天），疑似换 tag 后取了次年对比列 filed 日`,
          metrics: { firstReportedAt: q.firstReportedAt, lagDays: lag },
        });
      }
    }

    if (q.fiscalQuarter != null && (q.fiscalQuarter < 1 || q.fiscalQuarter > 4)) {
      addIssue(issues, {
        ruleId: "L2_QUARTER_SEQUENCE_GAP",
        severity: "error",
        category: "continuity",
        symbol,
        period: q.period,
        fiscalDate: q.fiscalDate,
        profile,
        message: `fiscalQuarter 越界（${q.fiscalQuarter}）`,
      });
    }
  }

  // ── L2 序列连续性、相邻股本跳变、YoY 一致性 ──
  const withDates = sorted.filter((q): q is QuarterlySnapshotInput & { fiscalDate: string } => Boolean(q.fiscalDate));
  const latestFiscalDate = withDates.at(-1)?.fiscalDate ?? null;
  const refDateIso = input.asOfDate ?? latestFiscalDate ?? new Date().toISOString().slice(0, 10);
  const fiveYearsAgoMs = dateMs(refDateIso) - 5 * 365 * DAY_MS;

  const byPeriod = new Map(withDates.map((q) => [q.period, q]));
  let recentGapCount = 0;
  let worstGapDays = 0;
  let worstGapRange = "";

  for (let i = 1; i < withDates.length; i++) {
    const prev = withDates[i - 1]!;
    const curr = withDates[i]!;
    const inWindow = checkedPeriodSet.has(curr.period);
    const gap = diffDays(prev.fiscalDate, curr.fiscalDate);

    if (inWindow && gap > 0 && gap < 65) {
      addIssue(issues, {
        ruleId: "L2_QUARTER_SEQUENCE_GAP",
        severity: "error",
        category: "continuity",
        symbol,
        period: curr.period,
        fiscalDate: curr.fiscalDate,
        profile,
        message: `相邻财季间隔仅 ${gap} 天（${prev.period}/${prev.fiscalDate} → ${curr.period}/${curr.fiscalDate}），疑似重复/错标财季`,
        metrics: { prevPeriod: prev.period, prevFiscalDate: prev.fiscalDate, gapDays: gap },
      });
    } else if (inWindow && gap > 125 && dateMs(curr.fiscalDate) >= fiveYearsAgoMs) {
      recentGapCount += 1;
      if (gap > worstGapDays) {
        worstGapDays = gap;
        worstGapRange = `${prev.period}(${prev.fiscalDate})→${curr.period}(${curr.fiscalDate})`;
      }
    }

    // 相邻季度股本跳变（抓漏归一拆股）
    if (
      inWindow &&
      gap >= 65 &&
      gap <= 140 &&
      isFiniteNum(prev.sharesOutstanding) &&
      prev.sharesOutstanding > 0 &&
      isFiniteNum(curr.sharesOutstanding) &&
      curr.sharesOutstanding > 0
    ) {
      const ratio = curr.sharesOutstanding / prev.sharesOutstanding;
      if (ratio > 2.5 || ratio < 0.4) {
        const integerSplit = looksLikeIntegerSplitRatio(ratio);
        addIssue(issues, {
          ruleId: "L2_SHARES_JUMP_WITHOUT_SPLIT",
          severity: integerSplit != null ? "error" : "warning",
          category: "scale_split",
          symbol,
          period: curr.period,
          fiscalDate: curr.fiscalDate,
          profile,
          message:
            integerSplit != null
              ? `相邻季股本跳变 ${round4(ratio)}x（接近整数拆股比 ${integerSplit}），疑似拆股归一失效`
              : `相邻季股本大幅变动 ${round4(ratio)}x（${prev.period} → ${curr.period}）`,
          metrics: {
            prevPeriod: prev.period,
            prevShares: prev.sharesOutstanding,
            currShares: curr.sharesOutstanding,
            ratio: round4(ratio),
            suspectedSplitFactor: integerSplit,
          },
        });
      }
    }
  }

  if (recentGapCount > 0) {
    addIssue(issues, {
      ruleId: "L2_QUARTER_SEQUENCE_GAP",
      severity: "warning",
      category: "continuity",
      symbol,
      profile,
      message: `近 5 年内存在 ${recentGapCount} 处季度断档（最大间隔 ${worstGapDays} 天：${worstGapRange}），会影响滚动 TTM`,
      metrics: { recentGapCount, worstGapDays, worstGapRange },
    });
  }

  // YoY 存储值与序列重算值一致性
  for (let i = 0; i < withDates.length; i++) {
    const curr = withDates[i]!;
    if (!checkedPeriodSet.has(curr.period)) continue;

    // 匹配 330–400 天前上年同季
    let priorByDate: (QuarterlySnapshotInput & { fiscalDate: string }) | null = null;
    for (let j = i - 1; j >= 0; j--) {
      const gap = diffDays(withDates[j]!.fiscalDate, curr.fiscalDate);
      if (gap >= 330 && gap <= 400) {
        priorByDate = withDates[j]!;
        break;
      }
      if (gap > 400) break;
    }

    if (
      isFiniteNum(curr.revenueYoY) &&
      isFiniteNum(curr.revenue) &&
      priorByDate &&
      isFiniteNum(priorByDate.revenue) &&
      priorByDate.revenue !== 0
    ) {
      const expected = curr.revenue / priorByDate.revenue - 1;
      const diff = Math.abs(curr.revenueYoY - expected);
      if (diff > 0.02) {
        addIssue(issues, {
          ruleId: "L2_YOY_CONSISTENCY",
          severity: "warning",
          category: "derivation",
          symbol,
          period: curr.period,
          fiscalDate: curr.fiscalDate,
          profile,
          message: `存储的 revenueYoY（${round4(curr.revenueYoY)}）与序列重算（${round4(expected)}）偏离 ${round4(diff * 100)}pp`,
          metrics: { field: "revenueYoY", stored: round4(curr.revenueYoY), expected: round4(expected) },
        });
      }
    }

    if (isFiniteNum(curr.epsYoY) && isFiniteNum(curr.eps) && /^\d{4}Q[1-4]$/.test(curr.period)) {
      const priorByPeriod = byPeriod.get(shiftFinancialQuarter(curr.period, -4));
      if (priorByPeriod && isFiniteNum(priorByPeriod.eps) && priorByPeriod.eps !== 0) {
        const expected = curr.eps / priorByPeriod.eps - 1;
        const diff = Math.abs(curr.epsYoY - expected);
        if (diff > 0.02) {
          addIssue(issues, {
            ruleId: "L2_YOY_CONSISTENCY",
            severity: "warning",
            category: "derivation",
            symbol,
            period: curr.period,
            fiscalDate: curr.fiscalDate,
            profile,
            message: `存储的 epsYoY（${round4(curr.epsYoY)}）与序列重算（${round4(expected)}）偏离 ${round4(diff * 100)}pp`,
            metrics: { field: "epsYoY", stored: round4(curr.epsYoY), expected: round4(expected) },
          });
        }
      }
    }
  }

  // ── L2 Q4 差分污染校验（① 对比 FY 快照；② 对比同财年 Q1–Q3） ──
  const annualByFiscalDate = new Map<string, AnnualSnapshotInput>();
  for (const a of annuals) {
    if (a.fiscalDate) annualByFiscalDate.set(a.fiscalDate, a);
  }

  const q4RevRatioByIdx = new Map<number, number>();
  for (let i = 3; i < withDates.length; i++) {
    const q4 = withDates[i]!;
    const group = withDates.slice(i - 3, i + 1);
    const span = diffDays(group[0]!.fiscalDate, q4.fiscalDate);
    if (span < 240 || span > 300) continue;
    let contiguous = true;
    for (let k = 1; k < 4; k++) {
      const g = diffDays(group[k - 1]!.fiscalDate, group[k]!.fiscalDate);
      if (g < 65 || g > 125) {
        contiguous = false;
        break;
      }
    }
    if (!contiguous) continue;

    // ① 若同财季末存在 FY 快照，校验四季之和 vs FY
    const fy = annualByFiscalDate.get(q4.fiscalDate);
    if (fy && checkedPeriodSet.has(q4.period)) {
      const fieldsToCompare: Array<["revenue" | "netIncome" | "ocf" | "capex", string]> = [
        ["revenue", "营业收入"],
        ["netIncome", "归母净利润"],
        ["ocf", "经营现金流"],
        ["capex", "资本开支"],
      ];
      for (const [field, label] of fieldsToCompare) {
        const fyVal = fy[field];
        const qVals = group.map((r) => r[field]);
        if (!isFiniteNum(fyVal) || qVals.some((v) => !isFiniteNum(v))) continue;
        const sum4 = (qVals as number[]).reduce((a, b) => a + b, 0);
        const base = Math.max(Math.abs(fyVal), Math.abs(sum4));
        const diff = Math.abs(sum4 - fyVal);
        if (base > 1e7 && diff > 5e6 && diff / base > 0.05) {
          const rel = diff / base;
          addIssue(issues, {
            ruleId: "L2_Q4_DIFF_ANOMALY",
            severity: rel > 0.2 ? "error" : "warning",
            category: "derivation",
            symbol,
            period: q4.period,
            fiscalDate: q4.fiscalDate,
            profile,
            message: `${label}四季之和与 ${fy.period} 年报偏离 ${round4(rel * 100)}%`,
            metrics: { field, sum4, fyVal, relDiff: round4(rel), fyPeriod: fy.period },
          });
        }
      }
    }

    // ② 无 FY 快照也能抓的 Q4 相对 Q1–Q3 异常突变（典型 10-K 重述但 YTD9 未重述）
    if (q4.fiscalQuarter === 4) {
      const q13Rev = group.slice(0, 3).map((r) => r.revenue);
      if (q13Rev.every((v): v is number => isFiniteNum(v) && v > 0) && isFiniteNum(q4.revenue)) {
        const avg13 = (q13Rev[0]! + q13Rev[1]! + q13Rev[2]!) / 3;
        if (avg13 > 1e7) {
          const q4Ratio = q4.revenue / avg13;
          q4RevRatioByIdx.set(i, q4Ratio);
          if (checkedPeriodSet.has(q4.period)) {
            if (q4.revenue < 0) {
              addIssue(issues, {
                ruleId: "L2_Q4_DIFF_ANOMALY",
                severity: "error",
                category: "derivation",
                symbol,
                period: q4.period,
                fiscalDate: q4.fiscalDate,
                profile,
                message: `Q1–Q3 营收均为正（均值 ${Math.round(avg13)}），但 Q4 营收为负（${q4.revenue}），高度疑似 FY−YTD9 重述错位`,
                metrics: { field: "revenue", q4: q4.revenue, avgQ13: Math.round(avg13), q4ToAvg13: round4(q4Ratio) },
              });
            } else {
              // 对比上一年 Q4 的季节性比例，避免对强季节性零售/农资公司误报
              const priorYearRatio = i >= 4 ? q4RevRatioByIdx.get(i - 4) : undefined;
              const abnormalVsSeason =
                priorYearRatio != null && priorYearRatio > 0
                  ? q4Ratio / priorYearRatio > 3.0 || q4Ratio / priorYearRatio < 0.33
                  : q4Ratio > 5.0 || q4Ratio < 0.1;
              if ((q4Ratio > 4.0 || q4Ratio < 0.15) && abnormalVsSeason) {
                addIssue(issues, {
                  ruleId: "L2_Q4_DIFF_ANOMALY",
                  severity: "warning",
                  category: "derivation",
                  symbol,
                  period: q4.period,
                  fiscalDate: q4.fiscalDate,
                  profile,
                  message: `Q4 营收相对 Q1–Q3 均值异常突变（${round4(q4Ratio)}x），疑似差分口径变化或重述不同步`,
                  metrics: {
                    field: "revenue",
                    q4: q4.revenue,
                    avgQ13: Math.round(avg13),
                    q4ToAvg13: round4(q4Ratio),
                    priorYearQ4ToAvg13: priorYearRatio != null ? round4(priorYearRatio) : null,
                  },
                });
              }
            }
          }
        }
      }

      const q13Capex = group.slice(0, 3).map((r) => r.capex);
      if (
        checkedPeriodSet.has(q4.period) &&
        q13Capex.every((v): v is number => isFiniteNum(v) && v > 0) &&
        isFiniteNum(q4.capex)
      ) {
        const avgCapex = (q13Capex[0]! + q13Capex[1]! + q13Capex[2]!) / 3;
        if (avgCapex > 1e6 && q4.capex < -avgCapex * 0.5) {
          addIssue(issues, {
            ruleId: "L2_Q4_DIFF_ANOMALY",
            severity: "warning",
            category: "derivation",
            symbol,
            period: q4.period,
            fiscalDate: q4.fiscalDate,
            profile,
            message: `Q1–Q3 资本开支均为正流出，但 Q4 差分得显著负值（${q4.capex}），疑似 10-K 与 YTD9 口径不一致`,
            metrics: { field: "capex", q4: q4.capex, avgQ13: Math.round(avgCapex) },
          });
        }
      }
    }
  }

  // ── L2 拆股空窗期检查 & 现价×股本 vs 主档市值交叉校验 ──
  const latestQ = withDates.at(-1) ?? null;
  if (latestQ) {
    const postSplits = splits
      .filter(
        (s) =>
          s.exDate > latestQ.fiscalDate &&
          isFiniteNum(s.ratio) &&
          s.ratio > 0 &&
          (s.ratio >= 1.5 || s.ratio <= 0.67),
      )
      .sort((a, b) => a.exDate.localeCompare(b.exDate));

    const cumSplit = postSplits.reduce((acc, s) => acc * s.ratio, 1);

    let computedMcap: number | null = null;
    if (
      latestPrice &&
      isFiniteNum(latestPrice.close) &&
      latestPrice.close > 0 &&
      isFiniteNum(latestQ.sharesOutstanding) &&
      latestQ.sharesOutstanding > 0
    ) {
      computedMcap = latestPrice.close * latestQ.sharesOutstanding;
    }

    const refMcap =
      isFiniteNum(security.marketCap) && security.marketCap > 0 ? security.marketCap : null;
    const mcapRatio = computedMcap != null && refMcap != null ? computedMcap / refMcap : null;

    let splitScaleConfirmed = false;
    if (postSplits.length > 0) {
      // 如果最新一季的首披露日也早于拆股日，则该季报在披露时尚未发生拆股，大概率处于拆前刻度
      const latestExDate = postSplits.at(-1)!.exDate;
      const reportedBeforeSplit = !latestQ.firstReportedAt || latestQ.firstReportedAt < latestExDate;
      const matchesSplitMismatch =
        mcapRatio != null &&
        (Math.abs(mcapRatio * cumSplit - 1) <= 0.25 || Math.abs(mcapRatio / cumSplit - 1) <= 0.25);

      if (reportedBeforeSplit || matchesSplitMismatch) {
        splitScaleConfirmed = matchesSplitMismatch;
        addIssue(issues, {
          ruleId: "L2_SPLIT_SCALE_STALE_WINDOW",
          severity: matchesSplitMismatch ? "error" : "warning",
          category: "scale_split",
          symbol,
          period: latestQ.period,
          fiscalDate: latestQ.fiscalDate,
          profile,
          message: matchesSplitMismatch
            ? `最新财季（${latestQ.fiscalDate}）后发生 ${round4(cumSplit)}x 拆股（${latestExDate}），且现价×财报股本与主档市值偏差 ${round4(mcapRatio!)}x，确认财报股本仍在拆前刻度`
            : `最新财季（${latestQ.fiscalDate}）后发生 ${round4(cumSplit)}x 拆股（${latestExDate}），待拆后新季报入库前存在刻度错位风险`,
          metrics: {
            latestFiscalDate: latestQ.fiscalDate,
            firstReportedAt: latestQ.firstReportedAt,
            splitExDate: latestExDate,
            cumSplitRatio: round4(cumSplit),
            mcapRatio: mcapRatio != null ? round4(mcapRatio) : null,
          },
        });
      }
    }

    // 现价 × 股本 vs 主档市值交叉核对（若已确认由拆股空窗导致则不重复报 error）
    const priceFreshVsQuarter =
      latestPrice != null && Math.abs(diffDays(latestQ.fiscalDate, latestPrice.date)) <= 240;
    const mcapFreshVsPrice =
      latestPrice != null &&
      (!security.marketCapAsOf || Math.abs(diffDays(security.marketCapAsOf, latestPrice.date)) <= 180);

    if (mcapRatio != null && priceFreshVsQuarter && mcapFreshVsPrice && !splitScaleConfirmed) {
      if (!isMultiClass) {
        if (mcapRatio > 1.35 || mcapRatio < 0.74) {
          addIssue(issues, {
            ruleId: "L2_MARKET_CAP_CROSS_CHECK",
            severity: mcapRatio > 2.0 || mcapRatio < 0.5 ? "error" : "warning",
            category: "cross_table",
            symbol,
            period: latestQ.period,
            fiscalDate: latestQ.fiscalDate,
            profile,
            message: `现价 × 财报股本 与主档市值比值为 ${round4(mcapRatio)}x（疑似股本刻度/ADR/外币/多股类口径问题）`,
            metrics: {
              close: latestPrice!.close,
              closeDate: latestPrice!.date,
              sharesOutstanding: latestQ.sharesOutstanding,
              computedMarketCap: Math.round(computedMcap!),
              profileMarketCap: Math.round(refMcap!),
              ratio: round4(mcapRatio),
            },
          });
        }
      } else if (mcapRatio > 1.5 || mcapRatio < 0.05) {
        addIssue(issues, {
          ruleId: "L2_MARKET_CAP_CROSS_CHECK",
          severity: mcapRatio > 3.0 ? "error" : "warning",
          category: "cross_table",
          symbol,
          period: latestQ.period,
          fiscalDate: latestQ.fiscalDate,
          profile,
          message: `多股类标的现价 × 财报股本 与主档市值比值异常（${round4(mcapRatio)}x）`,
          metrics: {
            close: latestPrice!.close,
            sharesOutstanding: latestQ.sharesOutstanding,
            computedMarketCap: Math.round(computedMcap!),
            profileMarketCap: Math.round(refMcap!),
            ratio: round4(mcapRatio),
            isMultiClass: true,
          },
        });
      }
    }
  }

  let errorCount = 0;
  let warningCount = 0;
  for (const issue of issues) {
    if (issue.severity === "error") errorCount += 1;
    else warningCount += 1;
  }

  return {
    symbol,
    profile,
    isSp500,
    quartersChecked: sorted.length - checkFromIdx,
    totalQuarters: sorted.length,
    errorCount,
    warningCount,
    issues,
  };
}

/** 校验 mds.issuer_financial_report（外国发行人 20-F/6-K 及仅年报主体）最新版本的底层完整性 */
export function validateIssuerReports(reports: readonly IssuerReportInput[]): ValidationIssue[] {
  // 每个 (cik, frequency, periodEnd) 取最新版本（filedAt 降序，accession 降序）
  const latestByKey = new Map<string, IssuerReportInput>();
  for (const r of reports) {
    const key = `${r.cik}|${r.frequency}|${r.periodEnd}`;
    const prev = latestByKey.get(key);
    if (
      !prev ||
      r.filedAt > prev.filedAt ||
      (r.filedAt === prev.filedAt && r.accession > prev.accession)
    ) {
      latestByKey.set(key, r);
    }
  }

  const issues: ValidationIssue[] = [];
  for (const r of latestByKey.values()) {
    const symbol = r.symbol?.toUpperCase() || `CIK:${r.cik}`;
    const period = `${r.frequency}:${r.periodEnd}`;
    const ctx = {
      ruleId: "L2_ISSUER_REPORT_INTEGRITY" as const,
      category: "cross_table" as const,
      symbol,
      period,
      fiscalDate: r.periodEnd,
      profile: "general" as const,
    };

    const days = diffDays(r.periodStart, r.periodEnd) + 1;
    if (days <= 0) {
      addIssue(issues, {
        ...ctx,
        severity: "error",
        message: `报告起止日期倒挂（${r.periodStart} → ${r.periodEnd}）`,
        metrics: { cik: r.cik, accession: r.accession, form: r.form, days },
      });
    } else {
      const badDuration =
        (r.frequency === "Q" && (days < 65 || days > 110)) ||
        (r.frequency === "H" && (days < 150 || days > 210)) ||
        (r.frequency === "FY" && (days < 330 || days > 390));
      if (badDuration) {
        addIssue(issues, {
          ...ctx,
          severity: "error",
          message: `频率 ${r.frequency} 与报告天数（${days} 天）不匹配`,
          metrics: { cik: r.cik, accession: r.accession, form: r.form, periodStart: r.periodStart, days },
        });
      }
    }

    if (r.filedAt < r.periodEnd) {
      addIssue(issues, {
        ...ctx,
        severity: "error",
        message: `申报日（${r.filedAt}）早于报告期末（${r.periodEnd}）`,
        metrics: { cik: r.cik, accession: r.accession, filedAt: r.filedAt },
      });
    }

    const f = r.fields;
    if (isFiniteNum(f.totalAssets) && f.totalAssets <= 0) {
      addIssue(issues, {
        ...ctx,
        severity: "error",
        message: `资产总计非正（${f.totalAssets} ${r.currency}）`,
        metrics: { cik: r.cik, accession: r.accession, currency: r.currency, totalAssets: f.totalAssets },
      });
    }
    if (isFiniteNum(f.totalLiabilities) && f.totalLiabilities < -1) {
      addIssue(issues, {
        ...ctx,
        severity: "error",
        message: `总负债为负（${f.totalLiabilities} ${r.currency}）`,
        metrics: { cik: r.cik, accession: r.accession, currency: r.currency, totalLiabilities: f.totalLiabilities },
      });
    }
    if (isFiniteNum(f.cash) && f.cash < -1) {
      // IFRS (IAS 7) 允许将活期银行透支计入现金及等价物，净额可为负（如 RCI）；US-GAAP 保持硬错误。
      const isIfrs = r.taxonomy.toLowerCase().startsWith("ifrs");
      addIssue(issues, {
        ...ctx,
        severity: isIfrs ? "warning" : "error",
        message: isIfrs
          ? `IFRS 现金及等价物为负（${f.cash} ${r.currency}，可能含银行透支）`
          : `现金为负（${f.cash} ${r.currency}）`,
        metrics: { cik: r.cik, accession: r.accession, currency: r.currency, taxonomy: r.taxonomy, cash: f.cash },
      });
    }

    if (isFiniteNum(f.totalAssets) && f.totalAssets > 0) {
      const lAndE = isFiniteNum(f.liabilitiesAndEquity) ? f.liabilitiesAndEquity : null;
      const lAndEMatches = lAndE != null && Math.abs(lAndE - f.totalAssets) / f.totalAssets <= 0.01;
      if (lAndE != null && !lAndEMatches && Math.abs(lAndE - f.totalAssets) > 1e6) {
        addIssue(issues, {
          ...ctx,
          severity: "error",
          message: `外国发行人资产总计与负债及权益总计不相等（偏差 ${round4((Math.abs(lAndE - f.totalAssets) / f.totalAssets) * 100)}%，${r.currency}/${r.taxonomy}）`,
          metrics: {
            cik: r.cik,
            accession: r.accession,
            currency: r.currency,
            taxonomy: r.taxonomy,
            totalAssets: f.totalAssets,
            liabilitiesAndEquity: lAndE,
          },
        });
      }

      if (isFiniteNum(f.totalLiabilities) && isFiniteNum(f.equity)) {
        const nci = isFiniteNum(f.noncontrollingInterest) ? f.noncontrollingInterest : 0;
        const tempEq = isFiniteNum(f.temporaryEquity) ? f.temporaryEquity : 0;
        const totalEq = isFiniteNum(f.totalEquity) ? f.totalEquity : null;
        const cands = [
          f.totalLiabilities + f.equity,
          f.totalLiabilities + f.equity + nci,
          f.totalLiabilities + f.equity + tempEq,
          f.totalLiabilities + f.equity + nci + tempEq,
        ];
        if (totalEq != null) cands.push(f.totalLiabilities + totalEq, f.totalLiabilities + totalEq + tempEq);
        let bestDiff = Infinity;
        let bestRhs = cands[0]!;
        for (const c of cands) {
          const d = Math.abs(c - f.totalAssets);
          if (d < bestDiff) {
            bestDiff = d;
            bestRhs = c;
          }
        }
        const rel = bestDiff / f.totalAssets;
        if (rel > 0.01 && bestDiff > 1e6) {
          // 报表总计本身平（lAndE === totalAssets）且缺口为正（总计略高于负债+普通权益）多为旧版未映射夹层权益，降级为 warning
          const missingMezzanineOnly = lAndEMatches && bestRhs < f.totalAssets && tempEq === 0;
          addIssue(issues, {
            ...ctx,
            severity: rel > 0.05 && !missingMezzanineOnly ? "error" : "warning",
            message: missingMezzanineOnly
              ? `外国发行人资产负债表总计平但缺夹层/少数股东明细（差 ${round4(rel * 100)}%，${r.currency}/${r.taxonomy}）`
              : `外国发行人资产负债表不平（偏差 ${round4(rel * 100)}%，${r.currency}/${r.taxonomy}）`,
            metrics: {
              cik: r.cik,
              accession: r.accession,
              currency: r.currency,
              taxonomy: r.taxonomy,
              totalAssets: f.totalAssets,
              bestRhs,
              temporaryEquity: f.temporaryEquity ?? null,
              liabilitiesAndEquity: lAndE,
              relDiff: round4(rel),
            },
          });
        }
      }
    }

    if (isFiniteNum(f.capex) && f.capex < -1e6) {
      addIssue(issues, {
        ...ctx,
        severity: "warning",
        category: "derivation",
        message: `外国发行人资本开支为显著负数（${f.capex} ${r.currency}）`,
        metrics: { cik: r.cik, accession: r.accession, currency: r.currency, capex: f.capex },
      });
    }
  }

  return issues;
}

/** 汇总全量校验结果为管理报告结构 */
export function summarizeValidation(
  results: readonly SymbolValidationResult[],
  issuerIssues: readonly ValidationIssue[] = [],
  topN = 30,
): ValidationSummary {
  const byRule: ValidationSummary["byRule"] = {};
  const ruleSymbols = new Map<string, Set<string>>();
  const byCategory: ValidationSummary["byCategory"] = {
    identity: { errors: 0, warnings: 0 },
    scale_split: { errors: 0, warnings: 0 },
    derivation: { errors: 0, warnings: 0 },
    continuity: { errors: 0, warnings: 0 },
    cross_table: { errors: 0, warnings: 0 },
  };
  const byProfile: ValidationSummary["byProfile"] = {
    general: { companies: 0, withErrors: 0, errors: 0, warnings: 0 },
    bank: { companies: 0, withErrors: 0, errors: 0, warnings: 0 },
    insurer: { companies: 0, withErrors: 0, errors: 0, warnings: 0 },
    broker: { companies: 0, withErrors: 0, errors: 0, warnings: 0 },
    reit: { companies: 0, withErrors: 0, errors: 0, warnings: 0 },
  };

  let sp500Audited = 0;
  let companiesWithErrors = 0;
  let companiesWithWarningsOnly = 0;
  let companiesClean = 0;
  let sp500WithErrors = 0;
  let sp500Clean = 0;
  let totalErrors = 0;
  let totalWarnings = 0;

  const tallyIssue = (issue: ValidationIssue) => {
    const entry = byRule[issue.ruleId] ?? { layer: issue.layer, errors: 0, warnings: 0, symbols: 0 };
    if (issue.severity === "error") {
      entry.errors += 1;
      byCategory[issue.category].errors += 1;
    } else {
      entry.warnings += 1;
      byCategory[issue.category].warnings += 1;
    }
    byRule[issue.ruleId] = entry;
    const set = ruleSymbols.get(issue.ruleId) ?? new Set<string>();
    set.add(issue.symbol);
    ruleSymbols.set(issue.ruleId, set);
  };

  for (const r of results) {
    const p = byProfile[r.profile];
    p.companies += 1;
    p.errors += r.errorCount;
    p.warnings += r.warningCount;
    if (r.errorCount > 0) p.withErrors += 1;

    totalErrors += r.errorCount;
    totalWarnings += r.warningCount;

    if (r.isSp500) sp500Audited += 1;
    if (r.errorCount > 0) {
      companiesWithErrors += 1;
      if (r.isSp500) sp500WithErrors += 1;
    } else if (r.warningCount > 0) {
      companiesWithWarningsOnly += 1;
    } else {
      companiesClean += 1;
      if (r.isSp500) sp500Clean += 1;
    }

    for (const issue of r.issues) tallyIssue(issue);
  }

  let issuerReportErrors = 0;
  let issuerReportWarnings = 0;
  for (const issue of issuerIssues) {
    tallyIssue(issue);
    if (issue.severity === "error") {
      issuerReportErrors += 1;
      totalErrors += 1;
    } else {
      issuerReportWarnings += 1;
      totalWarnings += 1;
    }
  }

  for (const [ruleId, set] of ruleSymbols) {
    if (byRule[ruleId]) byRule[ruleId]!.symbols = set.size;
  }

  const topOffenders = [...results]
    .filter((r) => r.errorCount > 0 || r.warningCount > 0)
    .sort(
      (a, b) =>
        Number(b.isSp500) - Number(a.isSp500) ||
        b.errorCount - a.errorCount ||
        b.warningCount - a.warningCount ||
        a.symbol.localeCompare(b.symbol),
    )
    .slice(0, topN)
    .map((r) => ({
      symbol: r.symbol,
      profile: r.profile,
      isSp500: r.isSp500,
      errorCount: r.errorCount,
      warningCount: r.warningCount,
      rules: [...new Set(r.issues.map((i) => `${i.ruleId}(${i.severity})`))],
    }));

  return {
    companiesAudited: results.length,
    sp500Audited,
    companiesWithErrors,
    companiesWithWarningsOnly,
    companiesClean,
    sp500WithErrors,
    sp500Clean,
    totalErrors,
    totalWarnings,
    issuerReportErrors,
    issuerReportWarnings,
    byRule,
    byCategory,
    byProfile,
    topOffenders,
  };
}
