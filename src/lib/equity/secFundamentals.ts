import { fetchSecJson } from "./secEdgar";
import { issuerReportedCashCapex } from "./issuerCashCapex";
import { SEC_PREDECESSORS, mergeSecPredecessorFacts } from "./secPredecessors";
import { assertCompanyFactsCik, isolateQuarterFacts, type QuarterSource } from "./secQuarterIntegrity";
import { reportedDurationDifference, reportedDurationSum } from "./secReportedFlows";
import { statementSupplementFlows, STATEMENT_CAPEX_ROLES, TOTAL_OPERATING_REVENUE_CIKS } from "./secStatementSupplement";
import { extractRawXbrlSupplements, type RawXbrlSupplements } from "./secXbrlRawSupplement";
import { STATEMENT_LINE_TAGS } from "./statementLineTags";
import { statementLineKind, type StatementLines } from "./statementTemplate";
import {
  checkSharesAgainstReferences,
  type SharesAnomaly,
  type SharesSource,
} from "./sharesValidation";
/**
 * SEC EDGAR XBRL companyfacts → 三大报表标准化字段（免密钥）。
 * https://data.sec.gov/api/xbrl/companyfacts/CIK##########.json
 *
 * 标准化策略：不同公司在 10-Q/10-K 中的报表科目名称各异，这里统一映射到
 * 固定的 US-GAAP XBRL tag 集（利润表/资产负债表/现金流量表各取若干核心科目），
 * 每个标准化字段配一组候选 tag 按优先级回退，跨公司口径一致。
 */

export type SecFundamentalSnapshot = {
  period: string;
  asOf: string;
  revenue: number | null;
  revenueYoY: number | null;
  eps: number | null;
  epsYoY: number | null;
  grossMargin: number | null;
  opMargin: number | null;
};

export type SecFactPoint = {
  sourceCik?: number;
  start?: string;
  end?: string;
  val?: number;
  form?: string;
  fp?: string;
  filed?: string;
  frame?: string;
  accn?: string;
  fy?: number;
};

type SecConcept = {
  units?: Record<string, SecFactPoint[]>;
};

// SEC 公平访问要求 UA 带真实域名联系邮箱。www.sec.gov/files/* 会拒绝 @localhost（403）；
// data.sec.gov/* 虽宽松，统一用合规 UA。可用 SEC_USER_AGENT 环境变量覆盖。


function padCik(cik: string): string {
  return cik.replace(/\D/g, "").padStart(10, "0");
}

function yoy(curr: number | null, prev: number | null): number | null {
  if (curr == null || prev == null || prev === 0) return null;
  return curr / prev - 1;
}

function pickUnitPoints(concept: SecConcept | undefined, unitKeys: string[]): SecFactPoint[] {
  if (!concept?.units) return [];
  for (const u of unitKeys) {
    const pts = concept.units[u];
    if (Array.isArray(pts) && pts.length) return pts;
  }
  return [];
}

function latestAnnual(points: SecFactPoint[]): SecFactPoint | null {
  const annual = points
    .filter((p) => p.form === "10-K" || p.fp === "FY")
    .filter((p) => typeof p.end === "string" && typeof p.val === "number")
    .sort((a, b) => String(b.end).localeCompare(String(a.end)));
  return annual[0] ?? null;
}

function priorAnnual(points: SecFactPoint[], latestEnd: string): SecFactPoint | null {
  const annual = points
    .filter((p) => p.form === "10-K" || p.fp === "FY")
    .filter((p) => typeof p.end === "string" && typeof p.val === "number")
    .filter((p) => String(p.end) < latestEnd)
    .sort((a, b) => String(b.end).localeCompare(String(a.end)));
  return annual[0] ?? null;
}

function periodFromEnd(end: string): string {
  const y = end.slice(0, 4);
  return `${y}FY`;
}

function firstConcept(
  gaap: Record<string, SecConcept>,
  names: string[],
): SecConcept | undefined {
  for (const n of names) {
    if (gaap[n]) return gaap[n];
  }
  return undefined;
}

/**
 * companyfacts 单文件常有数 MB（大盘股 4–20MB），慢链路下 10s 不够；
 * 批量深历史回填走 `SEC_FETCH_TIMEOUT_MS`（或显式 timeoutMs）放宽，
 * 页面懒回补路径保持 10s 默认以免拖住渲染。
 */
