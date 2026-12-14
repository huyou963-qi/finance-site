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

export type PositionAction = "new" | "add" | "unchanged" | "trim" | "sold";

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
