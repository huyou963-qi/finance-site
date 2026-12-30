import type { SecFactPoint } from "./secFundamentals";
import { SEC_PREDECESSORS } from "./secPredecessors";

/**
 * 统一的原始 XBRL 报表事实（来源：在线原始 10-Q/10-K `_htm.xml` 实例文档 或 SEC 官方 DERA 季度全量归档）。
 * 两个来源产出的记录结构完全一致，共同经过本模块的严格白名单、维度校验与防重复计数门禁，
 * 仅用于补齐 `companyfacts.json` 因不含发行人扩展标签或不含分股类/债务维度而缺失的标准科目。
 */
export type RawXbrlStatementFact = {
  cik: number;
  accn: string;
  filed: string;
  form: string;
  /** 主表类型：IS 利润表 / BS 资产负债表 / CF 现金流量表 / EQ 权益变动表 / CP 封面 */
  stmt: "IS" | "BS" | "CF" | "EQ" | "CP";
  tag: string;
  taxonomy: string;
  label: string;
  /** 规范化维度串（如 `ClassOfStock=CommonClassA;`）；空串表示无维度合并主体 */
  segments: string;
  unit: "USD" | "shares" | "USD/shares";
  start?: string;
  end: string;
  val: number;
  fp?: string;
  fy?: number;
  source: string;
  sha256: string;
  sourceType: "sec-instance" | "sec-dera";
};

export type RawXbrlSupplements = {
  revenue: SecFactPoint[];
  capex: SecFactPoint[];
  depreciationAmortization: SecFactPoint[];
  /** 现金流表自定义无形资产摊销行（如 AVGO），供与 us-gaap:Depreciation 同申报同期间精确求和 */
  amortizationCustom: SecFactPoint[];
  longTermDebt: SecFactPoint[];
  epsDiluted: SecFactPoint[];
  epsBasic: SecFactPoint[];
  sharesDiluted: SecFactPoint[];
  sharesBasic: SecFactPoint[];
  /** 多类股合计/权益表汇总流通股本候选 */
  sharesOutstandingSum: SecFactPoint[];
  /** 多类股主交易股类流通股本候选（供 Up-C 架构与稀释股本交叉校验择优） */
  sharesOutstandingClass: SecFactPoint[];
  /** 资产负债表临时权益 / 可赎回夹层权益（无维度自定义总计行或 ClassOfStock 单轴汇总，如 SPAC/可赎回优先股） */
  temporaryEquity: SecFactPoint[];
};

const DAY_MS = 86_400_000;
const isoDate = (s: unknown): s is string =>
  typeof s === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(`${s}T00:00:00Z`)) &&
  new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

const EMPTY_SUPPLEMENTS = (): RawXbrlSupplements => ({
  revenue: [],
  capex: [],
  depreciationAmortization: [],
  amortizationCustom: [],
  longTermDebt: [],
  epsDiluted: [],
  epsBasic: [],
  sharesDiluted: [],
  sharesBasic: [],
  sharesOutstandingSum: [],
  sharesOutstandingClass: [],
  temporaryEquity: [],
});

/** 现金流表自定义 D&A 行严格白名单：只收完整折旧与摊销（含油气折耗/核电退役/常规 other，允许明确排除融资/发债成本摊销），排除累计/递延/减值/单边租赁/融资费用 */
const CF_DA_ALLOW =
  /^(?:depreciation|amortization)(?:,\s*|\s+and\s+|\s*&\s*)(?:depletion,?\s*)?(?:amortization|depreciation)(?:(?:,\s*|\s+and\s+|\s*&\s*)(?:depletion|accretion|decommissioning|other))*?(?:\s+expense)?(?:,?\s*excluding\s+(?:amortization\s+of\s+)?(?:(?:deferred\s+)?financing|debt\s+(?:discount|issuance))[\w\s,-]*)?$/i;
