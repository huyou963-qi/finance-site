/**
 * 13F 生效组合解析与跨季调仓对比纯函数（无 DB 依赖，100% 可单测）。
 *
 * 解决 13F 三大核心业务口径问题：
 * 1. 修正报语义（13F-HR/A）：
 *    - RESTATEMENT：全量重述，替换同报告期此前的原报及更早重述；
 *    - NEW HOLDINGS：增补持仓（典型场景：SEC 获批保密持仓事后解密补报），
 *      必须追加合并到基座申报，绝不能覆盖原报！
 * 2. 研究视图 vs PIT 视图同源：
 *    - 传 asOf 时严格过滤 filedAt <= asOf（无前视，供量化与历史截面 API）；
 *    - 不传 asOf 时返回截至当前最终生效组合，并在来自修正报的行上标注 fromAmendment + filedAt。
 * 3. 跨季拆股归一：
 *    - 对比当期与上期持股数时，将上期股数乘以 ∏ratio(prevPeriodEnd < exDate <= curPeriodEnd)，
 *      避免拆股（如 NVDA 10:1 / AVGO 10:1）被误判为「加仓 +900%」。
 */

import type { AmendmentType, PutCall } from "@/lib/quant/thirteenF";

export type FilingHeaderInput = {
  accession: string;
  filerCik: string;
  filerName: string;
  periodEndIso: string;
  filedAtIso: string;
  submissionType: string;
  isAmendment: boolean;
  amendmentType: AmendmentType | null;
  amendmentNo: number | null;
  isConfidentialOmitted: boolean;
  tableEntryTotal: number | null;
  tableValueTotal: number | null;
  primaryDocUrl?: string | null;
};

export type HoldingItemInput = {
  accession: string;
  cusip: string;
  putCall: PutCall;
  symbol: string | null;
  shares: number;
  value: number;
  filedAtIso: string;
};

export type EffectiveFilingSelection = {
  baseFiling: FilingHeaderInput | null;
  additionFilings: FilingHeaderInput[];
  effectiveFilings: FilingHeaderInput[];
  latestFiledAtIso: string | null;
  isConfidentialOmitted: boolean;
  officialTotalValue: number | null;
  officialEntryTotal: number | null;
};

export type EffectiveHoldingRow = {
  cusip: string;
  putCall: PutCall;
  symbol: string | null;
  shares: number;
  value: number;
  /** 占本报告期组合总市值的真实权重（0..1）；totalValue <= 0 时为 null */
  weight: number | null;
  accession: string;
  filedAtIso: string;
  fromAmendment: boolean;
  amendmentType: AmendmentType | null;
};

export type EffectivePortfolio = {
  filerCik: string;
  periodEndIso: string;
  selection: EffectiveFilingSelection;
  /** 组合总市值分母（美元）：优先官方 SUMMARYPAGE 汇总，缺失时退回持仓求和 */
  totalValue: number;
  totalValueBasis: "official_summary" | "holdings_sum";
  /** 已入库持仓明细市值之和（用于透明展示覆盖率） */
  holdingsValueSum: number;
  /** 已入库明细市值 / 官方总市值；无官方总市值时为 null */
  coverageRatio: number | null;
  stockCount: number;
  optionCount: number;
  /** 前 10 大正股重仓合计权重（0..1）；totalValue <= 0 时为 null */
  cr10: number | null;
  holdings: EffectiveHoldingRow[];
};

export type PositionAction = "new" | "add" | "unchanged" | "trim" | "sold" | "reappeared";

export type PortfolioHealthStatus =
  | "ok"
  | "confidential_placeholder"
  | "empty_parse_anomaly";

export type PortfolioHealthAssessment = {
  status: PortfolioHealthStatus;
  /** 是否应打标隔离、禁止参与环比增减仓统计 */
  isQuarantined: boolean;
  warning: string | null;
};

const DAY_MS = 86_400_000;

/**
 * 标准 13F 季末日（03-31 / 06-30 / 09-30 / 12-31）的上一连续报告期；非标准日返回 null。
 */