export async function fetchSecCompanyFacts(
  cik: string,
  opts: {
    timeoutMs?: number;
    /** 读取 companyfacts 的来源（默认 data.sec.gov）；离线回填传入 SEC 全量归档的读取器 */
    load?: (paddedCik: string) => Promise<unknown>;
  } = {},
): Promise<unknown> {
  const timeoutMs =
    opts.timeoutMs ?? (Number(process.env.SEC_FETCH_TIMEOUT_MS) || 10_000);
  const load = opts.load ?? ((padded: string) => fetchSecJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${padded}.json`, timeoutMs));
  let facts = await load(padCik(cik));
  assertCompanyFactsCik(facts, cik);
  // 只顺序读取已核实的法定/会计前身（每家公司最多2个）；旧主体只补生效日前。
  for (const rule of SEC_PREDECESSORS.filter(r => r.current === Number(cik))) {
    try {
      const predecessor = await load(padCik(String(rule.predecessor)));
      assertCompanyFactsCik(predecessor, String(rule.predecessor));
      facts = mergeSecPredecessorFacts(facts, predecessor, true);
    } catch {
      // 历史补充失败不阻止当前主体日批更新；已有历史仍由补空writer保留。
      console.warn(`SEC前身财报暂不可用 current=${Number(cik)} predecessor=${rule.predecessor}`);
    }
  }
  return facts;
}

export function mergeExxonPredecessorFacts(current: unknown, predecessor: unknown): unknown {
  return Number((current as { cik?: number })?.cik) === 2115436 ? mergeSecPredecessorFacts(current, predecessor) : current;
}

/** 从 companyfacts 提取最近两个财年，算 YoY 与利润率 */
export function extractAnnualFundamentals(facts: unknown): SecFundamentalSnapshot | null {
  if (!facts || typeof facts !== "object") return null;
  const gaap = (facts as { facts?: { "us-gaap"?: Record<string, SecConcept> } }).facts?.[
    "us-gaap"
  ];
  if (!gaap) return null;

  const revenueConcept = firstConcept(gaap, [
    ...(TOTAL_OPERATING_REVENUE_CIKS.has(Number((facts as { cik?: number }).cik)) ? ["Revenues", "RegulatedAndUnregulatedOperatingRevenue"] : []),
    "RevenueFromContractWithCustomerExcludingAssessedTax",
    "SalesRevenueNet",
    "Revenues",
    "RevenueFromContractWithCustomerIncludingAssessedTax",
  ]);
  const epsConcept = firstConcept(gaap, [
    "EarningsPerShareDiluted", "EarningsPerShareBasic",
    "NetIncomeLossPerOutstandingLimitedPartnershipUnitDiluted",
    "NetIncomeLossPerOutstandingLimitedPartnershipUnitBasicNetOfTax",
    "InvestmentCompanyInvestmentIncomeLossPerShare",
  ]);
  const grossConcept = firstConcept(gaap, ["GrossProfit"]);
  const opConcept = firstConcept(gaap, ["OperatingIncomeLoss"]);

  const revenuePts = pickUnitPoints(revenueConcept, ["USD"]);
  const epsPts = pickUnitPoints(epsConcept, ["USD/shares", "pure"]);
  const grossPts = pickUnitPoints(grossConcept, ["USD"]);
  const opPts = pickUnitPoints(opConcept, ["USD"]);

  const revLatest = latestAnnual(revenuePts);
  if (!revLatest?.end || revLatest.val == null) return null;
  const revPrior = priorAnnual(revenuePts, revLatest.end);

  const epsLatest = latestAnnual(epsPts);
  const epsPrior = epsLatest?.end ? priorAnnual(epsPts, epsLatest.end) : null;

  const grossLatest = latestAnnual(grossPts);
  const opLatest = latestAnnual(opPts);

  const revenue = revLatest.val;
  const gross = grossLatest?.end === revLatest.end ? grossLatest.val ?? null : grossLatest?.val ?? null;
  const op = opLatest?.end === revLatest.end ? opLatest.val ?? null : opLatest?.val ?? null;

  return {
    period: periodFromEnd(revLatest.end),
    asOf: revLatest.end,
    revenue,
    revenueYoY: yoy(revenue, revPrior?.val ?? null),
    eps: epsLatest?.val ?? null,
    epsYoY: yoy(epsLatest?.val ?? null, epsPrior?.val ?? null),
    grossMargin: revenue > 0 && gross != null ? gross / revenue : null,
    opMargin: revenue > 0 && op != null ? op / revenue : null,
  };
}

// ---------------------------------------------------------------------------
// 季度三大报表标准化提取（Phase 2）
// ---------------------------------------------------------------------------

/** 标准化后的单季快照：利润表 + 资产负债表（季末时点）+ 现金流量表（单季流量） */
export type SecQuarterlyFundamentals = {
  /** 标准化标签：财报期末所在日历季度，如 "2025Q1"（跨公司对齐用） */
  period: string;
  /** 公司真实财季截止日 ISO（AAPL 的 FQ1 截止 12 月底 → period=前一年 Q4） */
  fiscalDate: string;
  /** 财季位置 1–4（由 10-K 年度期末锚定；无法确定时为 null） */
  fiscalQuarter: number | null;
  // 利润表
  revenue: number | null;
  revenueYoY: number | null;
  grossMargin: number | null;
  opMargin: number | null;
  netIncome: number | null;
  eps: number | null;
  epsYoY: number | null;
  // 现金流量表（单季，YTD 已差分）
  ocf: number | null;
  capex: number | null;
  dividendsPaid: number | null;
  buybackPaid: number | null;
  // 资产负债表（季末时点）
  totalAssets: number | null;
  totalLiabilities: number | null;
  equity: number | null;
  longTermDebt: number | null;
  cash: number | null;
  sharesOutstanding: number | null;
  /**
   * PIT：该季数据首次向市场披露日（ISO），= 各字段来源事实点首次 filed 的 max。
   * 差分派生季（如 Q4 = FY − YTD9）取参与各点首次 filed 的 max（即 10-K filed 日）。
   * SEC 重述版不能沿用被替换版本的首披露日。
   */
  firstReportedAt: string | null;
  quarterSource?: QuarterSource;
  /** 三张报表其余标准化科目（statementTemplate 中非 headline 的科目），无数据的科目不出现 */
  lines?: StatementLines;
  /** 入库阶段股本校验拦截记录（命中时 sharesOutstanding 置空，下游估值显式报异常） */
  sharesAnomaly?: SharesAnomaly | null;
};

/** 各标准化字段的候选 US-GAAP tag（按优先级回退，跨公司报表栏目标准化的核心映射表） */
const FLOW_CONCEPTS = {
  revenue: [
    "RevenueFromContractWithCustomerExcludingAssessedTax",
    "Revenues",
    "SalesRevenueNet",
    "RevenueFromContractWithCustomerIncludingAssessedTax",
    "RevenuesNetOfInterestExpense",
    "RegulatedAndUnregulatedOperatingRevenue",
  ],
  grossProfit: ["GrossProfit"],
  operatingIncome: ["OperatingIncomeLoss"],
  netIncome: ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"],
  eps: [
    "EarningsPerShareDiluted",
    "EarningsPerShareBasicAndDiluted",
    "EarningsPerShareBasic",
    // Limited partnerships (e.g. AB) report unit EPS, not common-share EPS.
    "NetIncomeLossPerOutstandingLimitedPartnershipUnitDiluted",
    "NetIncomeLossPerOutstandingLimitedPartnershipUnitBasicNetOfTax",
    // Registered investment companies / BDCs (e.g. NCDL) use investment-company per-share tags.
    "InvestmentCompanyInvestmentIncomeLossPerShare",
    "InvestmentCompanyInvestmentIncomeLossFromOperationsPerShare",
  ],
  ocf: [
    "NetCashProvidedByUsedInOperatingActivities",
    "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
  ],
  capex: [
    "PaymentsToAcquirePropertyPlantAndEquipment",
    "PaymentsToAcquireProductiveAssets",
    "PaymentsForCapitalImprovements",
  ],
  dividendsPaid: ["PaymentsOfDividendsCommonStock", "PaymentsOfDividends"],
  buybackPaid: [
    "PaymentsForRepurchaseOfCommonStock",
    "PaymentsForRepurchaseOfEquity",
  ],
} as const;

const INSTANT_CONCEPTS = {
  totalAssets: ["Assets"],
  totalLiabilities: ["Liabilities"],
  equity: [
    "StockholdersEquity",
    "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
    "PartnersCapital",
    "PartnersCapitalIncludingPortionAttributableToNoncontrollingInterest",
  ],
  longTermDebt: [
    "LongTermDebtNoncurrent",
    "LongTermDebtAndCapitalLeaseObligations",
    "LongTermDebt",
    "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities",
    "DebtAndCapitalLeaseObligations",
    "DebtLongtermAndShorttermCombinedAmount",
    "LongTermNotesPayable",
    "LongTermNotesAndLoans",
    "LongTermLoansPayable",
    "SeniorLongTermNotes",
    "MediumTermNotes",
    "SubordinatedDebt",
    "ConvertibleLongTermNotesPayable",
    "ConvertibleDebtNoncurrent",
    "ConvertibleNotesPayable",
    "UnsecuredLongTermDebt",
    "LongTermLineOfCredit",
    "OtherLongTermDebtNoncurrent",
    "ConvertibleDebt",
  ],
  cash: [
    "CashAndCashEquivalentsAtCarryingValue",
    "CashAndCashEquivalentsAtCarryingValueIncludingDiscontinuedOperations",
    "Cash",
    "CashAndDueFromBanks",
    "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
    "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsIncludingDisposalGroupAndDiscontinuedOperations",
  ],
  sharesOutstanding: ["CommonStockSharesOutstanding"],
} as const;

const SHARES_ISSUED_CONCEPTS = ["CommonStockSharesIssued"] as const;
const TREASURY_SHARES_CONCEPTS = ["TreasuryStockCommonShares", "TreasuryStockShares"] as const;

const DAY_MS = 86_400_000;

function dateMs(iso: string): number {
  return Date.parse(`${iso}T00:00:00Z`);
}

/** 财报期末 → 日历季度标签；首周周历溢出归前季。3 仅用于识别并迁移旧标签。 */
export function calendarQuarterLabel(endIso: string, overflowDays: 3 | 7 = 7): string {
  let y = Number(endIso.slice(0, 4));
  let m = Number(endIso.slice(5, 7));
  const d = Number(endIso.slice(8, 10));
  if (d <= overflowDays && (m === 1 || m === 4 || m === 7 || m === 10)) {
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return `${y}Q${Math.ceil(m / 3)}`;
}

function isSecPeriodicForm(form: string | undefined): boolean {
  return typeof form === "string" && (form.startsWith("10-Q") || form.startsWith("10-K"));
}

/** filed = 该季值的首次披露日 ISO（PIT），"" 表示源数据缺 filed；latestFiled/vintages 供同口径差分与跨版本重述检测 */
type FlowQuarter = {
  start: string;
  end: string;
  val: number;
  derived: boolean;
  filed: string;
  latestFiled?: string;
  vintages?: DurVintage[];
};

type DurVintage = { val: number; filed: string };

type DedupedDurPoint = {
  start: string;
  end: string;
  val: number;
  filed: string;
  firstFiled: string;
  days: number;
  fromAnnualForm: boolean;
  vintages: DurVintage[];
};

/** 取若干首披露日的 max（PIT：派生值要等所有参与点都披露后才可见）；"" 视为缺失不参与 */
function maxFiled(...dates: string[]): string {
  let out = "";
  for (const d of dates) if (d > out) out = d;
  return out;
}

/** 定期报告申报日不可早于报告期末超过 15 天（剔除发行人把 Q1 标成未来 Q3 等 XBRL 日期笔误，如 BMI 早 165 天） */
function isFiledBeforeEnd(filed: string | undefined, end: string): boolean {
  return Boolean(filed && /^\d{4}-\d{2}-\d{2}$/.test(filed) && dateMs(filed) < dateMs(end) - 15 * DAY_MS);
}

/**
 * 同一 (start, end) 跨年份重述保护：
 * 当累计点（如 10-K FY）在比前置点（如 10-Q YTD9）晚 >200 天的后续年报中被大幅重述（>2%，
 * 常见于剥离业务归入终止经营），直接用重述后 FY 减未重述 YTD9 会把全年重述差额砸进 Q4。
 * 此时回退到与 prefix 同一申报周期（≤ prefixFiled + 200 天）的最新 FY 版本做同口径差分。
 */
function pickContemporaneousCumulativeVal(
  cum: DedupedDurPoint,
  prefixFiled: string,
): { val: number; filed: string } {
  if (!cum.filed || !prefixFiled) return { val: cum.val, filed: cum.filed };
  const gapDays = Math.round((dateMs(cum.filed) - dateMs(prefixFiled)) / DAY_MS);
  if (gapDays <= 200) return { val: cum.val, filed: cum.filed };
  const maxAllowedMs = dateMs(prefixFiled) + 200 * DAY_MS;
  let sameBasis: DurVintage | null = null;
  for (const v of cum.vintages) {
    if (!v.filed) continue;
    if (dateMs(v.filed) <= maxAllowedMs && (!sameBasis || v.filed > sameBasis.filed)) {
      sameBasis = v;
    }
  }
  if (!sameBasis) return { val: cum.val, filed: cum.filed };
  const diff = Math.abs(sameBasis.val - cum.val);
  const scale = Math.max(1, Math.abs(sameBasis.val), Math.abs(cum.val));
  return diff / scale > 0.02
    ? { val: sameBasis.val, filed: sameBasis.filed }
    : { val: cum.val, filed: cum.filed };
}

/** 检测某流量科目（如营收）是否在另一科目（如毛利/成本）最后一次申报超过 90 天后被大幅重述（>10%） */
function wasMateriallyRestatedAfter(
  q: FlowQuarter | null,
  targetLatestFiled: string | undefined,
): boolean {
  if (!q?.latestFiled || !targetLatestFiled) return false;
  const gapDays = Math.round((dateMs(q.latestFiled) - dateMs(targetLatestFiled)) / DAY_MS);
  if (gapDays <= 90) return false;
  const maxBeforeMs = dateMs(targetLatestFiled) + 35 * DAY_MS;
  let prev: DurVintage | null = null;
  for (const v of q.vintages ?? []) {
    if (!v.filed) continue;
    if (dateMs(v.filed) <= maxBeforeMs && (!prev || v.filed > prev.filed)) prev = v;
  }
  if (!prev) return false;
  const diff = Math.abs(q.val - prev.val);
  const scale = Math.max(1, Math.abs(q.val), Math.abs(prev.val));
  return diff / scale > 0.1;
}

/**
 * duration 事实点去重。两个语义分开：
 * 值取同 (start,end) 最新 filed（容纳重述）→ filed；
 * PIT 首披露日取同 (start,end) 最早 filed → firstFiled；
 * 同时保留历次申报版本 vintages，供累计差分在跨年重述时回退到同口径版本。
 */
function dedupeDurationPoints(points: SecFactPoint[]): DedupedDurPoint[] {
  const byKey = new Map<string, DedupedDurPoint>();
  for (const p of points) {
    const start = (p as { start?: string }).start;
    if (
      typeof start !== "string" ||
      typeof p.end !== "string" ||
      typeof p.val !== "number" ||
      !Number.isFinite(p.val) ||
      !isSecPeriodicForm(p.form) ||
      isFiledBeforeEnd(p.filed, p.end)
    ) {
      continue;
    }
    const days = Math.round((dateMs(p.end) - dateMs(start)) / DAY_MS);
    if (days <= 0 || days > 400) continue;
    const key = `${start}|${p.end}`;
    const filed = p.filed ?? "";
    const isAnnualForm = Boolean(p.form?.startsWith("10-K"));
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, {
        start,
        end: p.end,
        val: p.val,
        filed,
        firstFiled: filed,
        days,
        fromAnnualForm: isAnnualForm,
        vintages: [{ val: p.val, filed }],
      });
      continue;
    }
    // 全年跨度（≥330 天）以 10-K 为准：禁止后续 10-Q 日期笔误覆盖经审计 10-K 全年数（如 FIX 2025Q4）
    if (days >= 330 && prev.fromAnnualForm && !isAnnualForm) {
      continue;
    }
    if (days >= 330 && !prev.fromAnnualForm && isAnnualForm) {
      prev.val = p.val;
      prev.filed = filed;
      prev.firstFiled = filed;
      prev.fromAnnualForm = true;
      prev.vintages = [{ val: p.val, filed }];
      continue;
    }
    const existingVintage = prev.vintages.find((v) => v.filed === filed);
    if (existingVintage) existingVintage.val = p.val;
    else prev.vintages.push({ val: p.val, filed });
    if (filed > prev.filed) {
      prev.val = p.val;
      prev.filed = filed;
    }
    if (filed && (!prev.firstFiled || filed < prev.firstFiled)) {
      prev.firstFiled = filed;
    }
  }
  return [...byKey.values()];
}

function isQuarterSpan(days: number): boolean {
  return days >= 70 && days <= 100;
}

/**
 * duration 概念 → 单季流量序列。
 * 10-Q 现金流量表只披露 YTD 累计、财年错位公司的 Q4 只在 10-K 全年值里，
 * 因此除直接的 ~91 天点外，还要对累计点做差分：
 * cum(S,E) − prefix(S,E−~91d) → 推导出 (E−~91d, E] 的单季值。
 * prefix 优先取同起点原始点，缺失时用已知单季链求和兜底。
 */
export function quarterlyFlowSeries(points: SecFactPoint[], prefixPoints?: SecFactPoint[]): FlowQuarter[] {
  const deduped = dedupeDurationPoints(points);
  const prefixPool = prefixPoints?.length ? [...deduped, ...dedupeDurationPoints(prefixPoints)] : deduped;
  const byEnd = new Map<string, FlowQuarter>();
  // 12/12/12/16 周零售财年：长第四季必须有同终点全年及同起点九个月累计作证。
  const retailFourth = (start: string, end: string, days: number) => days > 100 && days <= 120
    && deduped.some(a => a.end === end && a.days >= 330 && a.days <= 380
      && Math.round((dateMs(start) - dateMs(a.start)) / DAY_MS) >= 230
      && Math.round((dateMs(start) - dateMs(a.start)) / DAY_MS) <= 290);
  // 16/12/12/12 周第一季：要求真实 Q1 申报及同年/前一年完整财年锚点。
  const retailFirst = (p: DedupedDurPoint) => p.days > 100 && p.days <= 120
    && points.some(raw => raw.start === p.start && raw.end === p.end && raw.fp === "Q1" && raw.form?.startsWith("10-Q"))
    && deduped.some(a => a.days >= 330 && a.days <= 380
      && (a.start === p.start || Math.abs(dateMs(p.start) - dateMs(a.end) - DAY_MS) <= DAY_MS));

  // 1) 直接单季点
  for (const p of deduped) {
    if (!isQuarterSpan(p.days) && !retailFourth(p.start, p.end, p.days) && !retailFirst(p)) continue;
    const prev = byEnd.get(p.end);
    if (!prev || prev.derived) {
      byEnd.set(p.end, {
        start: p.start,
        end: p.end,
        val: p.val,
        derived: false,
        filed: p.firstFiled,
        latestFiled: p.filed,
        vintages: p.vintages,
      });
    }
  }

  // 2) 累计点差分（H1→Q2、YTD9→Q3、FY→Q4），按时长从短到长处理使推导链可级联
  const cums = deduped.filter((p) => p.days > 100).sort((a, b) => a.days - b.days);
  for (const c of cums) {
    const existing = byEnd.get(c.end);
    if (existing && !existing.derived) continue;

    // prefix：同起点、终点在 c.end 前 ~1 个季度的原始累计/单季点
    const cEndMs = dateMs(c.end);
    let prefix: DedupedDurPoint | null = null;
    for (const p of prefixPool) {
      if (p.start !== c.start || p.end >= c.end) continue;
      const gap = Math.round((cEndMs - dateMs(p.end)) / DAY_MS);
      if (!isQuarterSpan(gap) && !(c.days >= 330 && c.days <= 380
        && p.days >= 230 && p.days <= 290 && gap > 100 && gap <= 120)) continue;
      if (!prefix || p.filed > prefix.filed) prefix = p;
    }

    if (prefix) {
      const cumPicked = pickContemporaneousCumulativeVal(c, prefix.filed);
      byEnd.set(c.end, {
        start: prefix.end,
        end: c.end,
        val: cumPicked.val - prefix.val,
        derived: true,
        // 派生值要等参与差分的两个点都披露后市场才能算出
        filed: maxFiled(c.firstFiled, prefix.firstFiled),
        latestFiled: maxFiled(cumPicked.filed, prefix.filed),
      });
      continue;
    }

    // 兜底：用已知单季链从 c.start 铺到剩最后一个季度
    let cursorMs = dateMs(c.start);
    let sum = 0;
    let ok = true;
    let chainFiled = c.firstFiled;
    let chainLatestFiled = "";
    for (let i = 0; i < 4; i++) {
      const remain = Math.round((cEndMs - cursorMs) / DAY_MS);
      if (isQuarterSpan(remain + 1)) break; // 只剩最后一季
      let next: FlowQuarter | null = null;
      for (const q of byEnd.values()) {
        if (Math.abs(dateMs(q.start) - cursorMs) <= 7 * DAY_MS && dateMs(q.end) < cEndMs) {
          if (!next || q.end < next.end) next = q;
        }
      }
      if (!next) {
        ok = false;
        break;
      }
      sum += next.val;
      chainFiled = maxFiled(chainFiled, next.filed);
      chainLatestFiled = maxFiled(chainLatestFiled, next.latestFiled ?? next.filed);
      cursorMs = dateMs(next.end);
    }
    const lastSpan = Math.round((cEndMs - cursorMs) / DAY_MS);
    if (ok && isQuarterSpan(lastSpan + 1)) {
      const cumPicked = pickContemporaneousCumulativeVal(c, chainLatestFiled);
      byEnd.set(c.end, {
        start: new Date(cursorMs).toISOString().slice(0, 10),
        end: c.end,
        val: cumPicked.val - sum,
        derived: true,
        filed: chainFiled,
        latestFiled: maxFiled(cumPicked.filed, chainLatestFiled),
      });
    }
  }

  return [...byEnd.values()].sort((a, b) => a.end.localeCompare(b.end));
}

/** 值 = 同 end 最新 filed（容纳重述）；firstFiled = 同 end 最早 filed（PIT 首披露日）；vintages 供资产负债表同口径对齐 */
type InstantPoint = { val: number; firstFiled: string; filed?: string; vintages?: DurVintage[] };

/** instant 概念 → 季末时点值 */
function instantSeries(points: SecFactPoint[]): Map<string, InstantPoint> {
  const filedByEnd = new Map<string, string>();
  const out = new Map<string, InstantPoint>();
  for (const p of points) {
    if (
      typeof p.end !== "string" ||
      typeof p.val !== "number" ||
      !Number.isFinite(p.val) ||
      !isSecPeriodicForm(p.form) ||
      isFiledBeforeEnd(p.filed, p.end)
    ) {
      continue;
    }
    const filed = p.filed ?? "";
    const prevFiled = filedByEnd.get(p.end);
    const prev = out.get(p.end);
    if (!prev) {
      filedByEnd.set(p.end, filed);
      out.set(p.end, {
        val: p.val,
        firstFiled: filed,
        filed,
        vintages: [{ val: p.val, filed }],
      });
      continue;
    }
    const vintages = prev.vintages ?? [];
    const existingV = vintages.find((v) => v.filed === filed);
    if (existingV) existingV.val = p.val;
    else vintages.push({ val: p.val, filed });
    prev.vintages = vintages;
    if (prevFiled == null || filed > prevFiled) {
      filedByEnd.set(p.end, filed);
      prev.val = p.val;
      prev.filed = filed;
    }
    if (filed && (!prev.firstFiled || filed < prev.firstFiled)) {
      prev.firstFiled = filed;
    }
  }
  return out;
}

function bsRelativeGap(
  assets: number | null,
  liab: number | null,
  equity: number | null,
  liabAndEq: number | null,
  totalEquity: number | null,
  nci: number | null,
  tempEq: number | null,
): number {
  if (assets == null || assets <= 0) return 0;
  let gap = 0;
  if (liabAndEq != null) {
    gap = Math.max(gap, Math.abs(liabAndEq - assets) / assets);
  }
  if (liab != null && equity != null) {
    const n = nci ?? 0;
    const t = tempEq ?? 0;
    const cands = [liab + equity, liab + equity + n, liab + equity + t, liab + equity + n + t];
    if (totalEquity != null) cands.push(liab + totalEquity, liab + totalEquity + t);
    let best = Infinity;
    for (const c of cands) {
      const d = Math.abs(c - assets) / assets;
      if (d < best) best = d;
    }
    gap = Math.max(gap, best);
  }
  return gap;
}

/**
 * 资产负债表跨期重述对齐：
 * 中期季末（如 Q1）在次年 10-Q 中通常不会重报整张资产负债表，但权益变动表或附注可能以新口径单独重报
 * StockholdersEquity 或 Assets（如 AFL LDTI 重述、DRI/DUK 附注），导致各科目取独立最新 filed 后资产≠负债+权益。
 * 当核心科目 filed 跨度 >90 天且当前不平（>1%）时，回退到最新公共申报窗口（±35 天）并验证能使资产负债表平衡。
 */
function alignBalanceSheetVintage(pts: {
  assetsPt: InstantPoint | null;
  liabPt: InstantPoint | null;
  equityPt: InstantPoint | null;
  liabAndEqPt: InstantPoint | null;
  totalEquityPt: InstantPoint | null;
  nciPt: InstantPoint | null;
  tempEqPt: InstantPoint | null;
}): {
  totalAssets: number | null;
  totalLiabilities: number | null;
  equity: number | null;
  liabilitiesAndEquity?: number;
  totalEquity?: number;
  noncontrollingInterest?: number;
  temporaryEquity?: number;
} | null {
  const { assetsPt, liabPt, equityPt, liabAndEqPt, totalEquityPt, nciPt, tempEqPt } = pts;
  const curA = assetsPt?.val ?? null;
  const curL = liabPt?.val ?? null;
  const curE = equityPt?.val ?? null;
  const curLE = liabAndEqPt?.val ?? null;
  const curTE = totalEquityPt?.val ?? null;
  const curN = nciPt?.val ?? null;
  const curTemp = tempEqPt?.val ?? null;

  const currentGap = bsRelativeGap(curA, curL, curE, curLE, curTE, curN, curTemp);
  if (currentGap <= 0.01) return null;

  const coreDates = [assetsPt?.filed, liabPt?.filed, equityPt?.filed, liabAndEqPt?.filed, totalEquityPt?.filed]
    .filter((d): d is string => Boolean(d))
    .sort();
  if (coreDates.length < 2) return null;
  if (Math.round((dateMs(coreDates.at(-1)!) - dateMs(coreDates[0]!)) / DAY_MS) <= 90) return null;

  const anchorSet = new Set<string>();
  for (const pt of [assetsPt, liabPt, liabAndEqPt]) {
    for (const v of pt?.vintages ?? []) if (v.filed) anchorSet.add(v.filed);
  }
  const anchors = [...anchorSet].sort((a, b) => b.localeCompare(a));

  const valNear = (pt: InstantPoint | null, anchorMs: number): number | null => {
    if (!pt?.vintages?.length) return null;
    let best: DurVintage | null = null;
    for (const v of pt.vintages) {
      if (!v.filed) continue;
      if (Math.abs(dateMs(v.filed) - anchorMs) <= 35 * DAY_MS && (!best || v.filed > best.filed)) {
        best = v;
      }
    }
    return best ? best.val : null;
  };

  for (const anchor of anchors) {
    const anchorMs = dateMs(anchor);
    const a = valNear(assetsPt, anchorMs);
    const l = valNear(liabPt, anchorMs);
    const e = valNear(equityPt, anchorMs);
    const le = valNear(liabAndEqPt, anchorMs);
    const te = valNear(totalEquityPt, anchorMs);
    const n = valNear(nciPt, anchorMs);
    const temp = valNear(tempEqPt, anchorMs);
    if (a == null || a <= 0) continue;
    if (l == null && le == null) continue;
    if (e == null && te == null) continue;
    const candGap = bsRelativeGap(a, l, e, le, te, n, temp);
    if (candGap <= 0.01 && candGap < currentGap * 0.5) {
      return {
        totalAssets: a,
        totalLiabilities: l,
        equity: e ?? curE,
        ...(le != null ? { liabilitiesAndEquity: le } : {}),
        ...(te != null ? { totalEquity: te } : {}),
        ...(n != null ? { noncontrollingInterest: n } : {}),
        ...(temp != null ? { temporaryEquity: temp } : {}),
      };
    }
  }
  return null;
}

/**
 * flow 候选 tag 择优。两类陷阱：
 * 1. 公司会换 tag：JPM 的 Revenues 2014 后只剩零星年度点（现行 RevenuesNetOfInterestExpense）、
 *    AAPL 的 PaymentsOfDividendsCommonStock 2017 后停用（现行 PaymentsOfDividends）。
 *    因此以「推导出的季度序列能延伸到多近」为主评分，而非候选表顺序。
 * 2. 金融公司的 RevenueFromContractWithCustomer 只含手续费收入，总收入量级更大——
 *    营收字段开 magnitudeTieBreak，末端相近的候选取量级更大者；
 *    其他字段（如 EPS 稀释 vs 基本）末端相近时保持候选表优先级。
 */
function pickFlowQuarterSeries(
  gaap: Record<string, SecConcept>,
  names: readonly string[],
  unitKeys: string[],
  opts: {
    magnitudeTieBreak?: boolean;
    extraSeries?: FlowQuarter[][];
    /** 仅用于验证跨标签同口径重叠（±2%），绝不提供输出数值 */
    equivalenceGaap?: Record<string, SecConcept>;
    /** 仅用于经核实前身同财年 YTD 差分前置点，绝不单独输出季度 */
    prefixGaap?: Record<string, SecConcept>;
    /** 与 extraSeries 对应的等长可读等价序列（来自 equivalenceGaap，可选） */
    extraEquivSeries?: (FlowQuarter[] | undefined)[];
    /** 与 extraSeries 对应的等长标记：true 时仅允许严格 ±2% 重叠拼接，不做无重叠切换 */
    extraStrictOnly?: (boolean | undefined)[];
    /** 仅限全口径同义标准标签组：在两标签零重叠（干净换 tag，如 FTNT 10-Q/10-K、GE/CSGP 换代）且无口径矛盾时允许衔接；有 ≥2 重叠仍严格校验 ±2% */
    allowDisjointTagSwitch?: boolean;
    /** 同等新鲜候选里若首候选历史极短（<16 季）而另一新鲜候选覆盖深得多（≥1.5x 且多 ≥6 季，如 UPS/GWW/ETR/AES），优先选完整序列 */
    preferDeeperFresh?: boolean;
    /** D&A 等非负费用类科目：优先选正数口径，避免被反号新标签（如 AES −1280M）抢占主序列 */
    preferNonNegative?: boolean;
    /** 跨 tag 累计差分仅接受非负派生季度（防止 capex/D&A 跨口径相减产出负数） */
    nonNegativeDerived?: boolean;
  } = {},
): FlowQuarter[] {
  type Cand = {
    series: FlowQuarter[];
    equivSeries?: FlowQuarter[];
    lastEnd: string;
    magnitude: number;
    strictOnly?: boolean;
  };
  const cands: Cand[] = [];
  const addCand = (series: FlowQuarter[], equivSeries?: FlowQuarter[], strictOnly?: boolean) => {
    if (!series.length) return;
    const last4 = series.slice(-4);
    cands.push({
      series,
      equivSeries: equivSeries?.length ? equivSeries : undefined,
      lastEnd: series[series.length - 1]!.end,
      magnitude: last4.reduce((s, q) => s + Math.abs(q.val), 0),
      strictOnly,
    });
  };
  type Compat = "agree" | "disjoint" | "disagree";
  const spansCompatibility = (aPts: SecFactPoint[], bPts: SecFactPoint[]): Compat => {
    const aBySpan = new Map(dedupeDurationPoints(aPts).map(p => [`${p.start}|${p.end}`, p]));
    const overlap = dedupeDurationPoints(bPts).filter(p => aBySpan.has(`${p.start}|${p.end}`))
      .sort((a, b) => b.end.localeCompare(a.end)).slice(0, 12);
    const nonZero = overlap.filter(p => p.val !== 0 && aBySpan.get(`${p.start}|${p.end}`)!.val !== 0);
    if (nonZero.length === 0) return "disjoint";
    if (nonZero.length === 1) {
      const p = nonZero[0]!;
      const a = aBySpan.get(`${p.start}|${p.end}`)!;
      return Math.abs(a.val - p.val) <= Math.max(1, Math.abs(a.val), Math.abs(p.val)) * 0.05
        ? (opts.allowDisjointTagSwitch ? "agree" : "disjoint")
        : "disagree";
    }
    return overlap.every(p => {
      const a = aBySpan.get(`${p.start}|${p.end}`)!;
      return Math.abs(a.val - p.val) <= Math.max(1, Math.abs(a.val), Math.abs(p.val)) * 0.02;
    }) ? "agree" : "disagree";
  };
  const eqGaap = opts.equivalenceGaap;
  const pxGaap = opts.prefixGaap;
  for (const name of names) {
    const own = pickUnitPoints(gaap[name], unitKeys);
    const mergedPoints = [...own];
    const mergedPrefixes = pxGaap ? [...pickUnitPoints(pxGaap[name], unitKeys)] : [];
    const ownBySpan = new Map(dedupeDurationPoints(own).map(p => [`${p.start}|${p.end}`, p]));
    let mergedFromDisjoint = false;
    // 同一现金流科目的 FY 与九个月累计可能分别在新旧 tag 下。
    // 先核对原始同区间金额（隔离后无重叠时用同主体有效对比列验证等价性），再跨 tag 差分，否则只合并季度仍会漏掉 Q4。
    for (const other of names) {
      if (other === name) continue;
      const points = pickUnitPoints(gaap[other], unitKeys);
      if (!points.length) continue;
      const ownCompat = spansCompatibility(own, points);
      const eqCompat = eqGaap
        ? spansCompatibility(pickUnitPoints(eqGaap[name], unitKeys), pickUnitPoints(eqGaap[other], unitKeys))
        : "disjoint";
      const agreed =
        ownCompat === "agree" ||
        eqCompat === "agree" ||
        (Boolean(opts.allowDisjointTagSwitch) && ownCompat === "disjoint" && eqCompat === "disjoint");
      if (!agreed) continue;
      if (ownCompat !== "agree" && eqCompat !== "agree") mergedFromDisjoint = true;
      mergedPoints.push(...points.filter(p => !ownBySpan.has(`${p.start}|${p.end}`)));
      if (pxGaap) mergedPrefixes.push(...pickUnitPoints(pxGaap[other], unitKeys));
    }
    const equivPts = eqGaap ? pickUnitPoints(eqGaap[name], unitKeys) : [];
    let qSeries = quarterlyFlowSeries(mergedPoints, mergedPrefixes);
    if (mergedFromDisjoint && opts.nonNegativeDerived) {
      qSeries = qSeries.filter(q => !q.derived || q.val >= 0);
    }
    addCand(qSeries, equivPts.length ? quarterlyFlowSeries(equivPts) : undefined);
  }
  // 合成候选（如「商品+服务」营收、折旧+摊销）排在具名 tag 之后
  (opts.extraSeries ?? []).forEach((s, idx) =>
    addCand(s, opts.extraEquivSeries?.[idx], opts.extraStrictOnly?.[idx]),
  );
  if (!cands.length) return [];

  const maxEndMs = Math.max(...cands.map((c) => dateMs(c.lastEnd)));
  const fresh = cands.filter((c) => (maxEndMs - dateMs(c.lastEnd)) / DAY_MS <= 100);
  const medianVal = (s: readonly FlowQuarter[]): number => {
    const tail = s.slice(-8).map((q) => q.val).sort((a, b) => a - b);
    return tail[Math.floor(tail.length / 2)] ?? 0;
  };
  let best = fresh[0]!;
  if (opts.preferNonNegative && medianVal(best.series) < 0) {
    const posFresh = fresh.find((c) => !c.strictOnly && medianVal(c.series) > 0);
    if (posFresh) best = posFresh;
  }
  if (opts.magnitudeTieBreak) {
    for (const c of fresh.slice(1)) {
      if (c.magnitude > best.magnitude * 1.05) best = c;
    }
  } else if (opts.preferDeeperFresh && best.series.length < 16) {
    for (const c of fresh) {
      if (c === best || c.strictOnly) continue;
      if (opts.preferNonNegative && medianVal(c.series) < 0) continue;
      if (
        c.series.length >= Math.max(Math.ceil(best.series.length * 1.5), best.series.length + 6) &&
        c.series.length > best.series.length
      ) {
        best = c;
      }
    }
  }

  const seriesCompatibility = (
    a: readonly { end: string; val: number }[],
    b: readonly { end: string; val: number }[],
  ): Compat => {
    const bByEnd = new Map(b.map((q) => [q.end, q.val]));
    const overlaps: { a: number; b: number }[] = [];
    for (const q of a) {
      const ov = bByEnd.get(q.end);
      if (ov != null && ov !== 0 && q.val !== 0) overlaps.push({ a: q.val, b: ov });
    }
    if (overlaps.length === 0) return "disjoint";
    if (overlaps.length === 1) {
      const { a: av, b: bv } = overlaps[0]!;
      return Math.abs(av - bv) <= Math.max(1, Math.abs(av), Math.abs(bv)) * 0.05
        ? (opts.allowDisjointTagSwitch ? "agree" : "disjoint")
        : "disagree";
    }
    return eraSpliceFactor(a, b) != null || eraSpliceFactor(b, a) != null ? "agree" : "disagree";
  };

  const merged = best.series.map((q) => ({ ...q }));

  // 同科目换 tag 后旧年份会留在另一 tag 中，甚至主序列中间有洞。
  // 只用缺口附近至少两个同值重叠季证明同口径，保留原始金额，绝不按比例估算。
  // 对比固定主候选，避免新补的值成为后续候选的自证依据。
  const original = new Map(best.series.map(q => [q.end, q]));
  const present = new Set(merged.map(q => q.end));
  for (const c of cands) {
    if (c === best) continue;
    const overlaps = c.series.filter(q => original.has(q.end));
    const ownCompat = seriesCompatibility(best.series, c.series);
    const eqCompat =
      best.equivSeries && c.equivSeries
        ? seriesCompatibility(best.equivSeries, c.equivSeries)
        : "disjoint";
    const equivAgreed = eqCompat === "agree";
    const disjointAllowed =
      Boolean(opts.allowDisjointTagSwitch) &&
      !c.strictOnly &&
      ownCompat !== "disagree" &&
      eqCompat !== "disagree" &&
      (ownCompat === "disjoint" || ownCompat === "agree");
    for (const q of c.series) {
      if (present.has(q.end)) continue;
      if (opts.preferNonNegative && disjointAllowed && !equivAgreed && q.val < 0) continue;
      const nearby = [...overlaps].sort((a, b) => Math.abs(dateMs(a.end) - dateMs(q.end))
        - Math.abs(dateMs(b.end) - dateMs(q.end))).slice(0, 4);
      const localAgreed = nearby.filter(o => o.val !== 0 && original.get(o.end)!.val !== 0).length >= 2 && nearby.every(o => {
        const main = original.get(o.end)!;
        return Math.abs(main.val - o.val) <= Math.max(1, Math.abs(main.val), Math.abs(o.val)) * 0.02;
      });
      if (!localAgreed && !equivAgreed && !disjointAllowed) continue;
      merged.push({ ...q });
      present.add(q.end);
    }
  }
  merged.sort((a, b) => a.end.localeCompare(b.end));

  // 换 tag 时代拼接（深历史的关键）：主候选只覆盖「现行 tag 时代」——AAPL 的
  // RevenueFromContractWithCustomer 只到 2017-09、MSFT 只到 2016-06，更早的营收在
  // SalesRevenueNet 下（2007/2009 起）。把口径一致的旧时代段接到前面，历史才能回到
  // 2010 以前；不接则整条链路（TTM/估值/成长）在换 tag 年份处硬截断。
  // 安全阀：只接重叠期一致（eraSpliceFactor）的候选，可链式接多代（新 tag→SalesRevenueNet→Revenues）。
  const splicedFrom = new Set<(typeof cands)[number]>([best]);
  const splicedChain: (typeof cands)[number][] = [best];
  for (;;) {
    const earliest = merged[0]?.end;
    if (!earliest) break;
    let picked: { cand: (typeof cands)[number]; factor: number } | null = null;
    for (const c of cands) {
      if (splicedFrom.has(c) || !c.series.some((q) => q.end < earliest)) continue;
      let factor = eraSpliceFactor(merged, c.series);
      if (factor == null && c.equivSeries) {
        for (const anchor of splicedChain) {
          if (!anchor.equivSeries) continue;
          factor = eraSpliceFactor(anchor.equivSeries, c.equivSeries) ?? eraSpliceFactor(c.equivSeries, anchor.equivSeries);
          if (factor != null) break;
        }
      }
      if (factor == null && opts.allowDisjointTagSwitch && !c.strictOnly) {
        const ownC = seriesCompatibility(merged, c.series);
        const eqC =
          c.equivSeries && splicedChain.some((a) => a.equivSeries)
            ? splicedChain.some(
                (a) => a.equivSeries && seriesCompatibility(a.equivSeries, c.equivSeries!) === "disagree",
              )
              ? "disagree"
              : "disjoint"
            : "disjoint";
        if (ownC !== "disagree" && eqC !== "disagree") factor = 1;
      }
      if (factor == null) continue;
      picked = { cand: c, factor };
      break;
    }
    if (!picked) break;
    splicedFrom.add(picked.cand);
    splicedChain.push(picked.cand);
    merged.unshift(
      ...picked.cand.series
        .filter((q) => q.end < earliest && (!opts.preferNonNegative || q.val >= 0))
        .map((q) => ({ ...q })),
    );
  }

  // PIT 首披露日跨候选合并：换 tag 公司（GOOGL 2025 起换营收 tag）在新 tag 下的
  // 旧季度事实来自后续财报对比列（firstFiled 晚一年），但市场当时在旧 tag 下已见到
  // 同一数值。同 (end) 且值接近（±2%）的其他候选若首披露更早，则采用其更早 filed；
  // 值差大的不合并（JPM 手续费收入 vs 总收入是不同口径，早披露不等于本口径可见）。
  for (const c of cands) {
    if (c === best) continue;
    const byEnd = new Map(c.series.map((q) => [q.end, q]));
    for (const q of merged) {
      const o = byEnd.get(q.end);
      if (!o?.filed) continue;
      const tol = 0.02 * Math.max(Math.abs(q.val), Math.abs(o.val));
      if (Math.abs(q.val - o.val) <= tol && (!q.filed || o.filed < q.filed)) {
        q.filed = o.filed;
      }
    }
  }
  return merged;
}

/** 换 tag 时代拼接的重叠门槛：至少 2 个重叠季 */
const ERA_SPLICE_MIN_OVERLAP = 2;
/**
 * 只取**接缝处那段连续重叠**估比值：从主序列最早端起，遇到第一个没有重叠的季就停。
 * 拼接要的是接缝处的水平连续性；离接缝远的零星重叠往往已是垃圾点
 * （ORCL 的 Revenues 2018 后只剩 FY 点，差分出的「季度」只有真值的 28%，
 * 把它们计进中位数会否掉这条在接缝处 99% 吻合的旧序列）。上限兜底 12 季。
 */
const ERA_SPLICE_MAX_SAMPLES = 12;
/**
 * 重叠期比值必须稳定：偏离中位数的**中位数** ≤2%。
 * 取中位数而非最大值——ASC606 过渡期常有个别季被重述（MSFT 7 个重叠季里 6 个完全一致、
 * 1 个差 9.8%），按最大值会把这类可靠拼接一并拒掉；而真正的异口径（KO 的
 * Revenues vs SalesRevenueGoodsNet 各季 ±5% 乱跳）中位偏离本身就超阈值，仍会被拒。
 */
const ERA_SPLICE_RATIO_STABILITY = 0.02;
/** 重叠金额中位差不能超过2%；只接近似同口径原值，不按比例推算。 */
const ERA_SPLICE_RATIO_MIN = 0.98;
const ERA_SPLICE_RATIO_MAX = 1.02;

/** 重叠不足、口径不同或比例不稳定时拒绝拼接；通过时仍保留原始金额。 */
function eraSpliceFactor(
  main: readonly { end: string; val: number }[],
  older: readonly { end: string; val: number }[],
): number | null {
  const olderByEnd = new Map(older.map((q) => [q.end, q.val]));
  const ratios: number[] = [];
  // main 已按期末升序 → 从最早（= 最靠近接缝）开始取那段**连续**重叠
  for (const q of main) {
    const o = olderByEnd.get(q.end);
    if (o == null || o === 0 || q.val === 0) {
      if (ratios.length) break; // 连续段结束
      continue; // 还没进入重叠段
    }
    ratios.push(q.val / o);
    if (ratios.length >= ERA_SPLICE_MAX_SAMPLES) break;
  }
  if (ratios.length < ERA_SPLICE_MIN_OVERLAP) return null;
  const sorted = [...ratios].sort((x, y) => x - y);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  if (!Number.isFinite(median) || median <= 0) return null;
  if (median < ERA_SPLICE_RATIO_MIN || median > ERA_SPLICE_RATIO_MAX) return null;
  const devs = ratios.map((r) => Math.abs(r / median - 1)).sort((x, y) => x - y);
  if (devs[Math.floor(devs.length / 2)]! > ERA_SPLICE_RATIO_STABILITY) return null;
  // 金额必须保留财报原值。重叠比值只判断口径，不作为历史金额的缩放系数。
  return 1;
}

/** 两条单季序列按同期末求和（仅两侧都有值的季度），用于银行合成营收 */
function sumFlowSeries(a: FlowQuarter[], b: FlowQuarter[]): FlowQuarter[] {
  const bByEnd = new Map(b.map((q) => [q.end, q]));
  const out: FlowQuarter[] = [];
  for (const qa of a) {
    const qb = bByEnd.get(qa.end);
    if (!qb) continue;
    out.push({
      start: qa.start,
      end: qa.end,
      val: qa.val + qb.val,
      derived: qa.derived || qb.derived,
      filed: maxFiled(qa.filed, qb.filed),
    });
  }
  return out;
}

/** instant 候选 tag 择优：按时点序列末端新鲜度选主候选，并以严格 ±2% 重叠验证（含同主体对比列等价校验）补齐换 tag 历史洞 */
function pickInstantSeries(
  gaap: Record<string, SecConcept>,
  names: readonly string[],
  unitKeys: string[],
  equivalenceGaap?: Record<string, SecConcept>,
  opts: {
    allowDisjointTagSwitch?: boolean;
    preferDeeperFresh?: boolean;
    allowFallbackOnMismatch?: boolean;
  } = {},
): Map<string, InstantPoint> {
  type Cand = { series: Map<string, InstantPoint>; equiv?: Map<string, InstantPoint>; lastEnd: string };
  const cands: Cand[] = [];
  for (const name of names) {
    const series = instantSeries(pickUnitPoints(gaap[name], unitKeys));
    if (!series.size) continue;
    const equiv = equivalenceGaap ? instantSeries(pickUnitPoints(equivalenceGaap[name], unitKeys)) : undefined;
    cands.push({ series, equiv: equiv?.size ? equiv : undefined, lastEnd: [...series.keys()].sort().at(-1)! });
  }
  if (!cands.length) return new Map();
  const maxEndMs = Math.max(...cands.map((c) => dateMs(c.lastEnd)));
  const fresh = cands.filter((c) => (maxEndMs - dateMs(c.lastEnd)) / DAY_MS <= 100);
  let best = fresh[0]!;
  if (opts.preferDeeperFresh && best.series.size < 16) {
    for (const c of fresh) {
      if (c === best) continue;
      if (
        c.series.size >= Math.max(Math.ceil(best.series.size * 1.5), best.series.size + 6) &&
        c.series.size > best.series.size
      ) {
        best = c;
      }
    }
  }

  type InstantCompat = "agree" | "disjoint" | "disagree";
  const instantSeriesCompat = (a: Map<string, InstantPoint>, b: Map<string, InstantPoint>): InstantCompat => {
    const overlaps: { a: number; b: number }[] = [];
    for (const [end, pa] of a) {
      const pb = b.get(end);
      if (pb && pa.val !== 0 && pb.val !== 0) overlaps.push({ a: pa.val, b: pb.val });
    }
    if (overlaps.length === 0) return "disjoint";
    if (overlaps.length === 1) {
      const { a: av, b: bv } = overlaps[0]!;
      return Math.abs(av - bv) <= Math.max(1, Math.abs(av), Math.abs(bv)) * 0.05
        ? (opts.allowDisjointTagSwitch ? "agree" : "disjoint")
        : "disagree";
    }
    const aArr = [...a.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([end, p]) => ({ end, val: p.val }));
    const bArr = [...b.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([end, p]) => ({ end, val: p.val }));
    return eraSpliceFactor(aArr, bArr) != null || eraSpliceFactor(bArr, aArr) != null ? "agree" : "disagree";
  };

  // 换 tag 补洞与历史拼接（例如 TreasuryStockShares→TreasuryStockCommonShares、LongTermDebt* 切换）：
  // 有重叠时严格要求 ≥2 个非零重叠期且中位比值在 [0.98, 1.02]；
  // 若允许零重叠换 tag（如 UAL/APD/EOG/PCAR 干净切换标准标签），无重叠矛盾时直接衔接。
  const merged = new Map([...best.series].map(([end, p]) => [end, { ...p }]));
  const splicedFrom = new Set<Cand>([best]);
  const splicedChain: Cand[] = [best];
  for (let pass = 0; pass < cands.length; pass++) {
    let addedAny = false;
    for (const c of cands) {
      if (splicedFrom.has(c)) continue;
      let agreed = false;
      let anyDisagree = false;
      for (const anchor of splicedChain) {
        const ownC = instantSeriesCompat(anchor.series, c.series);
        const eqC = anchor.equiv && c.equiv ? instantSeriesCompat(anchor.equiv, c.equiv) : "disjoint";
        if (ownC === "agree" || eqC === "agree") {
          agreed = true;
          break;
        }
        if (ownC === "disagree" || eqC === "disagree") anyDisagree = true;
      }
      if (!agreed && !(opts.allowDisjointTagSwitch && !anyDisagree)) continue;
      splicedFrom.add(c);
      splicedChain.push(c);
      addedAny = true;
      for (const [end, p] of c.series) {
        if (!merged.has(end)) merged.set(end, { ...p });
      }
    }
    if (!addedAny) break;
  }

  // 仅限 cash 等总余额回退组（如 ES/FISV 非受限与含受限现金切换）：仍缺的季末按候选优先级兜底补缺。
  if (opts.allowFallbackOnMismatch) {
    for (const c of cands) {
      if (splicedFrom.has(c)) continue;
      for (const [end, p] of c.series) {
        if (!merged.has(end)) merged.set(end, { ...p });
      }
    }
  }

  // PIT 首披露日跨候选合并（同 pickFlowQuarterSeries）：同 end 值接近（±2%）的
  // 其他候选若首披露更早，采用其更早 firstFiled（换 tag 后旧期末只出现在对比列的场景）
  for (const c of cands) {
    if (c === best) continue;
    for (const [end, o] of c.series) {
      if (!o.firstFiled) continue;
      const m = merged.get(end);
      if (!m) continue;
      const tol = 0.02 * Math.max(Math.abs(m.val), Math.abs(o.val));
      if (Math.abs(m.val - o.val) <= tol && (!m.firstFiled || o.firstFiled < m.firstFiled)) {
        m.firstFiled = o.firstFiled;
      }
    }
  }
  return merged;
}

type LineSeries = {
  code: string;
  kind: ReturnType<typeof statementLineKind>;
  at: Map<string, number>;
  firstFiledAt?: Map<string, string>;
  latestFiledAt?: Map<string, string>;
};

/** 三张报表其余科目：沿用同一套候选择优与累计差分，按季末日期取值。 */
function statementLineSeries(
  gaap: Record<string, SecConcept>,
  equivalenceGaap?: Record<string, SecConcept>,
  prefixGaap?: Record<string, SecConcept>,
  rawSupplements?: RawXbrlSupplements,
): LineSeries[] {
  const out: LineSeries[] = [];
  const refGaap = equivalenceGaap ?? gaap;
  const nonNegativePoints = (pts: readonly SecFactPoint[]): SecFactPoint[] =>
    pts.filter((p) => typeof p.val === "number" && Number.isFinite(p.val) && p.val >= 0);
  // 区分「真实按季披露无形资产摊销 / 摊销占比显著」与「仅历史/年报偶发微小摊销」：
  // 防止 MSFT (摊销27%) / AVGO (摊销1400%) 被裸 Depreciation 截断，同时释放 ITW/TSLA/INVH/NKE/GOOGL/F 的完整折旧序列。
  const amortQuarterlyCount =
    pickFlowQuarterSeries(refGaap, ["AmortizationOfIntangibleAssets"], ["USD"]).length +
    quarterlyFlowSeries(nonNegativePoints(refGaap.AdjustmentForAmortization?.units?.USD ?? [])).length;
  const hasQuarterlyAmort = amortQuarterlyCount >= 2;
  const amortMedianRatio = (() => {
    const depSpans = new Map(
      dedupeDurationPoints(pickUnitPoints(refGaap.Depreciation, ["USD"]))
        .filter((p) => p.val > 0)
        .map((p) => [`${p.start}|${p.end}`, p.val]),
    );
    const ratios: number[] = [];
    for (const tag of ["AmortizationOfIntangibleAssets", "AdjustmentForAmortization"] as const) {
      for (const p of dedupeDurationPoints(pickUnitPoints(refGaap[tag], ["USD"]))) {
        if (p.val <= 0) continue;
        const d = depSpans.get(`${p.start}|${p.end}`);
        if (d && d > 0) ratios.push(p.val / d);
      }
    }
    if (!ratios.length) {
      // 若 Depreciation 仅报 YTD 而 Amortization 报单季（如 GOOGL），用单季差分后再比对
      const depQ = pickFlowQuarterSeries(refGaap, ["Depreciation"], ["USD"]);
      const amortQ = pickFlowQuarterSeries(refGaap, ["AmortizationOfIntangibleAssets"], ["USD"]);
      const depMap = new Map(depQ.filter((q) => q.val > 0).map((q) => [q.end, q.val]));
      for (const q of amortQ) {
        if (q.val <= 0) continue;
        const d = depMap.get(q.end);
        if (d && d > 0) ratios.push(q.val / d);
      }
    }
    if (!ratios.length) return null;
    ratios.sort((a, b) => a - b);
    return ratios[Math.floor(ratios.length / 2)]!;
  })();
  const amortAnnualMaterial = amortMedianRatio != null && amortMedianRatio > 0.1;
  const amortImmaterial = amortMedianRatio != null && amortMedianRatio <= 0.1;

  const DISJOINT_FLOW_LINES = new Set([
    "depreciationAmortization",
    "interestExpense",
    "pretaxIncome",
    "netInterestIncome",
    "epsBasic",
  ]);
  for (const [code, tags] of Object.entries(STATEMENT_LINE_TAGS)) {
    const kind = statementLineKind(code);
    if (!kind || kind === "ratio") continue;
    // 纯美国本土公司（如 PHM/NVR/TOL/KBH/MHO）常只申报 Domestic 税前利润；
    // 仅当公司完全未申报 Foreign 税前利润时，才允许将其作为税前利润兜底，绝不影响跨国公司。
    let effectiveTags: readonly string[] = tags;
    if (code === "pretaxIncome" && !refGaap["IncomeLossFromContinuingOperationsBeforeIncomeTaxesForeign"]) {
      effectiveTags = [...tags, "IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic"];
    }
    const at = new Map<string, number>();
    const firstFiledAt = new Map<string, string>();
    const latestFiledAt = kind === "instant" || kind === "sharesInstant" ? undefined : new Map<string, string>();
    if (kind === "instant" || kind === "sharesInstant") {
      for (const [end, p] of pickInstantSeries(gaap, effectiveTags, [kind === "instant" ? "USD" : "shares"], equivalenceGaap)) {
        at.set(end, p.val);
        if (p.firstFiled) firstFiledAt.set(end, p.firstFiled);
      }
      if (code === "temporaryEquity" && rawSupplements?.temporaryEquity.length) {
        for (const [end, p] of instantSeries(rawSupplements.temporaryEquity)) {
          if (!at.has(end)) {
            at.set(end, p.val);
            if (p.firstFiled) firstFiledAt.set(end, p.firstFiled);
          }
        }
      }
    } else {
      const unit = kind === "flow" ? ["USD"] : kind === "perShare" ? ["USD/shares"] : ["shares"];
      let extraSeries: FlowQuarter[][] | undefined;
      let extraEquivSeries: (FlowQuarter[] | undefined)[] | undefined;
      let extraStrictOnly: (boolean | undefined)[] | undefined;
      if (code === "depreciationAmortization") {
        // 100+ 标普 500 公司在现金流表分列 Depreciation 与 AmortizationOfIntangibleAssets（或 AdjustmentForAmortization ≥ 0，
        // 如 FTV/AVY/CTAS/GRMN/MCK），未单报合计数；同期同申报两者均有值时精确求和。
        const buildDepSum = (
          src: Record<string, SecConcept>,
          depTag: "Depreciation" | "CostOfGoodsAndServicesSoldDepreciation",
          amortTag: "AmortizationOfIntangibleAssets" | "AdjustmentForAmortization",
          px?: Record<string, SecConcept>,
        ): FlowQuarter[] => {
          const amortPts = nonNegativePoints(src[amortTag]?.units?.USD ?? []);
          const pxAmortPts = px ? nonNegativePoints(px[amortTag]?.units?.USD ?? []) : undefined;
          const sameFilingSum = quarterlyFlowSeries(
            reportedDurationSum(src[depTag]?.units?.USD ?? [], amortPts),
            px ? reportedDurationSum(px[depTag]?.units?.USD ?? [], pxAmortPts ?? []) : undefined,
          );
          const depQ = pickFlowQuarterSeries(src, [depTag], ["USD"], { prefixGaap: px });
          const amortQ = quarterlyFlowSeries(amortPts, pxAmortPts);
          const quarterSum = depQ.length && amortQ.length ? sumFlowSeries(depQ, amortQ) : [];
          if (!sameFilingSum.length) return quarterSum;
          const byEnd = new Map(sameFilingSum.map((q) => [q.end, q]));
          for (const q of quarterSum) if (!byEnd.has(q.end)) byEnd.set(q.end, q);
          return [...byEnd.values()].sort((a, b) => a.end.localeCompare(b.end));
        };
        const depPlusAmort = buildDepSum(gaap, "Depreciation", "AmortizationOfIntangibleAssets", prefixGaap);
        const equivDepPlusAmort = equivalenceGaap ? buildDepSum(equivalenceGaap, "Depreciation", "AmortizationOfIntangibleAssets") : undefined;
        const depPlusAdj = buildDepSum(gaap, "Depreciation", "AdjustmentForAmortization", prefixGaap);
        const equivDepPlusAdj = equivalenceGaap ? buildDepSum(equivalenceGaap, "Depreciation", "AdjustmentForAmortization") : undefined;
        const cogsDepPlusAmort = buildDepSum(gaap, "CostOfGoodsAndServicesSoldDepreciation", "AmortizationOfIntangibleAssets", prefixGaap);
        const equivCogsDepPlusAmort = equivalenceGaap
          ? buildDepSum(equivalenceGaap, "CostOfGoodsAndServicesSoldDepreciation", "AmortizationOfIntangibleAssets")
          : undefined;
        extraSeries = [];
        extraEquivSeries = [];
        extraStrictOnly = [];
        if (depPlusAmort.length) {
          extraSeries.push(depPlusAmort);
          extraEquivSeries.push(equivDepPlusAmort);
          extraStrictOnly.push(false);
        }
        if (depPlusAdj.length) {
          extraSeries.push(depPlusAdj);
          extraEquivSeries.push(equivDepPlusAdj);
          extraStrictOnly.push(false);
        }
        if (cogsDepPlusAmort.length) {
          extraSeries.push(cogsDepPlusAmort);
          extraEquivSeries.push(equivCogsDepPlusAmort);
          extraStrictOnly.push(false);
        }
        // 原始 XBRL 现金流自定义 D&A（MSFT/CSCO/MAR/PCG 等）及自定义无形资产摊销 + Depreciation（AVGO 等）
        if (rawSupplements?.depreciationAmortization.length) {
          const rawDaQ = quarterlyFlowSeries(rawSupplements.depreciationAmortization).filter((q) => !q.derived || q.val >= 0);
          if (rawDaQ.length) {
            extraSeries.push(rawDaQ);
            extraEquivSeries.push(undefined);
            extraStrictOnly.push(false);
          }
        }
        if (rawSupplements?.amortizationCustom.length) {
          const depPts = nonNegativePoints(gaap.Depreciation?.units?.USD ?? []);
          const customAmortPts = nonNegativePoints(rawSupplements.amortizationCustom);
          const sameFilingSum = quarterlyFlowSeries(reportedDurationSum(depPts, customAmortPts));
          const depQ = pickFlowQuarterSeries(gaap, ["Depreciation"], ["USD"], { prefixGaap });
          const amortQ = quarterlyFlowSeries(customAmortPts);
          const quarterSum = depQ.length && amortQ.length ? sumFlowSeries(depQ, amortQ) : [];
          const byEnd = new Map(sameFilingSum.map((q) => [q.end, q]));
          for (const q of quarterSum) if (!byEnd.has(q.end)) byEnd.set(q.end, q);
          const rawDepAmort = [...byEnd.values()].filter((q) => !q.derived || q.val >= 0).sort((a, b) => a.end.localeCompare(b.end));
          if (rawDepAmort.length) {
            extraSeries.push(rawDepAmort);
            extraEquivSeries.push(undefined);
            extraStrictOnly.push(false);
          }
        }
        // 当公司有显著摊销且现行 DepreciationDepletionAndAmortization 实际与 Depreciation 完全一致（如 F: 5737M===5737M），
        // 仅允许严格 ±2% 重叠拼接，绝不在无重叠时拿裸 Depreciation 冒充 D&A。
        if (hasQuarterlyAmort || amortAnnualMaterial) {
          const depOnly = pickFlowQuarterSeries(gaap, ["Depreciation"], ["USD"], { prefixGaap });
          const equivDepOnly = equivalenceGaap ? pickFlowQuarterSeries(equivalenceGaap, ["Depreciation"], ["USD"]) : undefined;
          if (depOnly.length) {
            extraSeries.push(depOnly);
            extraEquivSeries.push(equivDepOnly);
            extraStrictOnly.push(true);
          }
        }
        if (!extraSeries.length) {
          extraSeries = undefined;
          extraEquivSeries = undefined;
          extraStrictOnly = undefined;
        }
      }
      const isDa = code === "depreciationAmortization";
      const allowDisjoint = DISJOINT_FLOW_LINES.has(code);
      for (const q of pickFlowQuarterSeries(gaap, effectiveTags, unit, {
        equivalenceGaap,
        prefixGaap,
        extraSeries,
        extraEquivSeries,
        extraStrictOnly,
        allowDisjointTagSwitch: allowDisjoint,
        preferDeeperFresh: allowDisjoint,
        preferNonNegative: isDa,
        nonNegativeDerived: isDa,
      })) {
        // 加权平均股数不可由「全年 − 九个月」差分得到单季，只收直接披露的季度。
        if (kind === "sharesFlow" && q.derived) continue;
        at.set(q.end, q.val);
        if (q.filed) firstFiledAt.set(q.end, q.filed);
        const lf = q.latestFiled ?? q.filed;
        if (lf) latestFiledAt!.set(q.end, lf);
      }
      // 纯折旧公司（从未报摊销，如 UNP）或无形资产摊销占比极低（≤10%，如 GOOGL/HUM/HRL/TXN）的公司：
      // 已由完整 D&A 或 Depreciation+Amortization 覆盖的季度绝对不覆盖，仅补仍缺失的季度。
      if (isDa && ((!hasQuarterlyAmort && !amortAnnualMaterial) || amortImmaterial)) {
        for (const q of pickFlowQuarterSeries(gaap, ["Depreciation"], ["USD"], {
          equivalenceGaap,
          prefixGaap,
          preferNonNegative: true,
          nonNegativeDerived: true,
        })) {
          if (at.has(q.end) || q.val < 0) continue;
          at.set(q.end, q.val);
          if (q.filed) firstFiledAt.set(q.end, q.filed);
          const lf = q.latestFiled ?? q.filed;
          if (lf) latestFiledAt!.set(q.end, lf);
        }
      }
    }
    if (at.size) out.push({ code, kind, at, ...(firstFiledAt.size ? { firstFiledAt } : {}), ...(latestFiledAt?.size ? { latestFiledAt } : {}) });
  }
  return out;
}

function yoyQuarter(series: FlowQuarter[], idx: number): number | null {
  const curr = series[idx]!;
  const currEndMs = dateMs(curr.end);
  for (let j = idx - 1; j >= 0; j--) {
    const gap = Math.round((currEndMs - dateMs(series[j]!.end)) / DAY_MS);
    if (gap >= 330 && gap <= 400) return yoy(curr.val, series[j]!.val);
    if (gap > 400) break;
  }
  return null;
}

/** 拆股/并股因子只会是简单整数比 */
const SPLIT_FACTORS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30, 40, 50, 100];

/**
 * 候选倍数 = 1 + 单次拆股 + **同向两次复合**（AAPL 2014 的 7:1 叠 2020 的 4:1 = 28，
 * 单因子表里没有 28，深历史里两次拆股会在一步内被跨过——只给单因子会误选 25/30）。
 * 只做同向复合、上限 200：混向乘积（5/4=1.25、4/3=1.33…）会落进自然漂移带，
 * 把大额回购/增发误判成拆股。
 */
const SPLIT_CANDIDATES = (() => {
  const up = new Set<number>(SPLIT_FACTORS);
  for (const a of SPLIT_FACTORS) {
    for (const b of SPLIT_FACTORS) {
      if (a * b <= 200) up.add(a * b);
    }
  }
  return [1, ...up, ...[...up].map((f) => 1 / f)];
})();

/** 自然漂移带（回购/增发）：相邻比值落此带内不认为发生拆股 */
const DRIFT_BAND_LOG = Math.log(1.33);
/**
 * 脏点门槛：与参考差 20 倍以上、又无法用任何拆股因子解释的点（如 AAPL 2014-03-29 的
 * CommonStockSharesOutstanding = 8.6e5，比真值小 4 个数量级）。这类点若被「接受为新参考」，
 * 会把它之前的全部历史钉死在错误刻度上（实测：AAPL 2008–2013 股本整段留在拆股前刻度，
 * PIT 市值差 28 倍）。故判为脏点：丢弃该点且不更新参考。
 */
const JUNK_RATIO = 20;

export type KnownSplitEvent = { exDate: string; ratio: number };

function buildSplitCandidatesByQuarter(
  fiscalDates: readonly string[],
  splits: readonly KnownSplitEvent[],
): number[][] {
  const valid = splits
    .filter(
      (s) =>
        typeof s.exDate === "string" &&
        Number.isFinite(s.ratio) &&
        s.ratio > 0 &&
        Math.abs(s.ratio - 1) > 1e-6,
    )
    .sort((a, b) => a.exDate.localeCompare(b.exDate));
  return fiscalDates.map((d) => {
    const allowed = new Set<number>([1]);
    const after = valid.filter((s) => s.exDate > d);
    let products = [1];
    for (const s of after) {
      const next: number[] = [];
      for (const p of products) {
        next.push(p, p * s.ratio);
      }
      products = next;
    }
    for (const p of products) {
      if (p > 0 && Number.isFinite(p)) {
        allowed.add(p);
        allowed.add(1 / p);
      }
    }
    return [...allowed];
  });
}

function scaleFactorsBackwardDetailed(
  values: (number | null)[],
  candidatesByIndex?: readonly (readonly number[])[],
): { factors: (number | null)[]; refs: (number | null)[] } {
  const factors: (number | null)[] = new Array(values.length).fill(1);
  const refs: (number | null)[] = new Array(values.length).fill(null);
  let ref: number | null = null;
  for (let i = values.length - 1; i >= 0; i--) {
    const v = values[i];
    if (v == null || !Number.isFinite(v) || v <= 0) continue;
    if (ref == null) {
      ref = v;
      refs[i] = ref;
      continue;
    }
    refs[i] = ref;
    const candidates = candidatesByIndex?.[i] ?? SPLIT_CANDIDATES;
    // 容差带内可能有多个因子命中（如 ×5 与 ×6 都落带内），取对数偏差最小者
    let best = 1;
    let bestDev = Infinity;
    for (const f of candidates) {
      const dev = Math.abs(Math.log((v * f) / ref));
      if (dev < bestDev) {
        bestDev = dev;
        best = f;
      }
    }
    if (bestDev <= DRIFT_BAND_LOG) {
      factors[i] = best;
      ref = v * best;
    } else if (Math.max(v / ref, ref / v) > JUNK_RATIO) {
      factors[i] = null; // 脏点：丢弃，参考不动（否则毒化其之前的整段历史）
    } else {
      // 无法用拆股解释的跳变（大额增发/回购等）：接受为新参考，不做换算
      ref = v;
    }
  }
  return { factors, refs };
}

/**
 * 股本类序列的拆股口径归一（后向游走）。
 * 问题：XBRL 历史点是否按最新拆股口径重述，取决于「该期末最后一次被哪份财报披露」，
 * 因此拆股后（如 DECK 2024-09 的 6:1）序列会混杂拆前/拆后口径、甚至交替跳变。
 * 做法：从最新值往回走，相邻比值落在 [0.75,1.33] 视为自然漂移；否则尝试乘/除一个
 * 拆股倍数把它拉回参考带。
 *
 * 返回每行「换算到最新口径」的乘数；**null = 该点判为脏值，调用方应丢弃**。
 */
export function scaleFactorsBackward(
  values: (number | null)[],
  candidatesByIndex?: readonly (readonly number[])[],
): (number | null)[] {
  return scaleFactorsBackwardDetailed(values, candidatesByIndex).factors;
}

/** dei.EntityCommonStockSharesOutstanding：封面日期滞后于季末，取季末后 120 天内最近一点 */
function deiSharesNear(facts: unknown, endIso: string, source?: QuarterSource): InstantPoint | null {
  const dei = (facts as { facts?: { dei?: Record<string, SecConcept> } }).facts?.dei;
  const pts = pickUnitPoints(dei?.["EntityCommonStockSharesOutstanding"], ["shares"]);
  return sharesNearFromPoints(pts, endIso, source);
}

function sharesNearFromPoints(pts: readonly SecFactPoint[], endIso: string, source?: QuarterSource): InstantPoint | null {
  const endMs = dateMs(endIso);
  let best: { end: string; val: number; firstFiled: string } | null = null;
  for (const p of pts) {
    if (source && (p.accn !== source.accession || p.filed !== source.filed || p.form !== source.form
      || (p.sourceCik ?? source.issuer) !== source.cik)) continue;
    if (
      typeof p.end !== "string" ||
      typeof p.val !== "number" ||
      !Number.isFinite(p.val) ||
      p.val <= 0 ||
      isFiledBeforeEnd(p.filed, p.end)
    ) {
      continue;
    }
    const gap = (dateMs(p.end) - endMs) / DAY_MS;
    if (gap < 0 || gap > 120) continue;
    const filed = p.filed ?? "";
    if (!best || p.end < best.end) {
      best = { end: p.end, val: p.val, firstFiled: filed };
    } else if (p.end === best.end && filed && (!best.firstFiled || filed < best.firstFiled)) {
      best.firstFiled = filed;
    }
  }
  return best ? { val: best.val, firstFiled: best.firstFiled } : null;
}

/**
 * companyfacts → 标准化季度三表序列（升序）。
 * 以营收单季序列为骨架（营收缺失的季度丢弃），其余字段尽量对齐补充。
 */
export function extractQuarterlyFundamentals(
  facts: unknown,
  opts: { maxQuarters?: number; splits?: readonly KnownSplitEvent[]; replay?: boolean; symbol?: string } = {},
): SecQuarterlyFundamentals[] {
  const maxQuarters = opts.maxQuarters ?? 16;
  if (!(facts as { facts?: unknown })?.facts) return [];
  const { data, sources, equivalenceGaap } = isolateQuarterFacts(facts, !opts.replay);
  // Even a YTD prefix, YoY or split reference must not come from another issuer.
  const issuers = new Set([...sources.values()].map(s => s.cik));
  if (issuers.size <= 1) return normalizeQuarters(data, sources, maxQuarters, opts.splits, equivalenceGaap, undefined, opts.symbol);
  const currentCik = Number(data.cik);
  const predRules = SEC_PREDECESSORS.filter(r => r.current === currentCik);
  const filterByCik = (src: Record<string, SecConcept> | undefined, cik: number): Record<string, SecConcept> =>
    Object.fromEntries(Object.entries(src ?? {}).map(([tag, concept]) =>
      [tag, { units: Object.fromEntries(Object.entries(concept.units ?? {}).map(([unit, points]) =>
        [unit, points.filter(p => (p.sourceCik ?? currentCik) === cik)])) }]));
  // 经核实的法定/会计前身同财年 YTD 前置点：仅允许继任主体在年中迁移季（如 XOM 2026Q2）做累计差分，
  // 绝不允许前身从继任者借数，也不单独输出前身季度。
  const buildSuccessorPrefixGaap = (): Record<string, SecConcept> | undefined => {
    if (!predRules.length) return undefined;
    const out: Record<string, SecConcept> = {};
    for (const [tag, concept] of Object.entries(data.facts["us-gaap"] ?? {})) {
      const units: Record<string, SecFactPoint[]> = {};
      for (const [unit, points] of Object.entries(concept.units ?? {})) {
        const eligible = points.filter(p => {
          const pCik = p.sourceCik ?? currentCik;
          if (pCik === currentCik || !p.start || !p.end) return false;
          const rule = predRules.find(r => r.predecessor === pCik && p.end! < r.before);
          if (!rule) return false;
          const daysBeforeSwitch = Math.round((dateMs(rule.before) - dateMs(p.start)) / DAY_MS);
          return daysBeforeSwitch >= 0 && daysBeforeSwitch <= 400;
        });
        if (eligible.length) units[unit] = eligible;
      }
      if (Object.keys(units).length) out[tag] = { units };
    }
    return Object.keys(out).length ? out : undefined;
  };
  const successorPrefixGaap = buildSuccessorPrefixGaap();
  const rows = [...issuers].flatMap(cik => {
    const gaap = filterByCik(data.facts["us-gaap"], cik);
    const eqGaap = filterByCik(equivalenceGaap, cik);
    const pxGaap = cik === currentCik ? successorPrefixGaap : undefined;
    return normalizeQuarters({ ...data, cik, facts: { ...data.facts, "us-gaap": gaap },
      statementSupplement: data.statementSupplement?.filter(p => Number(p.cik) === cik),
      rawXbrlSupplement: data.rawXbrlSupplement?.filter(p => Number(p.cik) === cik) }, sources, maxQuarters, opts.splits, eqGaap, pxGaap, opts.symbol);
  });
  const sorted = rows.sort((a, b) => a.fiscalDate.localeCompare(b.fiscalDate));
  return [...new Map(sorted.map(r => [r.period, r])).values()].slice(-maxQuarters);
}

function normalizeQuarters(
  facts: unknown,
  sources: Map<string, QuarterSource>,
  maxQuarters: number,
  splits?: readonly KnownSplitEvent[],
  equivalenceGaap?: Record<string, SecConcept>,
  prefixGaap?: Record<string, SecConcept>,
  symbol?: string,
) {
  const gaap = (facts as { facts?: { "us-gaap"?: Record<string, SecConcept> } }).facts?.["us-gaap"];
  if (!gaap) return [];
  const statement = statementSupplementFlows(facts);
  const rawSupplements = extractRawXbrlSupplements(facts, symbol);

  const flowSeries = (names: readonly string[], unitKeys: string[]) =>
    pickFlowQuarterSeries(gaap, names, unitKeys, { equivalenceGaap, prefixGaap });

  // 深历史拼接来源（都不进主候选表，只在时代拼接时按口径一致性择用）：
  // 1) ASC606（2018 生效）之前营收常拆成「商品 / 服务」两个 tag —— 现行 tag 最早只到 2017
  //    （10-K 重述的对比年），2010–2016 的营收几乎都挂在旧 tag 上。只取商品会比总营收低
  //    几个点（KO 实测 5.2%），故先合成总额；纯服务公司（CRM/ORCL）则走 services 单支。
  // 2) 银行没有单一总营收 tag：总营收 = 净利息收入 + 非利息收入（与 RevenuesNetOfInterestExpense
  //    同口径）。这条**不能只作「主候选为空」的兜底**——WFC/FITB/USB 这类主候选非空但只覆盖
  //    2018 起，深历史全在 NII/非息两支里（2008 起），必须作为常备拼接来源。
  const goodsQ = pickFlowQuarterSeries(gaap, ["SalesRevenueGoodsNet"], ["USD"], { equivalenceGaap, prefixGaap });
  const servicesQ = pickFlowQuarterSeries(gaap, ["SalesRevenueServicesNet"], ["USD"], { equivalenceGaap, prefixGaap });
  const preAsc606Total = goodsQ.length && servicesQ.length ? sumFlowSeries(goodsQ, servicesQ) : [];
  const nii = pickFlowQuarterSeries(gaap, ["InterestIncomeExpenseNet"], ["USD"], { equivalenceGaap, prefixGaap });
  const nonInterest = pickFlowQuarterSeries(gaap, ["NoninterestIncome"], ["USD"], { equivalenceGaap, prefixGaap });
  const bankTotal = nii.length && nonInterest.length ? sumFlowSeries(nii, nonInterest) : [];
  const pmNetRevenue = Number((facts as { cik?: number }).cik) === 1413329 ? quarterlyFlowSeries(reportedDurationDifference(
    gaap.SalesRevenueNet?.units?.USD ?? [], gaap.ExciseAndSalesTaxes?.units?.USD ?? [],
  ).filter(p => p.end && p.end < "2018-01-01")) : [];

  const eqGoodsQ = equivalenceGaap ? pickFlowQuarterSeries(equivalenceGaap, ["SalesRevenueGoodsNet"], ["USD"]) : [];
  const eqServicesQ = equivalenceGaap ? pickFlowQuarterSeries(equivalenceGaap, ["SalesRevenueServicesNet"], ["USD"]) : [];
  const eqPreAsc606Total = eqGoodsQ.length && eqServicesQ.length ? sumFlowSeries(eqGoodsQ, eqServicesQ) : undefined;
  const eqNii = equivalenceGaap ? pickFlowQuarterSeries(equivalenceGaap, ["InterestIncomeExpenseNet"], ["USD"]) : [];
  const eqNonInterest = equivalenceGaap ? pickFlowQuarterSeries(equivalenceGaap, ["NoninterestIncome"], ["USD"]) : [];
  const eqBankTotal = eqNii.length && eqNonInterest.length ? sumFlowSeries(eqNii, eqNonInterest) : undefined;

  // 发行人旧版总营收标签；其他公司同名标签可能只是分部/业务子项。
  // 仍走至少两个同口径重叠季的普通拼接校验，不缩放或覆盖已有季度。
  const revenueAliases: string[] = Number((facts as { cik?: number }).cik) === 1035002
    ? ["RefiningAndMarketingRevenue"] // Valero：合并利润表 Operating revenues
    : [1045609, 1289490].includes(Number((facts as { cik?: number }).cik))
      ? ["RealEstateRevenueNet"] // PLD / EXR：旧版 Total revenues
      : Number((facts as { cik?: number }).cik) === 1164727 ? ["RevenueMineralSales"]
        : [2012383, 1364742].includes(Number((facts as { cik?: number }).cik)) ? ["RevenuesExcludingInterestAndDividends"] : [];
  // Hasbro 自 FY2024 10-K（2025-02 申报）起 Revenues 只出现在分部附注、未抵销分部间收入，
  // 合并利润表净营收是合同收入 tag；按申报日剔除，2024 年前同口径的旧点仍可拼接深历史。
  const filterHasbroRev = (src: Record<string, SecConcept> | undefined) =>
    src && Number((facts as { cik?: number }).cik) === 46080 && src.Revenues?.units
      ? { ...src, Revenues: { ...src.Revenues, units: Object.fromEntries(Object.entries(src.Revenues.units)
        .map(([unit, points]) => [unit, points.filter(p => Boolean(p.filed && p.filed < "2025-01-01"))])) } }
      : src;
  const revenueGaap = filterHasbroRev(gaap)!;
  const revenueEqGaap = filterHasbroRev(equivalenceGaap);
  let revenueQ = pickFlowQuarterSeries(revenueGaap, FLOW_CONCEPTS.revenue, ["USD"], {
    magnitudeTieBreak: true,
    equivalenceGaap: revenueEqGaap,
    prefixGaap,
    extraSeries: [preAsc606Total, goodsQ, servicesQ, bankTotal, pmNetRevenue, quarterlyFlowSeries(statement.revenue)],
    extraEquivSeries: [eqPreAsc606Total, eqGoodsQ, eqServicesQ, eqBankTotal, undefined, undefined],
  });
  if (TOTAL_OPERATING_REVENUE_CIKS.has(Number((facts as { cik?: number }).cik))) {
    // 总经营收入可小于合同收入（衍生品损失），不能按末端金额较大/更新选择合同子项。
    // 同一总额换tag仍用既有重叠验证；缺总额时保持缺失，不把合同收入冒充总营收。
    revenueQ = pickFlowQuarterSeries(gaap, ["Revenues", "RegulatedAndUnregulatedOperatingRevenue"], ["USD"], { equivalenceGaap, prefixGaap });
  }
  const originalRevenue = new Map(revenueQ.map(q => [q.end, q]));
  const eqMainRev = revenueEqGaap ? pickFlowQuarterSeries(revenueEqGaap, FLOW_CONCEPTS.revenue, ["USD"], { magnitudeTieBreak: true }) : [];
  for (const name of revenueAliases) {
    const older = quarterlyFlowSeries(pickUnitPoints(gaap[name], ["USD"]), prefixGaap ? pickUnitPoints(prefixGaap[name], ["USD"]) : undefined);
    const eqOlder = equivalenceGaap ? quarterlyFlowSeries(pickUnitPoints(equivalenceGaap[name], ["USD"])) : [];
    const equivAgreed = eqMainRev.length && eqOlder.length
      ? eraSpliceFactor(eqMainRev, eqOlder) != null || eraSpliceFactor(eqOlder, eqMainRev) != null
      : false;
    const overlaps = older.filter(q => originalRevenue.has(q.end));
    for (const q of older) {
      if (!revenueQ.length || q.end >= revenueQ[0]!.end) continue;
      const nearby = [...overlaps].sort((a, b) => Math.abs(dateMs(a.end) - dateMs(q.end))
        - Math.abs(dateMs(b.end) - dateMs(q.end))).slice(0, 4);
      const localAgreed = nearby.filter(p => p.val !== 0 && originalRevenue.get(p.end)!.val !== 0).length >= 2
        && nearby.every(p => Math.abs(p.val - originalRevenue.get(p.end)!.val)
          <= Math.max(1, Math.abs(p.val), Math.abs(originalRevenue.get(p.end)!.val)) * 0.02);
      if (!localAgreed && !equivAgreed) continue;
      revenueQ.push(q);
    }
    revenueQ.sort((a, b) => a.end.localeCompare(b.end));
  }
  if (Number((facts as { cik?: number }).cik) === 906107) {
    // EQR 2020Q2起收入表只列Rental income。保留已知总营收，租赁科目只补缺口。
    // 2019的同名ASC842子项不等于总营收；2021起才与旧租赁科目重叠一致。
    const filterEqr = (src: Record<string, SecConcept> | undefined) => {
      if (!src) return src;
      const out = { ...src };
      const concept = src.OperatingLeaseLeaseIncome;
      if (concept?.units) out.OperatingLeaseLeaseIncome = { ...concept, units: Object.fromEntries(
        Object.entries(concept.units).map(([unit, points]) => [unit, points.filter(p => p.start && p.start >= "2021-01-01")]),
      ) };
      return out;
    };
    const rental = pickFlowQuarterSeries(filterEqr(gaap)!, ["OperatingLeaseLeaseIncome", "OperatingLeasesIncomeStatementLeaseRevenue"], ["USD"], { equivalenceGaap: filterEqr(equivalenceGaap), prefixGaap });
    const combined = new Map(revenueQ.map(q => [q.end, q]));
    for (const q of rental) if (q.end >= "2020-04-01" && !combined.has(q.end)) combined.set(q.end, q);
    revenueQ = [...combined.values()].sort((a, b) => a.end.localeCompare(b.end));
  }
  if (Number((facts as { cik?: number }).cik) === 906345) {
    // CPT利润表Property revenues是主营营收；ASC606科目仅为其他收入中的管理费。
    revenueQ = pickFlowQuarterSeries(gaap, ["OperatingLeaseLeaseIncome", "OperatingLeasesIncomeStatementLeaseRevenue", "RealEstateRevenueNet"], ["USD"], { equivalenceGaap, prefixGaap });
  }
  for (const q of quarterlyFlowSeries(rawSupplements.revenue)) {
    if (!revenueQ.some((p) => p.end === q.end)) revenueQ.push(q);
  }
  // 专营行业纯经营收入兜底（仅当公司完全未申报任何主营收标签时生效，绝不影响一般公司及无营收 SPAC/生物医药）：
  // 覆盖 BDC/RIC（GrossInvestmentIncomeOperating）、专业金融/mREIT（InterestAndDividendIncomeOperating）、
  // 及油气矿业（OilAndGasRevenue / RevenueMineralSales）；租赁收入严格按已核实发行人处理，不全局推广。
  if (!revenueQ.length) {
    revenueQ = pickFlowQuarterSeries(
      gaap,
      [
        "GrossInvestmentIncomeOperating",
        "InterestAndDividendIncomeOperating",
        "OilAndGasRevenue",
        "RevenueMineralSales",
      ],
      ["USD"],
      { equivalenceGaap, prefixGaap, allowDisjointTagSwitch: true },
    );
  }
  revenueQ.sort((a, b) => a.end.localeCompare(b.end));
  const grossQ = flowSeries(FLOW_CONCEPTS.grossProfit, ["USD"]);
  const opQ = flowSeries(FLOW_CONCEPTS.operatingIncome, ["USD"]);
  const niQ = flowSeries(FLOW_CONCEPTS.netIncome, ["USD"]);
  // NetIncomeLoss为归母净利润，ProfitLoss含少数股东；只在两项同期明确披露时相减。
  // 原有季度不变；不以缺失少数股东损益推定为零，也不使用仅持续经营的少数股东子项。
  const parentIncome = quarterlyFlowSeries(reportedDurationDifference(
    gaap.ProfitLoss?.units?.USD ?? [], gaap.NetIncomeLossAttributableToNoncontrollingInterest?.units?.USD ?? [],
  ));
  const niDates = new Set(niQ.map(q => q.end));
  for (const q of parentIncome) if (!niDates.has(q.end)) niQ.push(q);
  for (const q of quarterlyFlowSeries(statement.netIncome)) if (!niQ.some(p => p.end === q.end)) niQ.push(q);
  niQ.sort((a, b) => a.end.localeCompare(b.end));
  const epsQ = pickFlowQuarterSeries(gaap, FLOW_CONCEPTS.eps, ["USD/shares", "pure"], {
    equivalenceGaap,
    prefixGaap,
    allowDisjointTagSwitch: true,
    preferDeeperFresh: true,
  });
  const epsBasicFallbackQ = pickFlowQuarterSeries(
    gaap,
    ["EarningsPerShareBasic", "EarningsPerShareBasicAndDiluted"],
    ["USD/shares", "pure"],
    { equivalenceGaap, prefixGaap, allowDisjointTagSwitch: true },
  );
  // 持续经营每股收益兜底（覆盖 MNST/VRSN/GD/ABNB/WEC/REG/TAP/KIM/CAH/CTVA 等仅报 ContinuingOperations EPS 的公司）：
  // 1) 同申报同时披露持续+终止经营每股收益（兼容两套 US-GAAP 终止经营标签拼写）时直接求和得到完整 EPS；
  // 2) 当季无终止经营（discontinuedOperations 缺失或为 0）时，持续经营 EPS 与完整 EPS 完全等价。
  const discDilPts = [
    ...pickUnitPoints(gaap.IncomeLossFromDiscontinuedOperationsNetOfTaxPerDilutedShare, ["USD/shares"]),
    ...pickUnitPoints(gaap.DiscontinuedOperationIncomeLossFromDiscontinuedOperationNetOfTaxPerDilutedShare, ["USD/shares"]),
  ];
  const pxDiscDilPts = prefixGaap
    ? [
        ...pickUnitPoints(prefixGaap.IncomeLossFromDiscontinuedOperationsNetOfTaxPerDilutedShare, ["USD/shares"]),
        ...pickUnitPoints(prefixGaap.DiscontinuedOperationIncomeLossFromDiscontinuedOperationNetOfTaxPerDilutedShare, ["USD/shares"]),
      ]
    : [];
  const contDilEpsQ = pickFlowQuarterSeries(
    gaap,
    ["IncomeLossFromContinuingOperationsPerDilutedShare"],
    ["USD/shares", "pure"],
    { equivalenceGaap, prefixGaap },
  );
  const contPlusDiscDilEpsQ = quarterlyFlowSeries(
    reportedDurationSum(
      pickUnitPoints(gaap.IncomeLossFromContinuingOperationsPerDilutedShare, ["USD/shares"]),
      discDilPts,
    ),
    prefixGaap
      ? reportedDurationSum(
          pickUnitPoints(prefixGaap.IncomeLossFromContinuingOperationsPerDilutedShare, ["USD/shares"]),
          pxDiscDilPts,
        )
      : undefined,
  );
  const discBasicPts = [
    ...pickUnitPoints(gaap.IncomeLossFromDiscontinuedOperationsNetOfTaxPerBasicShare, ["USD/shares"]),
    ...pickUnitPoints(gaap.DiscontinuedOperationIncomeLossFromDiscontinuedOperationNetOfTaxPerBasicShare, ["USD/shares"]),
  ];
  const pxDiscBasicPts = prefixGaap
    ? [
        ...pickUnitPoints(prefixGaap.IncomeLossFromDiscontinuedOperationsNetOfTaxPerBasicShare, ["USD/shares"]),
        ...pickUnitPoints(prefixGaap.DiscontinuedOperationIncomeLossFromDiscontinuedOperationNetOfTaxPerBasicShare, ["USD/shares"]),
      ]
    : [];
  const contBasicEpsQ = pickFlowQuarterSeries(
    gaap,
    ["IncomeLossFromContinuingOperationsPerBasicShare"],
    ["USD/shares", "pure"],
    { equivalenceGaap, prefixGaap },
  );
  const contPlusDiscBasicEpsQ = quarterlyFlowSeries(
    reportedDurationSum(
      pickUnitPoints(gaap.IncomeLossFromContinuingOperationsPerBasicShare, ["USD/shares"]),
      discBasicPts,
    ),
    prefixGaap
      ? reportedDurationSum(
          pickUnitPoints(prefixGaap.IncomeLossFromContinuingOperationsPerBasicShare, ["USD/shares"]),
          pxDiscBasicPts,
        )
      : undefined,
  );
  const rawEpsDilQ = rawSupplements.epsDiluted.length ? quarterlyFlowSeries(rawSupplements.epsDiluted) : [];
  const rawEpsBasicQ = rawSupplements.epsBasic.length ? quarterlyFlowSeries(rawSupplements.epsBasic) : [];
  const rawSharesDilQ = rawSupplements.sharesDiluted.length
    ? quarterlyFlowSeries(rawSupplements.sharesDiluted).filter((q) => !q.derived)
    : [];
  const rawSharesBasicQ = rawSupplements.sharesBasic.length
    ? quarterlyFlowSeries(rawSupplements.sharesBasic).filter((q) => !q.derived)
    : [];
  const ocfQ = flowSeries(FLOW_CONCEPTS.ocf, ["USD"]);
  // 明确总额优先；仅两部分在同一申报同时披露时合成全集团现金流。
  // 保留原有仅持续经营映射的回退，不把缺失的终止经营现金流推定为零。
  const directCash = flowSeries(["NetCashProvidedByUsedInOperatingActivities"], ["USD"]);
  const directCashDates = new Set(directCash.map(p => p.end));
  const summedCash = quarterlyFlowSeries(reportedDurationSum(
    gaap.NetCashProvidedByUsedInOperatingActivitiesContinuingOperations?.units?.USD ?? [],
    gaap.CashProvidedByUsedInOperatingActivitiesDiscontinuedOperations?.units?.USD ?? [],
  ));
  for (const point of [...directCash, ...summedCash.filter(p => !directCashDates.has(p.end))]) {
    const at = ocfQ.findIndex(p => p.end === point.end);
    if (at < 0) ocfQ.push(point); else ocfQ[at] = point;
  }
  // 官方合并现金流表的明确总额补缺；不把“持续经营/已终止经营”子项改名为总额。
  for (const q of quarterlyFlowSeries(statement.ocf)) if (!ocfQ.some(p => p.end === q.end)) ocfQ.push(q);
  ocfQ.sort((a, b) => a.end.localeCompare(b.end));
  // 已核实的现金流表科目：Other/净额标签不能作为全市场总资本开支回退。
  // Lilly 旧 net tag 实为 PPE 购置（处置收入另列）；Verizon OtherProductive 实为 Capital expenditures。
  const issuerCik = Number((facts as { cik?: number }).cik);
  const capexAliases = issuerCik === 59478
    ? ["PaymentsToAcquireOtherPropertyPlantAndEquipment", "PaymentsForProceedsFromProductiveAssets"]
    : issuerCik === 732712 ? ["PaymentsToAcquireOtherProductiveAssets"]
      : [8670, 783325].includes(issuerCik) ? ["PaymentsToAcquireOtherPropertyPlantAndEquipment"]
        : issuerCik === 1297996 ? ["PaymentsToDevelopRealEstateAssets"]
          : issuerCik === 4904 ? ["PaymentsForConstructionInProcess"]
            : issuerCik === 1705696 ? ["PaymentsToAcquireOtherPropertyPlantAndEquipment"]
              : issuerCik === 1751788 ? ["PaymentsToAcquireMachineryAndEquipment"]
                : issuerCik === 1539838 ? ["PaymentsToExploreAndDevelopOilAndGasProperties"]
                : [1841666, 6769].includes(issuerCik) ? ["PaymentsToExploreAndDevelopOilAndGasProperties"] : [];
  const singleCapexRoles = STATEMENT_CAPEX_ROLES[issuerCik];
  if (singleCapexRoles?.length === 1 && issuerCik !== 1705696) {
    for (const tag of singleCapexRoles[0]!) {
      if (
        gaap[tag] &&
        !(FLOW_CONCEPTS.capex as readonly string[]).includes(tag) &&
        !capexAliases.includes(tag)
      ) {
        capexAliases.push(tag);
      }
    }
  }
  const capexGaap = { ...gaap };
  const capexEqGaap = equivalenceGaap ? { ...equivalenceGaap } : undefined;
  const reportedCapex = issuerReportedCashCapex(facts);
  if (reportedCapex.length) {
    // 计算时保留发行人命名空间；仍须与标准科目同区间金额重叠验证才能跨tag差分。
    capexGaap.__issuerReportedCashCapex = { units: { USD: reportedCapex } };
    if (capexEqGaap) capexEqGaap.__issuerReportedCashCapex = { units: { USD: reportedCapex } };
    capexAliases.push("__issuerReportedCashCapex");
  }
  // Verizon 2019 年前的同名 Other tag 是其他投资项目，不能误当资本开支。
  // 2019 年三个季度与旧总额 tag 相同，此后才承接 Capital expenditures。
  for (const [name, keep] of (issuerCik === 783325
    ? [["PaymentsToAcquireOtherPropertyPlantAndEquipment", (p: SecFactPoint) => Boolean(p.start && p.start >= "2023-01-01")]]
    : issuerCik === 732712
    ? [["PaymentsToAcquireOtherProductiveAssets", (p: SecFactPoint) => Boolean(p.start && p.start >= "2019-01-01")]]
    : issuerCik === 59478 ? [["PaymentsForProceedsFromProductiveAssets", (p: SecFactPoint) => Boolean(p.end && p.end <= "2019-06-30")]]
    // Diamondback：2022 起该科目是现金流表「Additions to oil and natural gas properties」，
    // 资产收购在 PaymentsToAcquireOilAndGasProperty。2021 及以前只是钻完井子项，不能单独当资本开支。
    : issuerCik === 1539838 ? [["PaymentsToExploreAndDevelopOilAndGasProperties", (p: SecFactPoint) => Boolean(p.start && p.start >= "2022-01-01")]] : []) as [string, (p: SecFactPoint) => boolean][]) {
    const concept = gaap[name];
    if (concept?.units) capexGaap[name] = { ...concept, units: Object.fromEntries(Object.entries(concept.units).map(([unit, points]) => [unit, points.filter(keep)])) };
    const eqConcept = capexEqGaap?.[name];
    if (capexEqGaap && eqConcept?.units) capexEqGaap[name] = { ...eqConcept, units: Object.fromEntries(Object.entries(eqConcept.units).map(([unit, points]) => [unit, points.filter(keep)])) };
  }
  const capexNames = issuerCik === 4904 ? ["PaymentsForConstructionInProcess"] : [...FLOW_CONCEPTS.capex, ...capexAliases];
  let capexQ = pickFlowQuarterSeries(capexGaap, capexNames, ["USD"], {
    equivalenceGaap: capexEqGaap,
    prefixGaap,
    allowDisjointTagSwitch: true,
    preferDeeperFresh: true,
    nonNegativeDerived: true,
  });
  // 已核实需多项现金支出的发行人，单个PPE/改造子项不能代替完整资本开支；
  // 若全部标准 us-gaap 分项角色在同申报同期间均有非负现金额，直接精确求和（如 VRT/URI/EQIX/CPT/KIM/DOC/PLD/EQR），不把缺项当零。
  const multiCapexRoles = STATEMENT_CAPEX_ROLES[issuerCik];
  if ((multiCapexRoles?.length ?? 0) > 1) {
    const sumRolesFromGaap = (src: Record<string, SecConcept> | undefined): SecFactPoint[] => {
      if (!src) return [];
      const groups = new Map<string, { sample: SecFactPoint; roles: Map<number, number | null> }>();
      for (let roleIdx = 0; roleIdx < multiCapexRoles!.length; roleIdx++) {
        for (const tag of multiCapexRoles![roleIdx]!) {
          for (const p of pickUnitPoints(src[tag], ["USD"])) {
            if (!p.start || !p.end || !isSecPeriodicForm(p.form) || isFiledBeforeEnd(p.filed, p.end)
              || typeof p.val !== "number" || !Number.isFinite(p.val) || p.val < 0) continue;
            const key = `${p.accn ?? ""}|${p.filed ?? ""}|${p.start}|${p.end}`;
            const g = groups.get(key) ?? { sample: p, roles: new Map<number, number | null>() };
            const prev = g.roles.get(roleIdx);
            g.roles.set(roleIdx, prev === null || (prev != null && prev !== p.val) ? null : p.val);
            groups.set(key, g);
          }
        }
      }
      const outPts: SecFactPoint[] = [];
      for (const { sample, roles } of groups.values()) {
        if (roles.size !== multiCapexRoles!.length || [...roles.values()].some(v => v == null)) continue;
        const total = [...roles.values()].reduce<number>((s, v) => s + v!, 0);
        if (Number.isFinite(total)) outPts.push({ ...sample, val: total });
      }
      return outPts;
    };
    capexQ = quarterlyFlowSeries(sumRolesFromGaap(gaap), sumRolesFromGaap(prefixGaap));
  }
  if (issuerCik === 1327811) {
    const eqixPpe = quarterlyFlowSeries(gaap.PaymentsToAcquirePropertyPlantAndEquipment?.units?.USD ?? []).filter(q => q.start >= "2023-02-01");
    const byEnd = new Map(capexQ.map(q => [q.end, q]));
    for (const q of eqixPpe) byEnd.set(q.end, q);
    capexQ = [...byEnd.values()].sort((a, b) => a.end.localeCompare(b.end));
  }
  if (issuerCik === 936340) capexQ = capexQ.filter(q => q.start >= "2022-01-01");
  for (const q of quarterlyFlowSeries(statement.capex)) {
    const at = capexQ.findIndex(p => p.end === q.end);
    if (at < 0) capexQ.push(q); else capexQ[at] = q;
  }
  // 仅对未登记多角色且非 VLO 的公司，用原始 XBRL 现金流自定义 CapEx 补齐缺失季度（不覆盖已有标准值）
  if (rawSupplements.capex.length && (multiCapexRoles?.length ?? 0) <= 1 && issuerCik !== 1035002) {
    for (const q of quarterlyFlowSeries(rawSupplements.capex)) {
      if (q.val < 0) continue;
      if (!capexQ.some((p) => p.end === q.end)) capexQ.push(q);
    }
  }
  capexQ.sort((a, b) => a.end.localeCompare(b.end));
  if (issuerCik === 821189) {
    // EOG 现金流表把 Oil and gas 与 Other PPE additions 分列；两项都存在才求和。
    // 不包含 property acquisitions、未付资本开支或资产处置收入。
    const additions = sumFlowSeries(
      flowSeries(["PaymentsToAcquireOilAndGasPropertyAndEquipment"], ["USD"]),
      flowSeries(["PaymentsToAcquireOtherPropertyPlantAndEquipment"], ["USD"]),
    );
    const merged = new Map(capexQ.map(q => [q.end, q]));
    for (const q of additions) if (q.end >= "2015-01-01" && !merged.has(q.end)) merged.set(q.end, q);
    capexQ = [...merged.values()].sort((a, b) => a.end.localeCompare(b.end));
  }
  const divQ = flowSeries(FLOW_CONCEPTS.dividendsPaid, ["USD"]);
  const buybackQ = flowSeries(FLOW_CONCEPTS.buybackPaid, ["USD"]);

  const assetsAt = pickInstantSeries(gaap, INSTANT_CONCEPTS.totalAssets, ["USD"], equivalenceGaap);
  const liabAt = pickInstantSeries(gaap, INSTANT_CONCEPTS.totalLiabilities, ["USD"], equivalenceGaap);
  const equityAt = pickInstantSeries(gaap, ["StockholdersEquity", "PartnersCapital"], ["USD"], equivalenceGaap, {
    allowDisjointTagSwitch: true,
    preferDeeperFresh: true,
  });
  const liabAndEqAt = pickInstantSeries(gaap, STATEMENT_LINE_TAGS.liabilitiesAndEquity ?? [], ["USD"], equivalenceGaap);
  const totalEquityAt = pickInstantSeries(
    gaap,
    ["StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", "PartnersCapitalIncludingPortionAttributableToNoncontrollingInterest"],
    ["USD"],
    equivalenceGaap,
    { allowDisjointTagSwitch: true, preferDeeperFresh: true },
  );
  const nciAt = pickInstantSeries(
    gaap,
    [...(STATEMENT_LINE_TAGS.noncontrollingInterest ?? []), "PartnersCapitalAttributableToNoncontrollingInterest"],
    ["USD"],
    equivalenceGaap,
    { allowDisjointTagSwitch: true },
  );
  const tempEqAt = pickInstantSeries(gaap, STATEMENT_LINE_TAGS.temporaryEquity ?? [], ["USD"], equivalenceGaap);
  if (rawSupplements.temporaryEquity.length) {
    for (const [end, p] of instantSeries(rawSupplements.temporaryEquity)) {
      if (!tempEqAt.has(end)) tempEqAt.set(end, p);
    }
  }
  const ltDebtTags: string[] = [
    ...INSTANT_CONCEPTS.longTermDebt,
    ...(!(equivalenceGaap ?? gaap).SecuredDebt ? ["UnsecuredDebt"] : []),
    "DebtInstrumentCarryingAmount",
  ];
  const ltDebtAt = pickInstantSeries(gaap, ltDebtTags, ["USD"], equivalenceGaap, {
    allowDisjointTagSwitch: true,
    preferDeeperFresh: true,
  });
  // 非分期/REIT 资产负债表兜底（仅当主长期债务标签缺失时生效，严防重复计数）：
  // 覆盖 SeniorNotes 单工具发行人（EA/VRSN）与分列有担保/无担保/票据/信贷额度的 REIT（O/DLR/BXP/FRT/KIM/EQR/EXR/MAA/ESS）。
  const debtInst = (tag: string) => instantSeries(pickUnitPoints(gaap[tag], ["USD"]));
  const seniorNotesAt = debtInst("SeniorNotes");
  const notesPayableAt = debtInst("NotesPayable");
  const loansPayableAt = debtInst("LoansPayable");
  const securedDebtAt = debtInst("SecuredDebt");
  const unsecuredDebtAt = debtInst("UnsecuredDebt");
  const lineOfCreditAt = debtInst("LineOfCredit");
  const otherBorrowingsAt = debtInst("OtherBorrowings");
  const otherNotesPayableAt = debtInst("OtherNotesPayable");
  const convertibleDebtAt = debtInst("ConvertibleDebt");
  const eqLtDebtForCheck = equivalenceGaap
    ? pickInstantSeries(equivalenceGaap, ltDebtTags, ["USD"], undefined, { allowDisjointTagSwitch: true })
    : ltDebtAt;
  const eqNotesPayableForCheck = equivalenceGaap
    ? instantSeries(pickUnitPoints(equivalenceGaap.NotesPayable, ["USD"]))
    : notesPayableAt;
  const notesPayableMatchesLtDebt = (() => {
    for (const [end, np] of eqNotesPayableForCheck) {
      const lt = eqLtDebtForCheck.get(end);
      if (lt && lt.val > 0 && np.val > 0 && Math.abs(np.val - lt.val) <= Math.max(1, lt.val) * 0.03) {
        return true;
      }
    }
    return false;
  })();
  const resolveFallbackLongTermDebt = (end: string): InstantPoint | null => {
    const pos = (m: Map<string, InstantPoint>): InstantPoint | null => {
      const p = m.get(end);
      return p && Number.isFinite(p.val) && p.val >= 0 ? p : null;
    };
    const sn = pos(seniorNotesAt);
    const np = pos(notesPayableAt);
    const lp = pos(loansPayableAt);
    const sec = pos(securedDebtAt);
    const unsec = pos(unsecuredDebtAt);
    const loc = pos(lineOfCreditAt);
    const ob = pos(otherBorrowingsAt);
    const onp = pos(otherNotesPayableAt);
    const conv = pos(convertibleDebtAt);
    const sumPts = (parts: (InstantPoint | null)[]): InstantPoint | null => {
      const valid = parts.filter((p): p is InstantPoint => p != null);
      if (!valid.length) return null;
      return {
        val: valid.reduce((s, p) => s + p.val, 0),
        firstFiled: maxFiled(...valid.map((p) => p.firstFiled)),
        filed: maxFiled(...valid.map((p) => p.filed ?? "")),
      };
    };
    // Case A: NotesPayable === SecuredDebt + UnsecuredDebt（如 MAA），NotesPayable 即完整总额
    if (np && sec && unsec && Math.abs(np.val - (sec.val + unsec.val)) <= Math.max(1, np.val) * 0.03) {
      return np;
    }
    // Case B: 仅分列 UnsecuredDebt + SecuredDebt（如 ESS）
    if (unsec && sec && !sn && !np) {
      return sumPts([unsec, sec, loc, lp, ob, onp, conv]);
    }
    // Case C: SeniorNotes 存在（如 EA/VRSN/DLR/BXP/EXR/FRT）；若 UnsecuredDebt 或 NotesPayable 与 SeniorNotes 等值则去重
    if (sn) {
      const dedupUnsec = unsec && Math.abs(unsec.val - sn.val) <= Math.max(1, sn.val) * 0.03 ? null : unsec;
      const dedupNp = np && Math.abs(np.val - sn.val) <= Math.max(1, sn.val) * 0.03 ? null : np;
      return sumPts([sn, dedupUnsec, sec, loc, ob, onp, conv, dedupNp, lp]);
    }
    // Case D: NotesPayable 存在（如 KIM/EQR/O）；若 NotesPayable 在年报中已印证等于 LongTermDebt（KIM）则不叠加 SecuredDebt
    if (np) {
      if (notesPayableMatchesLtDebt) return np;
      const dedupUnsec = unsec && Math.abs(unsec.val - np.val) <= Math.max(1, np.val) * 0.03 ? null : unsec;
      return sumPts([np, dedupUnsec, sec, lp, loc, ob, onp, conv]);
    }
    // Case E: 仅披露单一非流动/有担保/借款/信贷额度工具（如中小盘仅报 LineOfCredit / LoansPayable / SecuredDebt）
    if (sec || lp || loc || ob || onp || conv) {
      return sumPts([sec, unsec, lp, loc, ob, onp, conv]);
    }
    return null;
  };
  const rawLtDebtAt = rawSupplements.longTermDebt.length ? instantSeries(rawSupplements.longTermDebt) : new Map<string, InstantPoint>();
  const rawSharesSumAt = rawSupplements.sharesOutstandingSum.length
    ? instantSeries(rawSupplements.sharesOutstandingSum)
    : new Map<string, InstantPoint>();
  const rawSharesClassAt = rawSupplements.sharesOutstandingClass.length
    ? instantSeries(rawSupplements.sharesOutstandingClass)
    : new Map<string, InstantPoint>();
  const cashAt = pickInstantSeries(gaap, INSTANT_CONCEPTS.cash, ["USD"], equivalenceGaap, {
    allowDisjointTagSwitch: true,
    preferDeeperFresh: true,
    allowFallbackOnMismatch: true,
  });
  const sharesAt = pickInstantSeries(gaap, INSTANT_CONCEPTS.sharesOutstanding, ["shares"], equivalenceGaap);
  const sharesIssuedAt = pickInstantSeries(gaap, SHARES_ISSUED_CONCEPTS, ["shares"], equivalenceGaap);
  const treasurySharesAt = pickInstantSeries(gaap, TREASURY_SHARES_CONCEPTS, ["shares"], equivalenceGaap);
  // Q4(10-K) 通常不单独报 90 天加权股数，只报全年加权股数；提取年报加权股数用于 Q4 入库交叉校验
  const pickAnnualSharesByEnd = (tags: readonly string[]): Map<string, number> => {
    const map = new Map<string, { val: number; filed: string }>();
    for (const tag of tags) {
      for (const p of dedupeDurationPoints(pickUnitPoints(gaap[tag], ["shares"]))) {
        if (p.days < 330 || p.days > 385 || !Number.isFinite(p.val) || p.val <= 0) continue;
        const prev = map.get(p.end);
        if (!prev || p.filed >= prev.filed) map.set(p.end, { val: p.val, filed: p.filed });
      }
      if (map.size) break;
    }
    return new Map([...map].map(([k, v]) => [k, v.val]));
  };
  const annualDilutedAt = pickAnnualSharesByEnd(STATEMENT_LINE_TAGS.sharesDiluted ?? []);
  const annualBasicAt = pickAnnualSharesByEnd(STATEMENT_LINE_TAGS.sharesBasic ?? []);
  // 若公司多类股仅按股类维度披露年报加权股数，补充进 Q4 入库交叉校验参考
  for (const [pts, target] of [
    [rawSupplements.sharesDiluted, annualDilutedAt],
    [rawSupplements.sharesBasic, annualBasicAt],
  ] as const) {
    if (!pts.length) continue;
    for (const p of dedupeDurationPoints(pts)) {
      if (p.days < 330 || p.days > 385 || !Number.isFinite(p.val) || p.val <= 0) continue;
      if (!target.has(p.end)) target.set(p.end, p.val);
    }
  }

  const flowAt = (series: FlowQuarter[], end: string): FlowQuarter | null =>
    series.find((q) => q.end === end) ?? null;

  // 财年期末集合（10-K 年度 duration 点的 end），用于财季位置锚定
  const fiscalYearEnds = new Set<string>();
  for (const name of [...FLOW_CONCEPTS.revenue, ...FLOW_CONCEPTS.netIncome, ...FLOW_CONCEPTS.ocf]) {
    for (const p of dedupeDurationPoints(pickUnitPoints(gaap[name], ["USD"]))) {
      if (p.days >= 330) fiscalYearEnds.add(p.end);
    }
  }

  // 营收标签断档不能吞掉同季已披露的净利润/现金流。
  // 同一自然季保持营收骨架的实际截止日优先，不拼接日期不同的两组事实。
  const quarterAnchors = new Map<string, FlowQuarter>();
  for (const series of [revenueQ, niQ, ocfQ, capexQ]) for (const point of [...series].sort((a, b) => b.end.localeCompare(a.end))) {
    const period = calendarQuarterLabel(point.end);
    if (!quarterAnchors.has(period)) quarterAnchors.set(period, point);
  }
  // 多取4季缓冲：拆股归一后重算epsYoY需要上年同季在窗口内。
  const tail = [...quarterAnchors.values()].sort((a, b) => a.end.localeCompare(b.end)).slice(-(maxQuarters + 4));
  const out: SecQuarterlyFundamentals[] = [];
  const epsDerived: boolean[] = [];
  const sharesSources: (SharesSource | null)[] = [];
  const rawSharesByRow: (number | null)[] = [];
  const shareCandidatesByRow: { pt: InstantPoint; source: SharesSource }[][] = [];
  const shareRefInputsByRow: {
    sharesDiluted?: number;
    sharesBasic?: number;
    netIncome: number | null;
    eps: number | null;
    epsDerived: boolean;
  }[] = [];
  const lineSeries = statementLineSeries(gaap, equivalenceGaap, prefixGaap, rawSupplements);
  const lineSeriesByCode = new Map(lineSeries.map((s) => [s.code, s]));
  // Up-C / 单经济股类公司判定（如 CVNA/BKR/ARES）：若各季报中单交易股类 rawSharesClassAt 与加权股数吻合，
  // 而多类合计 rawSharesSumAt 持续高出 >1.35x（因含无经济权益的投票权 Class B），则全周期（含缺季加权股数的 Q4）
  // 统一把 rawSharesClassAt 排在 rawSharesSumAt 之前，避免 Q4 误切到 ClassA+B 破坏拆股游走。
  const preferRawClassOverSum = (() => {
    if (!rawSupplements.sharesOutstandingClass.length || !rawSupplements.sharesOutstandingSum.length) return false;
    const dilLine = lineSeriesByCode.get("sharesDiluted")?.at;
    const basLine = lineSeriesByCode.get("sharesBasic")?.at;
    let classMatches = 0;
    let sumMatches = 0;
    for (const q of tail) {
      const end = q.end;
      const clsPt =
        rawSharesClassAt.get(end) ??
        sharesNearFromPoints(rawSupplements.sharesOutstandingClass, end, sources.get(end));
      const sumPt =
        rawSharesSumAt.get(end) ??
        sharesNearFromPoints(rawSupplements.sharesOutstandingSum, end, sources.get(end));
      if (!clsPt || !sumPt || clsPt.val <= 0 || sumPt.val <= 0 || Math.abs(sumPt.val - clsPt.val) <= 1) continue;
      const ref =
        dilLine?.get(end) ??
        basLine?.get(end) ??
        flowAt(rawSharesDilQ, end)?.val ??
        flowAt(rawSharesBasicQ, end)?.val ??
        annualDilutedAt.get(end) ??
        annualBasicAt.get(end);
      if (ref == null || ref <= 0) continue;
      const clsRatio = clsPt.val / ref;
      const sumRatio = sumPt.val / ref;
      if (clsRatio >= 0.65 && clsRatio <= 1.35 && sumRatio > 1.35) classMatches += 1;
      else if (sumRatio >= 0.65 && sumRatio <= 1.35 && clsRatio < 0.65) sumMatches += 1;
    }
    return classMatches >= 2 && classMatches > sumMatches;
  })();
  for (const q of tail) {
    const idx = revenueQ.findIndex((r) => r.end === q.end);
    const revHit = idx >= 0 ? revenueQ[idx]! : null;
    const revenue = revHit ? revHit.val : null;
    let grossHit = flowAt(grossQ, q.end);
    let opHit = flowAt(opQ, q.end);
    const niHit = flowAt(niQ, q.end);
    const ocfHit = flowAt(ocfQ, q.end);
    const capexHit = flowAt(capexQ, q.end);
    const divHit = flowAt(divQ, q.end);
    const buybackHit = flowAt(buybackQ, q.end);
    const epsIdx = epsQ.findIndex((r) => r.end === q.end);
    let epsHit = epsIdx >= 0 ? epsQ[epsIdx]! : null;
    const assetsPt = assetsAt.get(q.end) ?? null;
    const totalEqPtForFallback = totalEquityAt.get(q.end) ?? null;
    const nciPtForFallback = nciAt.get(q.end) ?? null;
    let equityPt = equityAt.get(q.end) ?? null;
    if (!equityPt && totalEqPtForFallback) {
      // 缺归母 StockholdersEquity（如 SO/EIX/IP/EOG/PPL 季报仅报总权益）时：
      // 若同期披露 MinorityInterest 则精确相减得到归母权益，否则退化为总权益。
      equityPt = nciPtForFallback
        ? {
            val: totalEqPtForFallback.val - nciPtForFallback.val,
            firstFiled: maxFiled(totalEqPtForFallback.firstFiled, nciPtForFallback.firstFiled),
            filed: maxFiled(totalEqPtForFallback.filed ?? "", nciPtForFallback.filed ?? ""),
          }
        : totalEqPtForFallback;
    }
    const liabPt = liabAt.get(q.end) ?? null;
    const primaryLtDebtPt = ltDebtAt.get(q.end) ?? null;
    const ltDebtPt = primaryLtDebtPt ?? resolveFallbackLongTermDebt(q.end) ?? rawLtDebtAt.get(q.end) ?? null;
    const cashPt = cashAt.get(q.end) ?? null;
    // 期末流通股优先级：① GAAP 流通股 → ② 封面 DEI 流通股 → ③ Issued − Treasury（禁止裸用 Issued）
    // 收集全部可用候选；若靠前候选未通过交叉校验（如 10-K 误把 Issued 标成 Outstanding、或季后 M&A 致封面股数偏移），
    // 继续尝试下一个有效候选，仅全部候选均失败时才置空并落 sharesAnomaly。
    const shareCandidates: { pt: InstantPoint; source: SharesSource }[] = [];
    const gaapShares = sharesAt.get(q.end) ?? null;
    if (gaapShares && Number.isFinite(gaapShares.val) && gaapShares.val > 0) {
      shareCandidates.push({ pt: gaapShares, source: "gaap_outstanding" });
    }
    const deiShares = deiSharesNear(facts, q.end, sources.get(q.end));
    if (deiShares && Number.isFinite(deiShares.val) && deiShares.val > 0) {
      shareCandidates.push({ pt: deiShares, source: "dei_outstanding" });
    }
    const issued = sharesIssuedAt.get(q.end) ?? null;
    const treasury = treasurySharesAt.get(q.end) ?? null;
    if (issued && treasury && issued.val > 0 && treasury.val >= 0 && issued.val - treasury.val > 0) {
      shareCandidates.push({
        pt: {
          val: issued.val - treasury.val,
          firstFiled: maxFiled(issued.firstFiled, treasury.firstFiled),
        },
        source: "issued_minus_treasury",
      });
    }
    const rawSumSh =
      rawSharesSumAt.get(q.end) ??
      sharesNearFromPoints(rawSupplements.sharesOutstandingSum, q.end, sources.get(q.end));
    const rawClassSh =
      rawSharesClassAt.get(q.end) ??
      sharesNearFromPoints(rawSupplements.sharesOutstandingClass, q.end, sources.get(q.end));
    const rawSharePair = preferRawClassOverSum ? [rawClassSh, rawSumSh] : [rawSumSh, rawClassSh];
    const pushedRawVals: number[] = [];
    for (const pt of rawSharePair) {
      if (!pt || !Number.isFinite(pt.val) || pt.val <= 0) continue;
      if (pushedRawVals.some((v) => Math.abs(v - pt.val) <= 1)) continue;
      shareCandidates.push({ pt, source: "gaap_outstanding" });
      pushedRawVals.push(pt.val);
    }
    let sharesPt: InstantPoint | null = shareCandidates[0]?.pt ?? null;
    let sharesSource: SharesSource | null = shareCandidates[0]?.source ?? null;
    const lines = quarterLines(lineSeries, q.end, revenue);
    // 多类股原始 XBRL 加权股数兜底（仅直接季度，不覆盖已有无维度标准值）
    if (lines.sharesDiluted == null) {
      const sd = flowAt(rawSharesDilQ, q.end);
      if (sd && sd.val > 0) lines.sharesDiluted = Math.round(sd.val);
    }
    if (lines.sharesBasic == null) {
      const sb = flowAt(rawSharesBasicQ, q.end);
      if (sb && sb.val > 0) lines.sharesBasic = Math.round(sb.val);
    }
    const noDiscOps = lines.discontinuedOperations == null || Math.abs(lines.discontinuedOperations) < 1;
    if (!epsHit) {
      epsHit = flowAt(contPlusDiscDilEpsQ, q.end)
        ?? (noDiscOps ? flowAt(contDilEpsQ, q.end) : null)
        ?? flowAt(rawEpsDilQ, q.end)
        ?? flowAt(epsBasicFallbackQ, q.end)
        ?? flowAt(contPlusDiscBasicEpsQ, q.end)
        ?? (noDiscOps ? flowAt(contBasicEpsQ, q.end) : null)
        ?? flowAt(rawEpsBasicQ, q.end);
    }
    if (lines.epsBasic == null) {
      const basicFallback = flowAt(contPlusDiscBasicEpsQ, q.end)
        ?? (noDiscOps ? flowAt(contBasicEpsQ, q.end) : null)
        ?? flowAt(rawEpsBasicQ, q.end);
      if (basicFallback != null) {
        lines.epsBasic = Math.round(basicFallback.val * 1e6) / 1e6;
      }
    }
    const isDerivedEps = epsHit?.derived ?? false;
    epsDerived.push(isDerivedEps);
    // 利润表跨期重述对齐：营收在后续年报（>90天）被大幅重述（>10%，如终止经营剥离 DLTR/HON），
    // 而营业成本/毛利/营业利润停留在重述前旧申报版本时，丢弃过时子项，防止算出错误毛利率或 Rev−COGS≠GP。
    if (revHit) {
      const cogsLatestFiled = lineSeriesByCode.get("costOfRevenue")?.latestFiledAt?.get(q.end);
      const gpLatestFiled =
        grossHit?.latestFiled ?? grossHit?.filed ?? lineSeriesByCode.get("grossProfit")?.latestFiledAt?.get(q.end);
      const opLatestFiled =
        opHit?.latestFiled ?? opHit?.filed ?? lineSeriesByCode.get("operatingIncome")?.latestFiledAt?.get(q.end);
      if (grossHit && wasMateriallyRestatedAfter(revHit, gpLatestFiled)) {
        grossHit = null;
        delete lines.grossProfit;
      }
      if (opHit && wasMateriallyRestatedAfter(revHit, opLatestFiled)) {
        opHit = null;
        delete lines.operatingIncome;
      }
      if (lines.costOfRevenue != null && wasMateriallyRestatedAfter(revHit, cogsLatestFiled)) {
        delete lines.costOfRevenue;
      }
      // 换标签重述兜底：当 Rev−COGS 与 GrossProfit 严重不平（>25%）且三者申报日期明显错代（>90天）时，
      // 剔除与营收不同代的那个过时科目（如 HON 2025Q3 毛利停在旧报、DLTR 2023Q1 成本停在旧报）。
      if (Math.abs(revHit.val) > 1e6 && lines.costOfRevenue != null && grossHit != null) {
        const gpVal = lines.grossProfit ?? grossHit.val;
        const relGp = Math.abs(revHit.val - lines.costOfRevenue - gpVal) / Math.max(Math.abs(revHit.val), Math.abs(gpVal));
        const revF = revHit.latestFiled ?? revHit.filed;
        const gpF = grossHit.latestFiled ?? grossHit.filed;
        if (relGp > 0.25 && revF && cogsLatestFiled && gpF) {
          if (
            Math.abs(dateMs(revF) - dateMs(cogsLatestFiled)) <= 90 * DAY_MS &&
            dateMs(revF) - dateMs(gpF) > 90 * DAY_MS
          ) {
            grossHit = null;
            delete lines.grossProfit;
          } else if (
            Math.abs(dateMs(revF) - dateMs(gpF)) <= 90 * DAY_MS &&
            dateMs(revF) - dateMs(cogsLatestFiled) > 90 * DAY_MS
          ) {
            delete lines.costOfRevenue;
          }
        }
      }
      // 跨期错位导致毛利 > 105% 营收（如 ALCO）时丢弃过时毛利与毛利率
      if (revHit.val > 1e6 && grossHit != null && grossHit.val > revHit.val * 1.05) {
        const revF = revHit.latestFiled ?? revHit.filed;
        const gpF = grossHit.latestFiled ?? grossHit.filed;
        if (revF && gpF && Math.abs(dateMs(revF) - dateMs(gpF)) > 90 * DAY_MS) {
          grossHit = null;
          delete lines.grossProfit;
        }
      }
    }
    // 剔除发行人 XBRL 量级笔误的加权平均股数（如 MCD 以百万股申报为 713.5、DLR/HSY/ARAY 以千股申报），
    // 避免既把差 1000x/1e6x 的脏股数落入 lines，又反过来污染下方 checkSharesAgainstReferences。
    let maxSplitAfterQ = 1;
    if (splits) {
      for (const s of splits) {
        if (s.exDate > q.end && Number.isFinite(s.ratio) && s.ratio > 0) {
          maxSplitAfterQ *= Math.max(s.ratio, 1 / s.ratio);
        }
      }
    }
    const shareScaleBound = Math.max(200, maxSplitAfterQ * 2);
    const incomeForShares = lines.netIncomeCommon ?? niHit?.val ?? null;
    const rawImpliedShares =
      incomeForShares != null &&
      Math.abs(incomeForShares) >= 1e6 &&
      epsHit?.val != null &&
      Math.abs(epsHit.val) >= 0.05
        ? Math.abs(incomeForShares / epsHit.val)
        : null;
    const epsImpliedShares = !isDerivedEps ? rawImpliedShares : null;
    const sanitizeWeightedShare = (val: number | undefined): boolean => {
      if (val == null || val <= 0) return false;
      // 极端量级笔误（百万股或千股申报，如 MCD 713.5、HSY 227,966、ARAY 100,225），
      // 只要超出已知拆股链允许的最大倍数（至少 200x）即可确认量级错误，无需依赖 |EPS| >= 0.05。
      if (sharesPt?.val && sharesPt.val >= 1e6) {
        const r = val / sharesPt.val;
        if (r < 1 / shareScaleBound || r > shareScaleBound) return false;
      }
      if (rawImpliedShares != null && rawImpliedShares >= 1e6 && val / rawImpliedShares < 0.005) {
        if (!sharesPt?.val || val / sharesPt.val < 0.005) return false;
      }
      if (epsImpliedShares != null && epsImpliedShares > 0) {
        const rEps = val / epsImpliedShares;
        if (rEps > 10 || rEps < 0.1) {
          // 若 sharesPt 与 epsImpliedShares 互相印证，或 sharesPt 缺失，则可确定该加权股数量级出错
          if (!sharesPt?.val || sharesPt.val <= 0) return false;
          const rOut = val / sharesPt.val;
          if (rOut > 10 || rOut < 0.1) return false;
        }
      }
      return true;
    };
    if (!sanitizeWeightedShare(lines.sharesDiluted)) delete lines.sharesDiluted;
    if (!sanitizeWeightedShare(lines.sharesBasic)) delete lines.sharesBasic;

    let sharesOutstanding: number | null = null;
    let sharesAnomaly: SharesAnomaly | null = null;
    const annDil = annualDilutedAt.get(q.end);
    const annBas = annualBasicAt.get(q.end);
    const refInput = {
      sharesDiluted: lines.sharesDiluted ?? (sanitizeWeightedShare(annDil) ? annDil : undefined),
      sharesBasic: lines.sharesBasic ?? (sanitizeWeightedShare(annBas) ? annBas : undefined),
      netIncome: niHit?.val ?? null,
      eps: epsHit?.val ?? null,
      epsDerived: isDerivedEps,
    };
    if (shareCandidates.length) {
      let firstAnomaly: SharesAnomaly | null = null;
      for (const cand of shareCandidates) {
        const anomaly = checkSharesAgainstReferences(cand.pt.val, cand.source, refInput);
        if (!anomaly) {
          sharesPt = cand.pt;
          sharesSource = cand.source;
          sharesOutstanding = cand.pt.val;
          firstAnomaly = null;
          break;
        }
        if (!firstAnomaly) firstAnomaly = anomaly;
      }
      if (firstAnomaly) {
        sharesOutstanding = null;
        sharesAnomaly = firstAnomaly;
      }
    }
    sharesSources.push(sharesSource);
    rawSharesByRow.push(sharesOutstanding);
    shareCandidatesByRow.push(shareCandidates);
    shareRefInputsByRow.push(refInput);

    const alignedBs = alignBalanceSheetVintage({
      assetsPt,
      liabPt,
      equityPt,
      liabAndEqPt: liabAndEqAt.get(q.end) ?? null,
      totalEquityPt: totalEquityAt.get(q.end) ?? null,
      nciPt: nciAt.get(q.end) ?? null,
      tempEqPt: tempEqAt.get(q.end) ?? null,
    });
    if (alignedBs) {
      if (alignedBs.liabilitiesAndEquity != null && lines.liabilitiesAndEquity != null) {
        lines.liabilitiesAndEquity = Math.round(alignedBs.liabilitiesAndEquity);
      }
      if (alignedBs.totalEquity != null && lines.totalEquity != null) {
        lines.totalEquity = Math.round(alignedBs.totalEquity);
      }
      if (alignedBs.noncontrollingInterest != null && lines.noncontrollingInterest != null) {
        lines.noncontrollingInterest = Math.round(alignedBs.noncontrollingInterest);
      }
      if (alignedBs.temporaryEquity != null && lines.temporaryEquity != null) {
        lines.temporaryEquity = Math.round(alignedBs.temporaryEquity);
      }
    }

    const rawTotalAssets = alignedBs ? alignedBs.totalAssets : (assetsPt?.val ?? null);
    // 合并前空壳公司申报 $0 资产（如 MLCI/PRMB/PSKY）无经济意义，记空不入库
    const totalAssets = rawTotalAssets != null && rawTotalAssets > 0 ? rawTotalAssets : null;
    const equity = alignedBs ? alignedBs.equity : (equityPt?.val ?? null);
    let totalLiabilities = alignedBs ? alignedBs.totalLiabilities : (liabPt?.val ?? null);
    // 剔除明显属于分部/终止经营附注的局部 Liabilities（小于流动负债或长期债务，如 AIR 2023Q1、ACDC 2022Q4）
    let liabWasCorrupted = false;
    if (
      totalLiabilities != null &&
      ((lines.currentLiabilities != null &&
        lines.currentLiabilities > totalLiabilities * 1.05 &&
        lines.currentLiabilities - totalLiabilities > 1e6) ||
        (primaryLtDebtPt != null &&
          primaryLtDebtPt.val > totalLiabilities * 1.25 &&
          primaryLtDebtPt.val - totalLiabilities > 1e6))
    ) {
      totalLiabilities = null;
      liabWasCorrupted = true;
    }
    // 剔除权益变动表分项串维污染的异常 totalEquity（如 A 2026Q2-Q4 中 StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest
    // 报出 -176M，而 Assets = Liabilities + StockholdersEquity 精确配平）
    if (
      totalAssets != null &&
      totalLiabilities != null &&
      equity != null &&
      lines.totalEquity != null
    ) {
      const tempEq = lines.temporaryEquity ?? 0;
      const errTotalEq = Math.abs(totalAssets - totalLiabilities - lines.totalEquity - tempEq);
      const errParentEq = Math.abs(
        totalAssets - totalLiabilities - (equity + (lines.noncontrollingInterest ?? 0)) - tempEq,
      );
      if (errTotalEq > totalAssets * 0.05 && errParentEq <= totalAssets * 0.01) {
        delete lines.totalEquity;
      }
    }
    const equityBasis = lines.totalEquity ?? equity;
    if (totalLiabilities == null && totalAssets != null && equityBasis != null) {
      const derivedLiab = totalAssets - equityBasis - (lines.temporaryEquity ?? 0);
      const meetsCurrent =
        lines.currentLiabilities == null || derivedLiab >= lines.currentLiabilities * 0.99;
      const meetsLtDebt =
        ltDebtPt == null || ltDebtPt.val <= 0 || derivedLiab >= ltDebtPt.val * 0.95;
      const withinAssets = !liabWasCorrupted || derivedLiab <= totalAssets * 1.01;
      if (derivedLiab >= 0 && meetsCurrent && meetsLtDebt && withinAssets) {
        totalLiabilities = derivedLiab;
      }
    }
    // 现金超过总资产（常见于合并后附注/千倍量级笔误，如 ABTC/AEVA）：先尝试同申报日版本，否则置空
    let cash: number | null = cashPt?.val ?? null;
    if (totalAssets != null && cash != null && cash > totalAssets * 1.05 && cash - totalAssets > 1e6) {
      const assetFiledMs = assetsPt?.filed ? dateMs(assetsPt.filed) : null;
      let alignedCash: number | null = null;
      if (assetFiledMs != null && cashPt?.vintages?.length) {
        let bestV: DurVintage | null = null;
        for (const v of cashPt.vintages) {
          if (!v.filed || v.val < 0 || v.val > totalAssets * 1.05) continue;
          if (Math.abs(dateMs(v.filed) - assetFiledMs) <= 35 * DAY_MS && (!bestV || v.filed > bestV.filed)) {
            bestV = v;
          }
        }
        if (bestV) alignedCash = bestV.val;
      }
      cash = alignedCash;
    }

    const quarterSource = sources.get(q.end);
    let firstReportedAt = q.filed && q.filed >= q.end ? q.filed : "";
    for (const c of [
      quarterSource?.filed,
      ...lineSeries.map(s => s.firstFiledAt?.get(q.end)),
      grossHit?.filed,
      opHit?.filed,
      niHit?.filed,
      epsHit?.filed,
      ocfHit?.filed,
      capexHit?.filed,
      divHit?.filed,
      buybackHit?.filed,
      assetsPt?.firstFiled,
      liabPt?.firstFiled,
      equityPt?.firstFiled,
      ltDebtPt?.firstFiled,
      cashPt?.firstFiled,
      sharesOutstanding != null ? sharesPt?.firstFiled : undefined,
    ]) {
      if (c && c >= q.end) firstReportedAt = maxFiled(firstReportedAt, c);
    }

    out.push({
      period: calendarQuarterLabel(q.end),
      fiscalDate: q.end,
      fiscalQuarter: null,
      revenue,
      revenueYoY: idx >= 0 ? yoyQuarter(revenueQ, idx) : null,
      grossMargin: revenue != null && revenue > 0 && grossHit != null ? grossHit.val / revenue : null,
      opMargin: revenue != null && revenue > 0 && opHit != null ? opHit.val / revenue : null,
      netIncome: niHit?.val ?? null,
      eps: epsHit?.val ?? null,
      epsYoY: epsIdx >= 0 ? yoyQuarter(epsQ, epsIdx) : null,
      ocf: ocfHit?.val ?? null,
      capex: capexHit?.val ?? null,
      dividendsPaid: divHit?.val ?? null,
      buybackPaid: buybackHit?.val ?? null,
      totalAssets,
      totalLiabilities,
      equity,
      longTermDebt:
        ltDebtPt != null &&
        (totalLiabilities == null || totalLiabilities <= 0 || ltDebtPt.val <= totalLiabilities * 1.15 || ltDebtPt.val - totalLiabilities <= 1e6)
          ? ltDebtPt.val
          : null,
      cash,
      sharesOutstanding,
      firstReportedAt: firstReportedAt || null,
      ...(quarterSource ? { quarterSource } : {}),
      lines,
      sharesAnomaly,
    });
  }

  // 财季位置：命中财年期末 → FQ4，其余从最近的已知 FQ4 按索引距离推（假定季度连续）
  const q4Indices = out
    .map((r, i) => (fiscalYearEnds.has(r.fiscalDate) ? i : -1))
    .filter((i) => i >= 0);
  out.forEach((r, i) => {
    let nearest: number | null = null;
    for (const k of q4Indices) {
      if (nearest == null || Math.abs(i - k) < Math.abs(i - nearest)) nearest = k;
    }
    if (nearest == null) return;
    r.fiscalQuarter = ((((3 + (i - nearest)) % 4) + 4) % 4) + 1;
  });

  // ① 流通股本拆股归一（若传入 mds.equity_split 则仅允许真实拆股倍数，避免误造拆股）；
  // factor=null 是脏点，置空并记录 sharesAnomaly 而非静默丢弃。
  const splitCandidates = splits
    ? buildSplitCandidatesByQuarter(
        out.map((r) => r.fiscalDate),
        splits,
      )
    : undefined;
  const { factors: shareFactors, refs: shareRefs } = scaleFactorsBackwardDetailed(
    out.map((r) => r.sharesOutstanding),
    splitCandidates,
  );
  out.forEach((r, i) => {
    if (r.sharesOutstanding == null) return;
    const f = shareFactors[i];
    if (f == null) {
      const refVal = shareRefs[i];
      // 若首选候选（如 GRMN 2018Q4/2019Q1 的 gaap_outstanding 189,461 千股笔误）因无当季加权股数参考而通过初检、
      // 在拆股游走中被判脏点，先尝试备选候选（如封面 DEI 198,077,418）是否与邻居及参考一致。
      if (refVal != null && refVal > 0) {
        const alts = shareCandidatesByRow[i] ?? [];
        const cands = splitCandidates?.[i] ?? SPLIT_CANDIDATES;
        let rescued = false;
        for (const alt of alts) {
          if (alt.source === sharesSources[i]) continue;
          let bestM = 1;
          let bestDev = Infinity;
          for (const m of cands) {
            const dev = Math.abs(Math.log((alt.pt.val * m) / refVal));
            if (dev < bestDev) {
              bestDev = dev;
              bestM = m;
            }
          }
          if (bestDev <= DRIFT_BAND_LOG && !checkSharesAgainstReferences(alt.pt.val, alt.source, shareRefInputsByRow[i]!)) {
            r.sharesOutstanding = alt.pt.val * bestM;
            rawSharesByRow[i] = alt.pt.val;
            sharesSources[i] = alt.source;
            shareFactors[i] = bestM;
            rescued = true;
            break;
          }
        }
        if (rescued) return;
        r.sharesAnomaly = {
          code: "shares_scale_jump_without_split",
          candidate: r.sharesOutstanding,
          source: sharesSources[i] ?? "gaap_outstanding",
          reference: refVal,
          referenceSource: "neighborQuarter",
          ratio: Number((r.sharesOutstanding / refVal).toFixed(4)),
        };
      }
      r.sharesOutstanding = null;
    } else if (f !== 1) {
      r.sharesOutstanding = r.sharesOutstanding * f;
    }
  });

  // ② 差分推导的 EPS 可能被「FY 与 YTD9 相对拆股的重述进度不同」污染（如 NVDA FY2023 Q4，
  // 相减产生任意垃圾值，且会毒化 ③ 的归一链）。仅在 sharesOutstanding 已通过入库校验、
  // 无异常标记时才允许用 净利/归一后股本 交叉校验替换。
  out.forEach((r, i) => {
    if (!epsDerived[i] || r.eps == null) return;
    if (r.sharesAnomaly || r.sharesOutstanding == null || r.sharesOutstanding <= 0) return;
    if (r.netIncome == null) return;
    const expected = r.netIncome / r.sharesOutstanding;
    if (Math.abs(expected) < 1e-4) return;
    if (Math.abs(r.eps - expected) / Math.abs(expected) > 0.4) {
      r.eps = expected;
    }
  });

  // ③ 直取 EPS 的拆股归一：用隐含股本（优先归属普通股净利润 |netIncomeCommon / EPS|，避免优先股股息造成假跳变）
  const impliedShares = out.map((r) => {
    const ni = r.lines?.netIncomeCommon ?? r.netIncome;
    return ni != null && r.eps != null && Math.abs(r.eps) > 1e-6 ? Math.abs(ni / r.eps) : null;
  });
  const epsFactors = scaleFactorsBackward(impliedShares, splitCandidates);
  const perShareCodes = new Set(lineSeries.filter((s) => s.kind === "perShare").map((s) => s.code));
  perShareCodes.add("epsBasic");
  out.forEach((r, i) => {
    if (!r.lines) return;
    const f = epsFactors[i];
    for (const code of perShareCodes) {
      const v = r.lines[code];
      if (v == null || f === 1 || f === undefined) continue;
      if (f == null) delete r.lines[code];
      else r.lines[code] = Math.round((v / f) * 1e6) / 1e6;
    }
  });
  // 加权平均股数（sharesBasic / sharesDiluted）独立做后向拆股归一：
  // 其重述节奏可能与 EPS 不同步（如 AAPL 2012Q4 的 EPS 已按 7:1 重述而加权股数停在原报拆前口径，
  // TSLA 2013–2015 的 epsFactors=1 但加权股数停在 15:1 拆前刻度）。
  const normalizeShareSeries = (rawVals: (number | null)[]): (number | null)[] => {
    const factors = scaleFactorsBackward(rawVals, splitCandidates);
    let anchorMult = 1;
    let lastIdx = -1;
    for (let k = out.length - 1; k >= 0; k--) {
      if (rawVals[k] != null && factors[k] != null) {
        lastIdx = k;
        break;
      }
    }
    if (lastIdx >= 0) {
      const row = out[lastIdx]!;
      const sh = row.sharesOutstanding;
      const v = rawVals[lastIdx]! * factors[lastIdx]!;
      const sf = shareFactors[lastIdx];
      if (sh != null && sh > 0 && !row.sharesAnomaly && v > 0) {
        const candSet = new Set<number>([1]);
        if (splitCandidates) {
          for (const c of splitCandidates[lastIdx]!) candSet.add(c);
        }
        // 最新 10-K 之后发生拆股（如 BKNG 2026 25:1）时，annualDilutedAt 末季停在拆前刻度，
        // 允许沿用同季 sharesOutstanding 已验证的拆股倍率 shareFactors[lastIdx] 对齐。
        if (sf != null && Number.isFinite(sf) && sf > 0) candSet.add(sf);
        let best = 1;
        let bestDev = Math.abs(Math.log(v / sh));
        for (const c of candSet) {
          const dev = Math.abs(Math.log((v * c) / sh));
          if (dev < bestDev) {
            bestDev = dev;
            best = c;
          }
        }
        if (best !== 1 && bestDev <= DRIFT_BAND_LOG) anchorMult = best;
      }
    }
    return factors.map((f) => (f == null ? null : f * anchorMult));
  };
  const sharesFlowCodes = new Set(lineSeries.filter((s) => s.kind === "sharesFlow").map((s) => s.code));
  sharesFlowCodes.add("sharesDiluted");
  sharesFlowCodes.add("sharesBasic");
  for (const code of sharesFlowCodes) {
    const rawVals = out.map((r) => r.lines?.[code] ?? null);
    if (rawVals.every((v) => v == null)) continue;
    const flowFactors = normalizeShareSeries(rawVals);
    out.forEach((r, i) => {
      if (!r.lines) return;
      const v = r.lines[code];
      if (v == null) return;
      const f = flowFactors[i];
      if (f == null) delete r.lines[code];
      else if (f !== 1) r.lines[code] = Math.round(v * f);
    });
  }
  const annDilFactors = normalizeShareSeries(out.map((r) => annualDilutedAt.get(r.fiscalDate) ?? null));
  const annBasFactors = normalizeShareSeries(out.map((r) => annualBasicAt.get(r.fiscalDate) ?? null));
  out.forEach((r, i) => {
    if (r.eps == null) return;
    const f = epsFactors[i];
    if (f == null) {
      // M&A 增发/近零利润季可令隐含股本 |NI/EPS| 跨期波动 >20x 而被判 null；
      // 若原始 EPS 与 NI/已验证股本一致（在 [0.25, 4.0] 内，非 1000x/1Mx 笔误如 HAL 260000），按同季拆股倍率保留。
      const ni = r.lines?.netIncomeCommon ?? r.netIncome;
      const normSh = r.sharesOutstanding ?? r.lines?.sharesDiluted ?? r.lines?.sharesBasic;
      const sf = shareFactors[i];
      let rescued: number | null = null;
      if (ni != null && Math.abs(ni) >= 1e6 && normSh != null && normSh > 0 && Math.abs(r.eps) >= 0.01) {
        const expected = ni / normSh;
        if (Math.abs(expected) >= 0.005) {
          const tryFactors = sf != null && Number.isFinite(sf) && sf > 0 && sf !== 1 ? [sf, 1] : [1];
          for (const tf of tryFactors) {
            const adj = r.eps / tf;
            const ratio = Math.abs(adj / expected);
            if (ratio >= 0.25 && ratio <= 4.0) {
              rescued = adj;
              break;
            }
          }
        }
      }
      r.eps = rescued;
    } else if (f !== 1) {
      r.eps = r.eps / f;
    }
    // 兜底量级校验：拦截最新季（无后续邻居参考）的 1000x 对比列 EPS 笔误（如 BE -0.06 写成 -60）
    if (r.eps != null && !r.sharesAnomaly && r.sharesOutstanding != null && r.sharesOutstanding > 0) {
      const ni = r.lines?.netIncomeCommon ?? r.netIncome;
      if (ni != null && Math.abs(ni) >= 1e6 && Math.abs(r.eps) >= 0.05) {
        const expected = ni / r.sharesOutstanding;
        if (Math.abs(expected) >= 0.005) {
          const ratio = Math.abs(r.eps / expected);
          if (ratio > 15 || ratio < 1 / 15) r.eps = null;
        }
      }
    }
  });

  // ③.5 归一后终检：防止 shareFactors 与 epsFactors 落在不同拆股刻度上导致偏差
  out.forEach((r, i) => {
    if (r.sharesOutstanding == null || r.sharesAnomaly) return;
    const niForCheck = r.lines?.netIncomeCommon ?? r.netIncome;
    const implied =
      !epsDerived[i] &&
      niForCheck != null &&
      Math.abs(niForCheck) >= 1e6 &&
      r.eps != null &&
      Math.abs(r.eps) >= 0.05
        ? Math.abs(niForCheck / r.eps)
        : null;
    const saneWeighted = (val: number | undefined): number | undefined => {
      if (val == null || val <= 0) return undefined;
      if (r.sharesOutstanding != null && r.sharesOutstanding >= 1e6) {
        const ratio = val / r.sharesOutstanding;
        if (ratio < 0.005 || ratio > 200) return undefined;
      }
      if (implied != null && (val / implied > 10 || val / implied < 0.1)) {
        if (r.sharesOutstanding != null && (val / r.sharesOutstanding > 10 || val / r.sharesOutstanding < 0.1)) {
          return undefined;
        }
      }
      return val;
    };
    const annDil = annualDilutedAt.get(r.fiscalDate);
    const annBas = annualBasicAt.get(r.fiscalDate);
    const rawSh = rawSharesByRow[i];
    const sf = shareFactors[i];
    const alignAnnualRef = (val: number | undefined, factor: number | null | undefined): number | undefined => {
      if (val == null) return undefined;
      // 若同份 10-K 内原始年报加权股数与原始期末流通股本一致（[0.65, 1.35]），
      // 说明两者同处拆股前后同一刻度，沿用同季 shareFactors[i] 避免年报跨 4 季稀疏序列独立游走错位（APH/HON/DD/MNST/VICI）。
      if (rawSh != null && rawSh > 0 && sf != null && sf > 0 && val / rawSh >= 0.65 && val / rawSh <= 1.35) {
        return saneWeighted(val * sf);
      }
      return saneWeighted(factor != null ? val * factor : undefined);
    };
    const scaledAnnDil = alignAnnualRef(annDil, annDilFactors[i]);
    const scaledAnnBas = alignAnnualRef(annBas, annBasFactors[i]);
    const postAnomaly = checkSharesAgainstReferences(
      r.sharesOutstanding,
      sharesSources[i] ?? "gaap_outstanding",
      {
        sharesDiluted: r.lines?.sharesDiluted ?? scaledAnnDil,
        sharesBasic: r.lines?.sharesBasic ?? scaledAnnBas,
        netIncome: niForCheck,
        eps: r.eps,
        epsDerived: epsDerived[i],
      },
    );
    if (postAnomaly) {
      r.sharesAnomaly = postAnomaly;
      r.sharesOutstanding = null;
    }
  });

  // ④ 归一后按统一口径重算 epsYoY（上年同一日历季度标签）
  const epsByPeriod = new Map(out.map((r) => [r.period, r.eps]));
  const filedByPeriod = new Map(out.map(r => [r.period, r.firstReportedAt]));
  for (const r of out) {
    const qPos = r.period.indexOf("Q");
    const prevPeriod = `${Number(r.period.slice(0, qPos)) - 1}Q${r.period.slice(qPos + 1)}`;
    r.epsYoY = yoy(r.eps, epsByPeriod.get(prevPeriod) ?? null);
    const priorFiled = filedByPeriod.get(prevPeriod);
    if (priorFiled && (r.epsYoY != null || r.revenueYoY != null) && priorFiled > (r.firstReportedAt ?? "")) {
      r.firstReportedAt = priorFiled;
    }
  }

  // 同一日历季度标签只保留财季截止日最新的一条（重述/双财季极端情况）
  const byPeriod = new Map<string, SecQuarterlyFundamentals>();
  for (const row of out) byPeriod.set(row.period, row);
  return [...byPeriod.values()]
    .sort((a, b) => a.fiscalDate.localeCompare(b.fiscalDate))
    .slice(-maxQuarters);
}

function quarterLines(series: readonly LineSeries[], end: string, revenue?: number | null): StatementLines {
  const lines: StatementLines = {};
  for (const s of series) {
    const v = s.at.get(end);
    // 累计差分会留下浮点尾差（2.0999999…）；金额与股数取整，每股保留 6 位小数。
    if (v != null && Number.isFinite(v)) lines[s.code] = s.kind === "perShare" ? Math.round(v * 1e6) / 1e6 : Math.round(v);
  }
  // 仅对银行/金融机构把 InterestExpense 归入经营性利息支出并隐藏营业外利息收入；
  // 65+ 家非金融企业（ETN/ROST/LHX/FOX/IP/CASY 等）也使用 InterestIncomeExpenseNet，不能因此误删其 interestExpense。
  const isBankLines =
    ((lines.deposits != null || lines.interestBearingDeposits != null) &&
      (lines.loansNet != null ||
        lines.loansGross != null ||
        lines.provisionCreditLosses != null ||
        lines.interestExpenseDeposits != null ||
        lines.netInterestIncome != null)) ||
    (lines.netInterestIncome != null &&
      lines.netInterestIncome > 0 &&
      revenue != null &&
      revenue > 0 &&
      lines.netInterestIncome / revenue >= 0.2);
  if (isBankLines && lines.netInterestIncome != null && lines.interestExpense != null) {
    const operating = lines.interestExpenseOperating;
    if (operating == null) lines.interestExpenseOperating = lines.interestExpense;
    // 两个标签报的是同一笔经营性利息支出时只保留一行，避免在「利润」段重复出现。
    if (operating == null || Math.abs(operating - lines.interestExpense) <= Math.abs(operating) * 0.01) delete lines.interestExpense;
  }
  // 同理，银行的证券利息（InvestmentIncomeInterest）是经营性利息收入的组成部分，不是营业外收入。
  if (isBankLines && lines.netInterestIncome != null) delete lines.interestIncomeNonoperating;
  return lines;
}

/** SEC 全市场 ticker → CIK（约 1 次请求，可缓存） */
export async function fetchSecTickerCikMap(): Promise<Map<string, string>> {
  const url = "https://www.sec.gov/files/company_tickers.json";
  const json = await fetchSecJson<Record<string, { cik_str?: number | string; ticker?: string }>>(url, 10000);
  const map = new Map<string, string>();
  for (const row of Object.values(json)) {
    const ticker = row.ticker?.trim().toUpperCase();
    if (!ticker || row.cik_str == null) continue;
    map.set(ticker, padCik(String(row.cik_str)));
  }
  return map;
}

export async function fetchYahooLastClose(symbol: string): Promise<number | null> {
  try {
    const url =
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
      `?interval=1d&range=5d`;
    const res = await fetch(url, {
      cache: "no-store",
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; finance-site/1.0)",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: { regularMarketPrice?: number };
          indicators?: { quote?: Array<{ close?: (number | null)[] }> };
        }>;
      };
    };
    const result = json.chart?.result?.[0];
    const px = result?.meta?.regularMarketPrice;
    if (typeof px === "number" && Number.isFinite(px)) return px;
    const closes = result?.indicators?.quote?.[0]?.close ?? [];
    for (let i = closes.length - 1; i >= 0; i--) {
      const c = closes[i];
      if (c != null && Number.isFinite(c)) return c;
    }
    return null;
  } catch {
    return null;
  }
}

/** 仅供迁移审计：旧通用PPE单项不能代表多组成地产资本开支。 */
export function legacyPartialCapexForAudit(facts: unknown) {
  const root = facts as { cik?: number; facts?: { "us-gaap"?: Record<string, SecConcept> } };
  if ((STATEMENT_CAPEX_ROLES[Number(root.cik)]?.length ?? 0) <= 1) return [];
  const gaap = root.facts?.["us-gaap"] ?? {};
  return [...pickFlowQuarterSeries(gaap, [...FLOW_CONCEPTS.capex], ["USD"]),
    ...FLOW_CONCEPTS.capex.flatMap(tag => quarterlyFlowSeries(gaap[tag]?.units?.USD ?? []))];
}

/** 供存量纠正审计：必须能同时证明持续和终止经营的真实季度现金额。 */
export function continuingCashForAudit(facts: unknown) {
  const gaap = (facts as { facts?: { "us-gaap"?: Record<string, SecConcept> } })?.facts?.["us-gaap"];
  return {
    continuing: quarterlyFlowSeries(gaap?.NetCashProvidedByUsedInOperatingActivitiesContinuingOperations?.units?.USD ?? []),
    discontinued: quarterlyFlowSeries(gaap?.CashProvidedByUsedInOperatingActivitiesDiscontinuedOperations?.units?.USD ?? []),
  };
}

/** CPT旧缓存误取管理费；只有金额能与同日真实管理费事实核对时才允许迁移。 */
export function legacyPartialRevenueForAudit(facts: unknown) {
  const root = facts as { cik?: number; facts?: { "us-gaap"?: Record<string, SecConcept> } };
  if (Number(root.cik) !== 906345) return [];
  const points = root.facts?.["us-gaap"]?.RevenueFromContractWithCustomerExcludingAssessedTax?.units?.USD ?? [];
  return [...quarterlyFlowSeries(points), ...points.filter(p => p.start && p.end && typeof p.val === "number"
    && Number.isFinite(p.val) && p.form && /^10-[QK](?:\/A)?$/.test(p.form)
    && (dateMs(p.end) - dateMs(p.start)) / DAY_MS >= 69 && (dateMs(p.end) - dateMs(p.start)) / DAY_MS <= 125)
    .map(p => ({ end: p.end!, val: p.val! }))];
}