const CF_DA_ALLOW_EXACT_TAGS = new Set([
  "DepreciationAmortizationAndOther",
  "DepreciationAmortizationDecommissioning",
  "DepreciationDepletionAndAmortization",
  "DepreciationAndAmortization",
  "DepreciationDepletionAmortizationAndOtherCashFlowImpact",
  "DepreciationDepletionAndAmortizationExcludingAmortizationOfFinancingCosts",
  "DepreciationDepletionandAmortizationExcludingAmortizationofFinancingCosts",
  "DepreciationDepletionandAmortizationExcludingDebtDiscountAndIssuanceCosts",
]);
const CF_DA_DENY =
  /accumulated|deferred|discount|financing|impairment|stock|share|excluding|non-?vehicle|right-of-use|operating\s+lease|gain|loss|disposal|contract\s+cost|debt\s+issuance|premium/i;
/** 剔除"excluding (amortization of) financing/debt issuance/discount costs"尾注后再做黑名单检验：剔除融资费用摊销反而更纯净 */
function stripBenignDaExclusions(label: string): string {
  return label.replace(
    /,?\s*excluding\s+(?:amortization\s+of\s+)?(?:(?:deferred\s+)?financing|debt\s+(?:discount|issuance))[\w\s,-]*$/i,
    "",
  );
}

/** 现金流表自定义无形资产摊销行（供与 Depreciation 同申报同期间相加，如 AVGO） */
const CF_AMORT_ALLOW =
  /^amortization\s+of\s+(?:purchased\s+|acquired\s+|acquisition[- ]related\s+)?intangible(?:\s+assets|\s+and\s+(?:right[- ]of[- ]use|other)\s+assets)$/i;
const CF_AMORT_DENY =
  /accumulated|deferred|discount|financing|impairment|stock|share|contract\s+cost|debt\s+issuance|premium/i;

/** 现金流表自定义现金资本开支严格白名单：仅收纯现金购置/资本开支，排除应计/未付/非现金/转入/净额/出售所得/投资合并项 */
const CF_CAPEX_ALLOW =
  /^(?:(?:cash\s+)?capital\s+expenditures(?:\s+for\s+(?:oil\s+and\s+gas\s+properties|property(?:,\s*plant)?\s+and\s+equipment))?|(?:purchases?|additions|payments)(?:\s+(?:of|for|to\s+acquire))?\s+(?:property(?:,\s*plant)?\s+and\s+equipment|productive\s+assets))$/i;
const CF_CAPEX_DENY =
  /accrued|unpaid|payable|non-?cash|transfer|inventory|proceeds|\bnet\b|sale|dispos|stock-?based|share-?based|change\s+in|invest|business|acquisit|interest|financ|dividend|lease|related\s+part/i;

/** 资产负债表自定义长期债务严格白名单：支持含融资/资本租赁合并行（如 BAX，对齐 LongTermDebtAndCapitalLeaseObligations），排除纯租赁/一年内到期/短期/关联方/递延/应收/公允价值 */
const BS_LTDEBT_ALLOW =
  /^(?:total\s+)?(?:long[- ]term\s+debt(?:\s+and\s+(?:capital\s+|finance\s+)?lease\s+obligations?)?(?:,?\s*(?:net|less\s+current\s+(?:portion|maturities)|excluding\s+current\s+(?:portion|maturities)))?|senior\s+notes(?:\s+and\s+other\s+debt)?(?:,\s*net)?|long[- ]term\s+borrowings(?:,\s*net)?)$/i;
const BS_LTDEBT_ALLOW_EXACT_TAGS = new Set([
  "LongTermDebtAndLeaseObligationExcludingCurrentMaturities",
]);
const BS_LTDEBT_DENY =
  /current\s+(?:portion|maturities)|within\s+one\s+year|short[- ]term|related\s+part|deferred|interest|fair\s+value|receivable|asset|allowance|restricted|derivative|convertible\s+preferred|floor\s+plan/i;

/** 资产负债表临时权益 / 可赎回夹层权益白名单（自定义无维度总计行，如 PMCB:TotalTemporaryEquity） */
const BS_TEMP_EQUITY_ALLOW =
  /^(?:total\s+)?(?:temporary|mezzanine)\s+equity$/i;