export function expectedPrevQuarterEnd(periodEndIso: string): string | null {
  const m = /^(\d{4})-(03-31|06-30|09-30|12-31)$/.exec(periodEndIso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  switch (m[2]) {
    case "03-31":
      return `${year - 1}-12-31`;
    case "06-30":
      return `${year}-03-31`;
    case "09-30":
      return `${year}-06-30`;
    case "12-31":
      return `${year}-09-30`;
    default:
      return null;
  }
}

/**
 * 判断两个报告期末是否为相邻连续季度（严格满足 60–105 天间隔，排除跨季断档）。
 */
export function isAdjacentQuarter(prevPeriodEndIso: string, curPeriodEndIso: string): boolean {
  const prevMs = Date.parse(`${prevPeriodEndIso}T00:00:00Z`);
  const curMs = Date.parse(`${curPeriodEndIso}T00:00:00Z`);
  if (!Number.isFinite(prevMs) || !Number.isFinite(curMs)) return false;
  const days = (curMs - prevMs) / DAY_MS;
  return days >= 60 && days <= 105;
}

/**
 * 检测空解析或全表保密占位申报（例如 NBIM 2026-09-30 官方汇总 $1,011B 但正持仓数 = 0）。
 * 命中时打标隔离，不参与跨季环比，杜绝触发全市场 -100% 假清仓 / 假新建。
 */
export function classifyPortfolioHealth(input: {
  effectiveFilingCount: number;
  officialTotalValue: number | null;
  officialEntryTotal: number | null;
  isConfidentialOmitted: boolean;
  positiveHoldingCount: number;
}): PortfolioHealthAssessment {
  const hasOfficialPositive =
    (input.officialTotalValue != null && Number.isFinite(input.officialTotalValue) && input.officialTotalValue > 0) ||
    (input.officialEntryTotal != null && Number.isFinite(input.officialEntryTotal) && input.officialEntryTotal > 0);
  if (input.effectiveFilingCount > 0 && input.positiveHoldingCount === 0 && hasOfficialPositive) {
    if (input.isConfidentialOmitted) {
      return {
        status: "confidential_placeholder",
        isQuarantined: true,
        warning:
          "该报告期为 SEC 保密占位申报（官方汇总总市值 > 0 但公开持仓明细为空），已自动隔离不参与环比调仓统计",
      };
    }
    return {
      status: "empty_parse_anomaly",
      isQuarantined: true,
      warning:
        "该报告期官方汇总 > 0 但未解析到有效正持仓明细，已自动打标隔离不参与环比调仓统计",
    };
  }
  return { status: "ok", isQuarantined: false, warning: null };
}

export type SplitEventInput = {
  exIso: string;
  ratio: number;
};

export type PortfolioDiffRow = {
  cusip: string;
  putCall: PutCall;
  symbol: string | null;
  action: PositionAction;
  shares: number;
  prevSharesRaw: number;
  /** 已按 (prevPeriodEnd, curPeriodEnd] 区间拆股事件归一到当期刻度的上期股数 */
  prevSharesAdjusted: number;
  splitFactorApplied: number;
  sharesDelta: number;
  /** (shares - prevSharesAdjusted) / prevSharesAdjusted；new 时为 null，sold 时为 -1 */
  sharesDeltaPct: number | null;
  value: number;
  prevValue: number;
  valueDelta: number;
  weight: number | null;
  prevWeight: number | null;
  /** 权重变动（百分点，例如 +1.25 表示增加 1.25pp） */
  weightDeltaPp: number | null;
  accession: string | null;
  filedAtIso: string | null;
  fromAmendment: boolean;
  amendmentType: AmendmentType | null;
};

export type PortfolioQoQDiff = {
  curPeriodEndIso: string;
  prevPeriodEndIso: string | null;
  rows: PortfolioDiffRow[];
  counts: {
    newCount: number;
    addCount: number;
    unchangedCount: number;
    trimCount: number;
    soldCount: number;
  };
};

const HOLDINGS_SUBMISSION_TYPES = new Set(["13F-HR", "13F-HR/A"]);

function compareFilingsAsc(a: FilingHeaderInput, b: FilingHeaderInput): number {
  const byDate = a.filedAtIso.localeCompare(b.filedAtIso);
  if (byDate !== 0) return byDate;
  const aIsOrig = !a.isAmendment && a.submissionType === "13F-HR" ? 0 : 1;
  const bIsOrig = !b.isAmendment && b.submissionType === "13F-HR" ? 0 : 1;
  if (aIsOrig !== bIsOrig) return aIsOrig - bIsOrig;
  const aNo = a.amendmentNo ?? 0;
  const bNo = b.amendmentNo ?? 0;
  if (aNo !== bNo) return aNo - bNo;
  return a.accession.localeCompare(b.accession);
}

/**
 * 为单个 (filerCik, periodEnd) 解析在 asOf 截面上实际生效的申报集合。
 *
 * 规则：
 * 1. 仅考虑 13F-HR 与 13F-HR/A（13F-NT 为无持仓通知书，不参与）；
 * 2. 若传 asOf，则只保留 filedAtIso <= asOf；
 * 3. 找到时间/序号最晚的基座申报：优先最晚一份 RESTATEMENT；若无则取最晚原始 13F-HR；
 *    若原报缺失且只有未标 amendmentType 的 13F-HR/A，也视为基座；
 * 4. 基座之后出现的所有 NEW HOLDINGS 修正报全部作为增补（additions）保留。
 */
export function selectEffectiveFilings(
  filings: readonly FilingHeaderInput[],
  opts?: { asOf?: string },
): EffectiveFilingSelection {
  const asOf = opts?.asOf;
  const eligible = filings
    .filter((f) => HOLDINGS_SUBMISSION_TYPES.has(f.submissionType.toUpperCase()))
    .filter((f) => (!asOf ? true : f.filedAtIso <= asOf))
    .sort(compareFilingsAsc);

  if (!eligible.length) {
    return {
      baseFiling: null,
      additionFilings: [],
      effectiveFilings: [],
      latestFiledAtIso: null,
      isConfidentialOmitted: false,
      officialTotalValue: null,
      officialEntryTotal: null,
    };
  }

  let baseIdx = -1;
  // 从后向前找最晚的 RESTATEMENT 或原始 13F-HR（或未标明为 NEW HOLDINGS 的修正报）
  for (let i = eligible.length - 1; i >= 0; i--) {
    const f = eligible[i]!;
    const isNewHoldings = f.isAmendment && f.amendmentType === "NEW HOLDINGS";
    if (!isNewHoldings) {
      baseIdx = i;
      break;
    }
  }

  // 极端情况：库里只有 NEW HOLDINGS 修正报而缺原始基座
  if (baseIdx === -1) {
    const additions = eligible;
    const latest = additions[additions.length - 1]!;
    const allHaveVal = additions.every((f) => f.tableValueTotal != null && Number.isFinite(f.tableValueTotal));
    const allHaveCnt = additions.every((f) => f.tableEntryTotal != null && Number.isFinite(f.tableEntryTotal));
    return {
      baseFiling: null,
      additionFilings: additions,
      effectiveFilings: additions,
      latestFiledAtIso: latest.filedAtIso,
      isConfidentialOmitted: additions.some((f) => f.isConfidentialOmitted),
      officialTotalValue: allHaveVal
        ? additions.reduce((s, f) => s + (f.tableValueTotal ?? 0), 0)
        : null,
      officialEntryTotal: allHaveCnt
        ? additions.reduce((s, f) => s + (f.tableEntryTotal ?? 0), 0)
        : null,
    };
  }

  const baseFiling = eligible[baseIdx]!;
  const additionFilings: FilingHeaderInput[] = [];
  for (let i = baseIdx + 1; i < eligible.length; i++) {
    const f = eligible[i]!;
    if (f.isAmendment && f.amendmentType === "NEW HOLDINGS") {
      additionFilings.push(f);
    }
  }
  const effectiveFilings = [baseFiling, ...additionFilings];
  const latest = effectiveFilings[effectiveFilings.length - 1]!;

  // 官方总市值：基座 + 后续所有 NEW HOLDINGS 增补之和（仅当每份均提供 summary 值时有效）
  const allHaveVal = effectiveFilings.every(
    (f) => f.tableValueTotal != null && Number.isFinite(f.tableValueTotal) && f.tableValueTotal >= 0,
  );
  const allHaveCnt = effectiveFilings.every(
    (f) => f.tableEntryTotal != null && Number.isFinite(f.tableEntryTotal) && f.tableEntryTotal >= 0,
  );

  return {
    baseFiling,
    additionFilings,
    effectiveFilings,
    latestFiledAtIso: latest.filedAtIso,
    isConfidentialOmitted: effectiveFilings.some((f) => f.isConfidentialOmitted),
    officialTotalValue: allHaveVal
      ? effectiveFilings.reduce((s, f) => s + (f.tableValueTotal ?? 0), 0)
      : null,
    officialEntryTotal: allHaveCnt
      ? effectiveFilings.reduce((s, f) => s + (f.tableEntryTotal ?? 0), 0)
      : null,
  };
}

function holdingKey(cusip: string, putCall: PutCall): string {
  return `${cusip.toUpperCase()}|${putCall}`;
}

/**
 * 将某机构某报告期的申报头与持仓明细归并成唯一准确的「生效组合」。
 */
export function resolveEffectivePortfolio(
  filerCik: string,
  periodEndIso: string,
  filings: readonly FilingHeaderInput[],
  holdings: readonly HoldingItemInput[],
  opts?: { asOf?: string },
): EffectivePortfolio {
  const selection = selectEffectiveFilings(filings, opts);
  const effectiveOrder = new Map<string, { order: number; filing: FilingHeaderInput }>();
  selection.effectiveFilings.forEach((f, i) => effectiveOrder.set(f.accession, { order: i, filing: f }));

  // 按生效申报顺序归并，同 (cusip, putCall) 若出现在后续增补中以较晚申报覆盖
  const merged = new Map<string, { order: number; row: EffectiveHoldingRow }>();
  for (const h of holdings) {
    const meta = effectiveOrder.get(h.accession);
    if (!meta) continue;
    const key = holdingKey(h.cusip, h.putCall);
    const prev = merged.get(key);
    if (prev && prev.order > meta.order) continue;
    merged.set(key, {
      order: meta.order,
      row: {
        cusip: h.cusip.toUpperCase(),
        putCall: h.putCall,
        symbol: h.symbol,
        shares: h.shares,
        value: h.value,
        weight: null,
        accession: h.accession,
        filedAtIso: meta.filing.filedAtIso,
        fromAmendment: meta.filing.isAmendment,
        amendmentType: meta.filing.amendmentType,
      },
    });
  }

  const rows = [...merged.values()]
    .map((x) => x.row)
    .filter((r) => r.shares > 0 || r.value > 0)
    .sort((a, b) => b.value - a.value || a.cusip.localeCompare(b.cusip) || a.putCall.localeCompare(b.putCall));

  let holdingsValueSum = 0;
  let stockCount = 0;
  let optionCount = 0;
  for (const r of rows) {
    holdingsValueSum += r.value;
    if (r.putCall === "") stockCount++;
    else optionCount++;
  }

  const useOfficial =
    selection.officialTotalValue != null &&
    Number.isFinite(selection.officialTotalValue) &&
    selection.officialTotalValue > 0;
  const totalValue = useOfficial ? selection.officialTotalValue! : holdingsValueSum;
  const totalValueBasis = useOfficial ? "official_summary" : "holdings_sum";
  const coverageRatio = useOfficial ? holdingsValueSum / selection.officialTotalValue! : null;

  for (const r of rows) {
    r.weight = totalValue > 0 ? r.value / totalValue : null;
  }

  let cr10: number | null = null;
  if (totalValue > 0) {
    const top10Stocks = rows.filter((r) => r.putCall === "").slice(0, 10);
    cr10 = top10Stocks.reduce((s, r) => s + (r.weight ?? 0), 0);
  }

  return {
    filerCik,
    periodEndIso,
    selection,
    totalValue,
    totalValueBasis,
    holdingsValueSum,
    coverageRatio,
    stockCount,
    optionCount,
    cr10,
    holdings: rows,
  };
}

/** 计算区间 (prevPeriodEndIso, curPeriodEndIso] 内的拆股乘数 */
export function splitFactorBetweenPeriods(
  splits: readonly SplitEventInput[] | undefined,
  prevPeriodEndIso: string,
  curPeriodEndIso: string,
): number {
  if (!splits?.length || curPeriodEndIso <= prevPeriodEndIso) return 1;
  let factor = 1;
  for (const s of splits) {
    if (s.exIso > prevPeriodEndIso && s.exIso <= curPeriodEndIso && Number.isFinite(s.ratio) && s.ratio > 0) {
      factor *= s.ratio;
    }
  }
  return factor;
}

/**
 * 计算当期生效组合相对于上一期生效组合的调仓变动（含新建/加仓/不变/减仓/清仓）。
 * 拆股校正仅作用于能匹配到 symbol 的正股与期权行（若 symbol 缺失则 splitFactor=1）。
 */
export function diffPortfoliosQoQ(
  cur: EffectivePortfolio,
  prev: EffectivePortfolio | null,
  splitsBySymbol?: ReadonlyMap<string, readonly SplitEventInput[]>,
): PortfolioQoQDiff {
  const prevMap = new Map<string, EffectiveHoldingRow>();
  if (prev) {
    for (const r of prev.holdings) {
      prevMap.set(holdingKey(r.cusip, r.putCall), r);
    }
  }
  const curMap = new Map<string, EffectiveHoldingRow>();
  for (const r of cur.holdings) {
    curMap.set(holdingKey(r.cusip, r.putCall), r);
  }

  const allKeys = new Set<string>([...curMap.keys(), ...prevMap.keys()]);
  const rows: PortfolioDiffRow[] = [];
  const counts = { newCount: 0, addCount: 0, unchangedCount: 0, trimCount: 0, soldCount: 0 };

  for (const key of allKeys) {
    const c = curMap.get(key) ?? null;
    const p = prevMap.get(key) ?? null;
    const symbol = c?.symbol ?? p?.symbol ?? null;
    const cusip = c?.cusip ?? p!.cusip;
    const putCall = c?.putCall ?? p!.putCall;

    const splitFactor =
      prev && symbol
        ? splitFactorBetweenPeriods(splitsBySymbol?.get(symbol), prev.periodEndIso, cur.periodEndIso)
        : 1;

    const curShares = c?.shares ?? 0;
    const prevSharesRaw = p?.shares ?? 0;
    const prevSharesAdjusted = prevSharesRaw * splitFactor;
    const sharesDelta = curShares - prevSharesAdjusted;

    let action: PositionAction;
    let sharesDeltaPct: number | null;
    if (!prev) {
      // 无上期参照时无法判调仓，按 unchanged 展示当前持仓
      action = "unchanged";
      sharesDeltaPct = null;
    } else if (prevSharesAdjusted <= 0 && curShares > 0) {
      action = "new";
      sharesDeltaPct = null;
      counts.newCount++;
    } else if (prevSharesAdjusted > 0 && curShares <= 0) {
      action = "sold";
      sharesDeltaPct = -1;
      counts.soldCount++;
    } else {
      const rel = prevSharesAdjusted > 0 ? sharesDelta / prevSharesAdjusted : 0;
      if (Math.abs(rel) < 1e-6) {
        action = "unchanged";
        sharesDeltaPct = 0;
        counts.unchangedCount++;
      } else if (sharesDelta > 0) {
        action = "add";
        sharesDeltaPct = rel;
        counts.addCount++;
      } else {
        action = "trim";
        sharesDeltaPct = rel;
        counts.trimCount++;
      }
    }

    const curVal = c?.value ?? 0;
    const prevVal = p?.value ?? 0;
    const curW = c?.weight ?? (c ? null : 0);
    const prevW = p?.weight ?? (prev ? 0 : null);
    const weightDeltaPp = curW != null && prevW != null ? (curW - prevW) * 100 : null;

    rows.push({
      cusip,
      putCall,
      symbol,
      action,
      shares: curShares,
      prevSharesRaw,
      prevSharesAdjusted,
      splitFactorApplied: splitFactor,
      sharesDelta,
      sharesDeltaPct,
      value: curVal,
      prevValue: prevVal,
      valueDelta: curVal - prevVal,
      weight: c ? c.weight : 0,
      prevWeight: prevW,
      weightDeltaPp,
      accession: c?.accession ?? null,
      filedAtIso: c?.filedAtIso ?? null,
      fromAmendment: c?.fromAmendment ?? false,
      amendmentType: c?.amendmentType ?? null,
    });
  }

  // 默认按当期市值降序（清仓行按上期市值降序排在后面）
  rows.sort(
    (a, b) =>
      b.value - a.value ||
      b.prevValue - a.prevValue ||
      a.cusip.localeCompare(b.cusip) ||
      a.putCall.localeCompare(b.putCall),
  );

  return {
    curPeriodEndIso: cur.periodEndIso,
    prevPeriodEndIso: prev?.periodEndIso ?? null,
    rows,
    counts,
  };
}

export type StockFilerHoldingInput = {
  filerCik: string;
  canonicalName: string;
  displayNameZh: string | null;
  displayNameEn: string | null;
  managerType: string | null;
  isCurated: boolean;
  isFeatured: boolean;
  shares: number;
  value: number;
  tableValueTotal: number | null;
  filedAtIso: string;
  fromAmendment: boolean;
  primaryDocUrl: string | null;
};

export type ValidFilerPeriodMeta = {
  filerCik: string;
  latestFiledAtIso: string;
  hasAmendment: boolean;
  primaryDocUrl: string | null;
  officialTotalValue: number | null;
};

export type ReconciledStockHolder = {
  filerCik: string;
  canonicalName: string;
  displayNameZh: string | null;
  displayNameEn: string | null;
  managerType: string | null;
  isCurated: boolean;
  isFeatured: boolean;
  shares: number;
  prevSharesAdjusted: number | null;
  sharesDelta: number | null;
  sharesDeltaPct: number | null;
  value: number;
  pctOfSharesOut: number | null;
  portfolioWeight: number | null;
  action: PositionAction;
  filedAt: string;
  fromAmendment: boolean;
  primaryDocUrl: string | null;
};

export type StockMatchedCohortStats = {
  matchedFilerCount: number;
  matchedPrevShares: number | null;
  matchedCurShares: number | null;
  matchedNetSharesDelta: number | null;
  matchedNetSharesDeltaPct: number | null;
  unfiledPrevHolderCount: number;
  reappearedHolderCount: number;
};

export type StockActiveSummary = {
  activeHolderCount: number;
  activeTotalShares: number;
  activeTotalValue: number;
  activeOwnershipPct: number | null;
  matchedActiveFilerCount: number;
  buyersCount: number;
  sellersCount: number;
  newBuyers: number;
  addBuyers: number;
  trimSellers: number;
  soldSellers: number;
  unchangedCount: number;
  netSharesDelta: number | null;
  netSharesDeltaPct: number | null;
  estimatedNetFlowUsd: number | null;
};

/**
 * 个股 13F 跨季股东对账纯函数（严格按「当期 & 上期均存在有效非隔离申报」判定调仓动作）。
 *
 * 2×2 真值表：
 * - inCur && inPrev（同机构匹配样本）：正常判定 new / add / unchanged / trim / sold；
 *   真实清仓（sold）的 filedAt 与 primaryDocUrl 取自当期有效申报（绝不误用上期申报日）。
 * - !inCur && inPrev（当期未同步/缺报/空解析隔离）：绝不判为 sold，直接排除出当期明细与减仓统计，
 *   计入 unfiledPrevHolderCount 供透明展示。
 * - inCur && !inPrev（上期缺报/隔离/新进库机构）：保留在当期重仓列表，但动作标为 reappeared，
 *   prevSharesAdjusted / sharesDelta / sharesDeltaPct 置 null，不计入 new / adds / 同机构净变动。
 */
export function reconcileStockHoldersQoQ(params: {
  prevPeriod: string | null;
  curHoldings: readonly StockFilerHoldingInput[];
  prevHoldings: readonly StockFilerHoldingInput[];
  curValidFilingsByCik: ReadonlyMap<string, ValidFilerPeriodMeta>;
  prevValidCiks: ReadonlySet<string>;
  sfPrevToCur: number;
  sfCurToNow: number;
  sharesOutstanding: number | null;
  coverageAdequate: boolean;
  periodClosePrice?: number | null;
}): {
  holders: ReconciledStockHolder[];
  matched: StockMatchedCohortStats;
  activeSummary: StockActiveSummary;
} {
  const {
    prevPeriod,
    curHoldings,
    prevHoldings,
    curValidFilingsByCik,
    prevValidCiks,
    sfPrevToCur,
    sfCurToNow,
    sharesOutstanding,
    coverageAdequate,
    periodClosePrice,
  } = params;

  const curByCik = new Map<string, StockFilerHoldingInput>();
  for (const h of curHoldings) {
    if (h.shares > 0) curByCik.set(h.filerCik, h);
  }
  const prevByCik = new Map<string, StockFilerHoldingInput>();
  for (const h of prevHoldings) {
    if (h.shares > 0) prevByCik.set(h.filerCik, h);
  }

  const allCiks = new Set<string>([...curByCik.keys(), ...prevByCik.keys()]);
  const holders: ReconciledStockHolder[] = [];

  let matchedFilerCount = 0;
  let matchedPrevSharesNow = 0;
  let matchedCurSharesNow = 0;
  let unfiledPrevHolderCount = 0;
  let reappearedHolderCount = 0;

  let activeHolderCount = 0;
  let activeTotalSharesNow = 0;
  let activeTotalValue = 0;
  let matchedActiveFilerCount = 0;
  let matchedActivePrevSharesNow = 0;
  let matchedActiveCurSharesNow = 0;
  let newBuyers = 0;
  let addBuyers = 0;
  let trimSellers = 0;
  let soldSellers = 0;
  let activeUnchangedCount = 0;

  const impliedPricesNow: number[] = [];

  for (const cik of allCiks) {
    const c = curByCik.get(cik) ?? null;
    const p = prevByCik.get(cik) ?? null;
    const curFilingMeta = curValidFilingsByCik.get(cik) ?? null;
    const inCur = c != null || curFilingMeta != null;
    const inPrev = prevPeriod != null && (p != null || prevValidCiks.has(cik));

    // 当期无有效非隔离申报（如申报季早期未同步、缺季、或空解析占位）→ 严禁标为 sold，排除出变动统计
    if (!inCur) {
      if (p) unfiledPrevHolderCount++;
      continue;
    }

    const ref = c ?? p!;
    const curShares = c?.shares ?? 0;
    const isActive = ref.managerType !== "passive";

    if (c && curShares > 0) {
      const curSharesNow = curShares * sfCurToNow;
      if (c.value > 0 && curSharesNow > 0) {
        impliedPricesNow.push(c.value / curSharesNow);
      }
      if (isActive) {
        activeHolderCount++;
        activeTotalSharesNow += curSharesNow;
        activeTotalValue += c.value;
      }
    }

    let action: PositionAction;
    let prevSharesAdjusted: number | null;
    let sharesDelta: number | null;
    let sharesDeltaPct: number | null;

    if (!prevPeriod) {
      action = "unchanged";
      prevSharesAdjusted = null;
      sharesDelta = null;
      sharesDeltaPct = null;
    } else if (!inPrev) {
      // 上期缺失有效申报（如 Janus Henderson 缺 Q2、NBIM 上期空占位或数据库扩充前未覆盖）→ 禁止标 new
      if (curShares <= 0) continue;
      action = "reappeared";
      prevSharesAdjusted = null;
      sharesDelta = null;
      sharesDeltaPct = null;
      reappearedHolderCount++;
    } else {
      // 同机构匹配样本：当期与上期均存在有效非隔离申报
      const prevAdj = (p?.shares ?? 0) * sfPrevToCur;
      const delta = curShares - prevAdj;
      prevSharesAdjusted = prevAdj;
      sharesDelta = delta;

      if (prevAdj <= 0 && curShares > 0) {
        action = "new";
        sharesDeltaPct = null;
      } else if (prevAdj > 0 && curShares <= 0) {
        action = "sold";
        sharesDeltaPct = -1;
      } else {
        const rel = prevAdj > 0 ? delta / prevAdj : 0;
        if (Math.abs(rel) < 1e-6) {
          action = "unchanged";
          sharesDeltaPct = 0;
        } else if (delta > 0) {
          action = "add";
          sharesDeltaPct = rel;
        } else {
          action = "trim";
          sharesDeltaPct = rel;
        }
      }

      if (curShares > 0 || prevAdj > 0) {
        const curNow = curShares * sfCurToNow;
        const prevNow = prevAdj * sfCurToNow;
        matchedFilerCount++;
        matchedCurSharesNow += curNow;
        matchedPrevSharesNow += prevNow;

        if (isActive) {
          matchedActiveFilerCount++;
          matchedActiveCurSharesNow += curNow;
          matchedActivePrevSharesNow += prevNow;
          if (action === "new") newBuyers++;
          else if (action === "add") addBuyers++;
          else if (action === "trim") trimSellers++;
          else if (action === "sold") soldSellers++;
          else if (action === "unchanged") activeUnchangedCount++;
        }
      }
    }

    const filedAt = c?.filedAtIso ?? curFilingMeta?.latestFiledAtIso ?? ref.filedAtIso;
    const fromAmendment = c ? c.fromAmendment : Boolean(curFilingMeta?.hasAmendment);
    const primaryDocUrl = c?.primaryDocUrl ?? curFilingMeta?.primaryDocUrl ?? ref.primaryDocUrl ?? null;

    holders.push({
      filerCik: cik,
      canonicalName: ref.canonicalName,
      displayNameZh: ref.displayNameZh,
      displayNameEn: ref.displayNameEn,
      managerType: ref.managerType,
      isCurated: ref.isCurated,
      isFeatured: ref.isFeatured,
      shares: curShares,
      prevSharesAdjusted,
      sharesDelta,
      sharesDeltaPct,
      value: c?.value ?? 0,
      pctOfSharesOut:
        c && sharesOutstanding && sharesOutstanding > 0 ? (curShares * sfCurToNow) / sharesOutstanding : null,
      portfolioWeight:
        c && c.tableValueTotal && c.tableValueTotal > 0 ? c.value / c.tableValueTotal : null,
      action,
      filedAt,
      fromAmendment,
      primaryDocUrl,
    });
  }

  const hasMatched = prevPeriod != null && matchedFilerCount > 0;
  const matchedNetSharesDelta = hasMatched ? matchedCurSharesNow - matchedPrevSharesNow : null;
  const matchedNetSharesDeltaPct =
    hasMatched && matchedPrevSharesNow > 0 && matchedNetSharesDelta != null
      ? matchedNetSharesDelta / matchedPrevSharesNow
      : null;

  const hasMatchedActive = prevPeriod != null && matchedActiveFilerCount > 0;
  const activeNetSharesDelta = hasMatchedActive
    ? matchedActiveCurSharesNow - matchedActivePrevSharesNow
    : null;
  const activeNetSharesDeltaPct =
    hasMatchedActive && matchedActivePrevSharesNow > 0 && activeNetSharesDelta != null
      ? activeNetSharesDelta / matchedActivePrevSharesNow
      : null;

  let flowPriceNow: number | null =
    periodClosePrice != null && Number.isFinite(periodClosePrice) && periodClosePrice > 0
      ? periodClosePrice
      : null;
  if (flowPriceNow == null && impliedPricesNow.length > 0) {
    impliedPricesNow.sort((a, b) => a - b);
    const mid = Math.floor(impliedPricesNow.length / 2);
    flowPriceNow =
      impliedPricesNow.length % 2 === 1
        ? impliedPricesNow[mid]!
        : (impliedPricesNow[mid - 1]! + impliedPricesNow[mid]!) / 2;
  }

  const estimatedNetFlowUsd =
    activeNetSharesDelta != null && flowPriceNow != null ? activeNetSharesDelta * flowPriceNow : null;

  return {
    holders,
    matched: {
      matchedFilerCount,
      matchedPrevShares: hasMatched ? matchedPrevSharesNow : null,
      matchedCurShares: hasMatched ? matchedCurSharesNow : null,
      matchedNetSharesDelta,
      matchedNetSharesDeltaPct,
      unfiledPrevHolderCount,
      reappearedHolderCount,
    },
    activeSummary: {
      activeHolderCount,
      activeTotalShares: activeTotalSharesNow,
      activeTotalValue,
      activeOwnershipPct:
        coverageAdequate && sharesOutstanding && sharesOutstanding > 0
          ? activeTotalSharesNow / sharesOutstanding
          : null,
      matchedActiveFilerCount,
      buyersCount: newBuyers + addBuyers,
      sellersCount: trimSellers + soldSellers,
      newBuyers,
      addBuyers,
      trimSellers,
      soldSellers,
      unchangedCount: activeUnchangedCount,
      netSharesDelta: activeNetSharesDelta,
      netSharesDeltaPct: activeNetSharesDeltaPct,
      estimatedNetFlowUsd,
    },
  };
}