const BS_TEMP_EQUITY_ALLOW_EXACT_TAGS = new Set([
  "TotalTemporaryEquity",
  "TotalMezzanineEquity",
  "TemporaryEquityTotal",
  "MezzanineEquityTotal",
]);
const BS_TEMP_EQUITY_DENY =
  /shares|par\s+value|per\s+share|authorized|issued|outstanding|liquidation|redemption\s+(?:price|requirement)|accretion|dividend|conversion|warrant|discount/i;

/** 单轴 ClassOfStock 维度的标准临时权益账面价值标签（如 SPAC 可赎回 Class A 普通股、可赎回优先股） */
const TEMP_EQUITY_CARRYING_TAGS = new Set([
  "TemporaryEquityCarryingAmountAttributableToParent",
  "TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterest",
  "RedeemableNoncontrollingInterestEquityCarryingAmount",
]);

/** 利润表自定义总营收严格白名单 */
const IS_REV_ALLOW =
  /^(?:total\s+(?:net\s+|operating\s+)?revenues?|net\s+(?:revenues?|sales)|operating\s+revenues?|revenues?)$/i;

const EPS_DILUTED_TAGS = new Set([
  "EarningsPerShareDiluted",
  "EarningsPerShareBasicAndDiluted",
  "IncomeLossFromContinuingOperationsPerDilutedShare",
]);
const EPS_BASIC_TAGS = new Set([
  "EarningsPerShareBasic",
  "EarningsPerShareBasicAndDiluted",
  "IncomeLossFromContinuingOperationsPerBasicShare",
]);
const SHARES_DILUTED_TAGS = new Set([
  "WeightedAverageNumberOfDilutedSharesOutstanding",
  "WeightedAverageNumberOfShareOutstandingBasicAndDiluted",
  "WeightedAverageLimitedPartnershipUnitsOutstandingDiluted",
]);
const SHARES_BASIC_TAGS = new Set([
  "WeightedAverageNumberOfSharesOutstandingBasic",
  "WeightedAverageLimitedPartnershipUnitsOutstanding",
]);
const SHARES_OUTSTANDING_TAGS = new Set([
  "CommonStockSharesOutstanding",
  "EntityCommonStockSharesOutstanding",
]);

function parseSingleAxis(segments: string): { axis: string; member: string } | null {
  if (!segments) return null;
  const parts = segments
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length !== 1) return null;
  const eq = parts[0]!.indexOf("=");
  if (eq <= 0) return null;
  const axis = parts[0]!.slice(0, eq).trim();
  const member = parts[0]!.slice(eq + 1).trim();
  if (!axis || !member) return null;
  return { axis, member };
}

function isExcludedShareClassMember(member: string): boolean {
  return /preferred|redeemable|nonredeemable|non-?redeemable|treasury|warrant|option|unit(?!s?outstanding)|convertiblepreferred|series[a-z0-9]|subjecttopossibleredemption/i.test(
    member,
  );
}

function isCommonClassMember(member: string): boolean {
  if (isExcludedShareClassMember(member)) return false;
  return /^(?:common|class[a-z0-9]|equivalentclass|nonvotingcommon|votingcommon|ordinary)/i.test(member);
}

/** 结合股票代码后缀（如 BRK-B / BRK-A / GOOG / FOXA）挑选与行情价格对应的交易股类 */
function shareClassPriority(member: string, symbol?: string): number {
  const sym = (symbol ?? "").trim().toUpperCase();
  const m = member.toLowerCase();
  const wantsB = /-B$|\.B$/.test(sym);
  const wantsA = /-A$|\.A$/.test(sym);
  const wantsC = /-C$|\.C$/.test(sym);

  if (wantsB) {
    if (/^equivalentclassb$/i.test(m)) return 100;
    if (/^(?:common)?classb(?:commonstock)?$/i.test(m)) return 95;
  }
  if (wantsA) {
    if (/^equivalentclassa$/i.test(m)) return 100;
    if (/^(?:common)?classa(?:commonstock)?$/i.test(m)) return 95;
  }
  if (wantsC) {
    if (/^(?:common)?classc(?:commonstock)?$/i.test(m)) return 95;
  }
  if (/^(?:common)?classa(?:commonstock)?$/i.test(m)) return 90;
  if (/^classacommonstockandnonvotingcommonstock$/i.test(m)) return 88;
  if (/^commonstock$/i.test(m)) return 85;
  if (/^ordinaryshares?$/i.test(m)) return 82;
  if (/^equivalentclassb$/i.test(m)) return 75;
  if (/^equivalentclassa$/i.test(m)) return 70;
  if (/^(?:common)?classb(?:commonstock)?$/i.test(m)) return 60;
  if (/^(?:common)?classc(?:commonstock)?$/i.test(m)) return 55;
  if (/^nonvotingcommon/i.test(m)) return 40;
  return 20;
}

function toPoint(f: RawXbrlStatementFact, val = f.val): SecFactPoint {
  return {
    ...(f.start ? { start: f.start } : {}),
    end: f.end,
    val,
    form: f.form,
    filed: f.filed,
    accn: f.accn,
    ...(f.fp ? { fp: f.fp } : {}),
    ...(f.fy != null ? { fy: f.fy } : {}),
  };
}

/**
 * 从已隔离的原始 XBRL 报表事实中提取各标准字段补充序列。
 * 严格校验输入元数据与归属主体，拒绝任何不可信/冲突事实。
 */
export function extractRawXbrlSupplements(facts: unknown, symbol?: string): RawXbrlSupplements {
  const out = EMPTY_SUPPLEMENTS();
  const root = facts as { cik?: number; rawXbrlSupplement?: unknown };
  if (!root?.rawXbrlSupplement) return out;
  if (!Array.isArray(root.rawXbrlSupplement)) return out;
  if (root.rawXbrlSupplement.length > 25000) throw new Error("原始XBRL补充超出单公司25000点上限");
  const cik = Number(root.cik);
  if (!Number.isSafeInteger(cik) || cik <= 0) return out;

  const valid: RawXbrlStatementFact[] = [];
  for (const item of root.rawXbrlSupplement) {
    const f = item as RawXbrlStatementFact;
    if (
      !f ||
      typeof f !== "object" ||
      !Number.isSafeInteger(f.cik) ||
      !isoDate(f.end) ||
      !isoDate(f.filed) ||
      f.end > f.filed ||
      typeof f.val !== "number" ||
      !Number.isFinite(f.val) ||
      Math.abs(f.val) > Number.MAX_SAFE_INTEGER ||
      !/^10-[KQ](?:\/A)?$/.test(f.form ?? "") ||
      !/^\d{10}-\d{2}-\d{6}$/.test(f.accn ?? "") ||
      !["IS", "BS", "CF", "EQ", "CP"].includes(f.stmt) ||
      !["USD", "shares", "USD/shares"].includes(f.unit) ||
      typeof f.tag !== "string" ||
      !/^[A-Za-z][\w.-]{0,199}$/.test(f.tag) ||
      typeof f.label !== "string" ||
      f.label.length > 500 ||
      typeof f.segments !== "string" ||
      f.segments.length > 1000
    ) {
      continue;
    }
    if (f.start != null) {
      if (!isoDate(f.start)) continue;
      const days = (Date.parse(`${f.end}T00:00:00Z`) - Date.parse(`${f.start}T00:00:00Z`)) / DAY_MS;
      if (days < 69 || days > 385) continue;
    }
    if (
      f.cik !== cik &&
      !SEC_PREDECESSORS.some((r) => r.current === cik && r.predecessor === f.cik && f.end < r.before)
    ) {
      continue;
    }
    valid.push(f);
  }

  // 按 (accn, filed, start, end) 去重并择优
  const revByKey = new Map<string, SecFactPoint>();
  const capexByKey = new Map<string, SecFactPoint>();
  const daByKey = new Map<string, SecFactPoint>();
  const amortByKey = new Map<string, SecFactPoint>();
  const debtByKey = new Map<string, SecFactPoint>();
  const tempEqByKey = new Map<string, SecFactPoint>();
  const classTempEqGroups = new Map<string, Map<string, RawXbrlStatementFact>>();

  // 2 桶维度长期债务（AES Recourse+Nonrecourse / AIG ConsolidatedExclVIE+VIE / TXT Manufacturing+Finance）
  type DebtBucket = { sample: RawXbrlStatementFact; parts: Map<string, number> };
  const recourseDebt = new Map<string, DebtBucket>();
  const vieDebt = new Map<string, DebtBucket>();
  const mfgFinDebt = new Map<string, DebtBucket>();

  // 多类股 EPS 与加权股数（按 (accn, start, end) 分组，在单组内择取目标交易股类）
  type ClassCandidate = { fact: RawXbrlStatementFact; member: string; prio: number };
  const epsDilGroups = new Map<string, ClassCandidate[]>();
  const epsBasGroups = new Map<string, ClassCandidate[]>();
  const shDilGroups = new Map<string, ClassCandidate[]>();
  const shBasGroups = new Map<string, ClassCandidate[]>();

  // 期末流通股本（EquityComponents 汇总 与 ClassOfStock 各股类）
  const eqCompSharesByKey = new Map<string, SecFactPoint>();
  const classOutGroups = new Map<string, Map<string, RawXbrlStatementFact>>();

  for (const f of valid) {
    const label = f.label.replace(/\s+/g, " ").trim();
    const spanKey = `${f.accn}|${f.filed}|${f.start ?? ""}|${f.end}`;
    const isCustom = !f.taxonomy.startsWith("us-gaap/") && !f.taxonomy.startsWith("dei/");

    // 1) 无维度扩展标签主表科目
    if (!f.segments) {
      if (f.unit === "USD" && f.start && f.stmt === "CF" && f.val >= 0) {
        const cleanedDaLabel = stripBenignDaExclusions(label);
        if (
          isCustom &&
          !CF_DA_DENY.test(cleanedDaLabel) &&
          (CF_DA_ALLOW.test(label) || CF_DA_ALLOW_EXACT_TAGS.has(f.tag))
        ) {
          if (!daByKey.has(spanKey)) daByKey.set(spanKey, toPoint(f));
        } else if (isCustom && !CF_AMORT_DENY.test(label) && CF_AMORT_ALLOW.test(label)) {
          if (!amortByKey.has(spanKey)) amortByKey.set(spanKey, toPoint(f));
        } else if (isCustom && !CF_CAPEX_DENY.test(label) && CF_CAPEX_ALLOW.test(label)) {
          if (!capexByKey.has(spanKey)) capexByKey.set(spanKey, toPoint(f));
        }
      } else if (f.unit === "USD" && !f.start && f.stmt === "BS" && f.val >= 0) {
        const cleanedDebtLabel = label.replace(/,?\s*(?:less|excluding)\s+current\s+(?:portion|maturities)/i, "");
        if (
          isCustom &&
          !BS_LTDEBT_DENY.test(cleanedDebtLabel) &&
          (BS_LTDEBT_ALLOW.test(label) || BS_LTDEBT_ALLOW_EXACT_TAGS.has(f.tag))
        ) {
          if (!debtByKey.has(spanKey)) debtByKey.set(spanKey, toPoint(f));
        } else if (
          isCustom &&
          f.val > 0 &&
          !BS_TEMP_EQUITY_DENY.test(label) &&
          (BS_TEMP_EQUITY_ALLOW.test(label) || BS_TEMP_EQUITY_ALLOW_EXACT_TAGS.has(f.tag))
        ) {
          if (!tempEqByKey.has(spanKey)) tempEqByKey.set(spanKey, toPoint(f));
        }
      } else if (f.unit === "USD" && f.start && f.stmt === "IS") {
        if (isCustom && IS_REV_ALLOW.test(label)) {
          if (!revByKey.has(spanKey)) revByKey.set(spanKey, toPoint(f));
        }
      }
      continue;
    }

    // 2) 单轴维度事实
    const dim = parseSingleAxis(f.segments);
    if (!dim) continue;

    // 2a) 2 桶维度长期债务（AES Recourse/Nonrecourse、AIG VIE/ExclVIE、TXT ManufacturingGroup/FinanceGroup）
    if (
      f.unit === "USD" &&
      !f.start &&
      f.stmt === "BS" &&
      f.val >= 0 &&
      (f.tag === "LongTermDebt" || f.tag === "LongTermDebtNoncurrent")
    ) {
      if (dim.axis === "RecourseStatus" && (dim.member === "Recourse" || dim.member === "Nonrecourse")) {
        const g = recourseDebt.get(spanKey) ?? { sample: f, parts: new Map() };
        if (!g.parts.has(dim.member)) g.parts.set(dim.member, f.val);
        recourseDebt.set(spanKey, g);
      } else if (dim.axis === "ConsolidatedEntities") {
        const vieKey =
          dim.member === "ConsolidatedEntityExcludingVariableInterestEntities" ||
          dim.member === "ConsolidatedEntityExcludingVariableInterestEntitiesVIE"
            ? "ExclVIE"
            : dim.member === "VariableInterestEntityPrimaryBeneficiary"
              ? "VIE"
              : null;
        if (vieKey) {
          const g = vieDebt.get(spanKey) ?? { sample: f, parts: new Map() };
          if (!g.parts.has(vieKey)) g.parts.set(vieKey, f.val);
          vieDebt.set(spanKey, g);
        } else if (dim.member === "ManufacturingGroup" || dim.member === "FinanceGroup") {
          const g = mfgFinDebt.get(spanKey) ?? { sample: f, parts: new Map() };
          if (!g.parts.has(dim.member)) g.parts.set(dim.member, f.val);
          mfgFinDebt.set(spanKey, g);
        }
      }
      continue;
    }

    // 2b) 权益变动表总流通股本（META/V: EquityComponents=CommonStockIncludingAdditionalPaidInCapital）
    if (
      f.unit === "shares" &&
      !f.start &&
      f.val > 0 &&
      SHARES_OUTSTANDING_TAGS.has(f.tag) &&
      dim.axis === "EquityComponents" &&
      /^(?:CommonStockIncludingAdditionalPaidInCapital|CommonStock)$/i.test(dim.member)
    ) {
      if (!eqCompSharesByKey.has(spanKey)) eqCompSharesByKey.set(spanKey, toPoint(f));
      continue;
    }

    // 2c) ClassOfStock 维度：临时权益（SPAC 可赎回普通股 / 可赎回优先股）、EPS、加权股数、期末流通股本
    if (dim.axis !== "ClassOfStock" && dim.axis !== "StatementClassOfStockAxis") continue;
    if (
      f.stmt === "BS" &&
      !f.start &&
      f.unit === "USD" &&
      f.val > 0 &&
      TEMP_EQUITY_CARRYING_TAGS.has(f.tag)
    ) {
      const members = classTempEqGroups.get(spanKey) ?? new Map<string, RawXbrlStatementFact>();
      if (!members.has(dim.member)) members.set(dim.member, f);
      classTempEqGroups.set(spanKey, members);
      continue;
    }
    if (!isCommonClassMember(dim.member)) continue;

    if (f.stmt === "IS" && f.start && (f.unit === "USD/shares" || f.unit === "USD")) {
      const prio = shareClassPriority(dim.member, symbol);
      // 区分主 EPS 与持续经营 EPS 的内部优先级（主 EPS +1000）
      const tagBoost = f.tag.startsWith("EarningsPerShare") ? 1000 : 0;
      if (EPS_DILUTED_TAGS.has(f.tag)) {
        const list = epsDilGroups.get(spanKey) ?? [];
        list.push({ fact: f, member: dim.member, prio: prio + tagBoost });
        epsDilGroups.set(spanKey, list);
      }
      if (EPS_BASIC_TAGS.has(f.tag)) {
        const list = epsBasGroups.get(spanKey) ?? [];
        list.push({ fact: f, member: dim.member, prio: prio + tagBoost });
        epsBasGroups.set(spanKey, list);
      }
    } else if (f.stmt === "IS" && f.start && f.unit === "shares" && f.val > 0) {
      const prio = shareClassPriority(dim.member, symbol);
      if (SHARES_DILUTED_TAGS.has(f.tag)) {
        const list = shDilGroups.get(spanKey) ?? [];
        list.push({ fact: f, member: dim.member, prio });
        shDilGroups.set(spanKey, list);
      }
      if (SHARES_BASIC_TAGS.has(f.tag)) {
        const list = shBasGroups.get(spanKey) ?? [];
        list.push({ fact: f, member: dim.member, prio });
        shBasGroups.set(spanKey, list);
      }
    } else if (!f.start && f.unit === "shares" && f.val > 0 && SHARES_OUTSTANDING_TAGS.has(f.tag)) {
      const members = classOutGroups.get(spanKey) ?? new Map<string, RawXbrlStatementFact>();
      if (!members.has(dim.member)) members.set(dim.member, f);
      classOutGroups.set(spanKey, members);
    }
  }

  // 合并 2 桶维度长期债务（仅当两桶同时存在时才求和）
  for (const [key, g] of recourseDebt) {
    if (g.parts.size === 2 && !debtByKey.has(key)) {
      const sum = [...g.parts.values()].reduce((a, b) => a + b, 0);
      debtByKey.set(key, toPoint(g.sample, sum));
    }
  }
  for (const [key, g] of vieDebt) {
    if (g.parts.size === 2 && !debtByKey.has(key)) {
      const sum = [...g.parts.values()].reduce((a, b) => a + b, 0);
      debtByKey.set(key, toPoint(g.sample, sum));
    }
  }
  for (const [key, g] of mfgFinDebt) {
    if (g.parts.size === 2 && !debtByKey.has(key)) {
      const sum = [...g.parts.values()].reduce((a, b) => a + b, 0);
      debtByKey.set(key, toPoint(g.sample, sum));
    }
  }

  const pickBestClass = (groups: Map<string, ClassCandidate[]>): SecFactPoint[] => {
    const res: SecFactPoint[] = [];
    for (const cands of groups.values()) {
      cands.sort((a, b) => b.prio - a.prio || b.fact.val - a.fact.val);
      res.push(toPoint(cands[0]!.fact));
    }
    return res;
  };

  out.revenue = [...revByKey.values()];
  out.capex = [...capexByKey.values()];
  out.depreciationAmortization = [...daByKey.values()];
  out.amortizationCustom = [...amortByKey.values()];
  out.longTermDebt = [...debtByKey.values()];
  out.epsDiluted = pickBestClass(epsDilGroups);
  out.epsBasic = pickBestClass(epsBasGroups);
  out.sharesDiluted = pickBestClass(shDilGroups);
  out.sharesBasic = pickBestClass(shBasGroups);

  // 期末流通股本：优先 EquityComponents 合并总股本，其次多类股求和；另输出主交易股类供 Up-C 交叉校验择优
  const sumSharesByKey = new Map<string, SecFactPoint>(eqCompSharesByKey);
  const classSharesByKey = new Map<string, SecFactPoint>();
  for (const [key, members] of classOutGroups) {
    const entries = [...members.entries()].map(([member, fact]) => ({
      member,
      fact,
      prio: shareClassPriority(member, symbol),
    }));
    if (!entries.length) continue;
    entries.sort((a, b) => b.prio - a.prio || b.fact.val - a.fact.val);
    classSharesByKey.set(key, toPoint(entries[0]!.fact));
    // 排除 B1B2AndB3 这类子集合计成员与单成员重复叠加，以及 EquivalentClassA + EquivalentClassB 重复叠加
    const hasEquivalent = entries.some((e) => /^equivalentclass/i.test(e.member));
    if (!sumSharesByKey.has(key) && !hasEquivalent) {
      const leafEntries = entries.filter((e) => !/and/i.test(e.member));
      const use = leafEntries.length ? leafEntries : entries;
      const total = use.reduce((s, e) => s + e.fact.val, 0);
      if (Number.isFinite(total) && total > 0) {
        sumSharesByKey.set(key, toPoint(use[0]!.fact, total));
      }
    }
  }
  for (const [key, members] of classTempEqGroups) {
    if (tempEqByKey.has(key)) continue;
    const entries = [...members.values()];
    if (!entries.length) continue;
    const total = entries.reduce((s, e) => s + e.val, 0);
    if (Number.isFinite(total) && total > 0) {
      tempEqByKey.set(key, toPoint(entries[0]!, total));
    }
  }

  out.sharesOutstandingSum = [...sumSharesByKey.values()];
  out.sharesOutstandingClass = [...classSharesByKey.values()];
  out.temporaryEquity = [...tempEqByKey.values()];

  return out;
}
