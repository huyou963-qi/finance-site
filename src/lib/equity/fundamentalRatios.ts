/**
 * 衍生财务比率层（Bloomberg FA / Wind F9 风格）。
 * 输入为已落库的季度快照（升序），全部读取时计算，不落库。
 * TTM 比率用「滚动 4 季流量 / 期间平均时点值」口径（平均取本季与 4 季前两点均值）。
 */

import type { QuarterFundamentalRow } from "@/lib/equity/ttm";
import { resolveValuationShares, resolveValuationSharesFromHistory, type SharesAnomaly } from "./sharesValidation";
import { aggregateStatementLines, type StatementLines } from "./statementTemplate";

export type QuarterRatioPoint = {
  period: string;
  fiscalDate: string;
  /** TTM 净资产收益率 = TTM 净利 / 平均股东权益 */
  roeTtm: number | null;
  /** TTM 总资产收益率 = TTM 净利 / 平均总资产 */
  roaTtm: number | null;
  /** 杜邦①：TTM 净利率 */
  netMarginTtm: number | null;
  /** 杜邦②：总资产周转率 = TTM 营收 / 平均总资产 */
  assetTurnoverTtm: number | null;
  /** 杜邦③：权益乘数 = 平均总资产 / 平均股东权益 */
  equityMultiplier: number | null;
  /** 资产负债率 = 总负债 / 总资产（期末） */
  debtRatio: number | null;
  /** 净债务 = 长期债务 − 现金（期末；金融公司口径意义有限） */
  netDebt: number | null;
  /** TTM 派息率 = TTM 分红 / TTM 净利 */
  payoutRatioTtm: number | null;
  /** 近 4 季净回购率 = (4 季前股本 − 当前股本) / 4 季前股本 */
  buybackRate: number | null;
  /** 每股净资产 = 股东权益 / 流通股本（期末） */
  bvps: number | null;
  /** TTM 每股自由现金流 */
  fcfPerShareTtm: number | null;
  /** TTM EPS（滚动 4 季求和） */
  epsTtm: number | null;
  /** 现金含量 = TTM 经营现金流 / TTM 净利（净利>0 才给值；与 factorCompute.ocfToNetIncome 同口径） */
  ocfToNetIncome: number | null;
  /** 应计比率 = (TTM 净利 − TTM 经营现金流) / 平均总资产（与 factorCompute.accrualsToAssets 同口径） */
  accrualsToAssets: number | null;
};

function ratio(num: number | null, den: number | null): number | null {
  if (num == null || den == null || den === 0 || !Number.isFinite(num) || !Number.isFinite(den)) {
    return null;
  }
  return num / den;
}

function sumWindow(
  rows: QuarterFundamentalRow[],
  end: number,
  sel: (r: QuarterFundamentalRow) => number | null,
): number | null {
  if (end < 3) return null;
  let acc = 0;
  for (let i = end - 3; i <= end; i++) {
    const v = sel(rows[i]!);
    if (v == null || !Number.isFinite(v)) return null;
    acc += v;
  }
  return acc;
}

/** 期间平均：本季末与 4 季前季末两点均值（Wind 口径），4 季前缺失时退化为期末值 */
function avgWindow(
  rows: QuarterFundamentalRow[],
  end: number,
  sel: (r: QuarterFundamentalRow) => number | null,
): number | null {
  const curr = sel(rows[end]!);
  if (curr == null) return null;
  const prev = end >= 4 ? sel(rows[end - 4]!) : null;
  return prev == null ? curr : (curr + prev) / 2;
}

/** 逐季比率序列（与输入等长，前 3 季 TTM 类指标为 null） */
export function computeQuarterRatios(
  quarters: (QuarterFundamentalRow & { lines?: StatementLines; sharesAnomaly?: SharesAnomaly | null })[],
): QuarterRatioPoint[] {
  const rows = [...quarters].sort((a, b) => a.fiscalDate.localeCompare(b.fiscalDate));

  return rows.map((r, i) => {
    const niTtm = sumWindow(rows, i, (x) => x.netIncome);
    const revTtm = sumWindow(rows, i, (x) => x.revenue);
    const ocfTtm = sumWindow(rows, i, (x) => x.ocf);
    const capexTtm = sumWindow(rows, i, (x) => x.capex);
    const divTtm = sumWindow(rows, i, (x) => x.dividendsPaid);
    const avgEquity = avgWindow(rows, i, (x) => x.equity);
    const avgAssets = avgWindow(rows, i, (x) => x.totalAssets);
    const fcfTtm = ocfTtm != null && capexTtm != null ? ocfTtm - capexTtm : null;
    const sharesPrev = i >= 4 ? rows[i - 4]!.sharesOutstanding : null;
    const directValShares = resolveValuationShares(r);
    const valShares =
      directValShares.shares ??
      (directValShares.anomaly
        ? null
        : resolveValuationSharesFromHistory(rows.slice(0, i + 1), 1, 2).shares);

    return {
      period: r.period,
      fiscalDate: r.fiscalDate,
      roeTtm: avgEquity != null && avgEquity > 0 ? ratio(niTtm, avgEquity) : null,
      roaTtm: avgAssets != null && avgAssets > 0 ? ratio(niTtm, avgAssets) : null,
      netMarginTtm: ratio(niTtm, revTtm),
      assetTurnoverTtm: avgAssets != null && avgAssets > 0 ? ratio(revTtm, avgAssets) : null,
      equityMultiplier:
        avgEquity != null && avgEquity > 0 && avgAssets != null ? avgAssets / avgEquity : null,
      debtRatio: ratio(r.totalLiabilities, r.totalAssets),
      netDebt: r.longTermDebt != null || r.cash != null ? (r.longTermDebt ?? 0) - (r.cash ?? 0) : null,
      payoutRatioTtm:
        niTtm != null && niTtm > 0 && divTtm != null ? Math.abs(divTtm) / niTtm : null,
      buybackRate:
        sharesPrev != null && sharesPrev > 0 && r.sharesOutstanding != null
          ? (sharesPrev - r.sharesOutstanding) / sharesPrev
          : null,
      bvps:
        valShares != null && valShares > 0
          ? ratio(r.equity, valShares)
          : null,
      fcfPerShareTtm:
        valShares != null && valShares > 0
          ? ratio(fcfTtm, valShares)
          : null,
      epsTtm: sumWindow(rows, i, (x) => x.eps),
      ocfToNetIncome:
        niTtm != null && niTtm > 0 && ocfTtm != null ? ocfTtm / niTtm : null,
      accrualsToAssets:
        niTtm != null && ocfTtm != null && avgAssets != null && avgAssets > 0
          ? (niTtm - ocfTtm) / avgAssets
          : null,
    };
  });
}

export type FiscalYearRow = QuarterFundamentalRow & {
  /** 组内季度标签（升序） */
  quarterPeriods: string[];
  /** 三张报表其余科目的财年合计（规则见 aggregateStatementLines） */
  lines: StatementLines;
  revenueYoY: number | null;
  grossMargin: number | null;
  opMargin: number | null;
  epsYoY: number | null;
};

export type QuarterWithMargins = QuarterFundamentalRow & {
  lines?: StatementLines;
  grossMargin?: number | null;
  opMargin?: number | null;
  /** 财季位置 1–4（10-K 锚定）；存在时年度分组按 FQ4 对齐公司真实财年 */
  fiscalQuarter?: number | null;
};

const DAY_MS = 86_400_000;

function finiteVal(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function isBankOrInsurerRow(
  row: Pick<QuarterWithMargins, "lines"> & { revenue?: number | null; totalAssets?: number | null },
): boolean {
  const l = row.lines;
  if (!l) return false;
  if (
    l.premiumsEarned != null ||
    l.premiumsWritten != null ||
    l.policyBenefits != null ||
    l.policyholderDeposits != null
  ) {
    return true;
  }
  // 仅当赔付准备金占总资产 ≥ 5% 时判为保险主体；避免 ADM 等工商业公司附注中的微小自保/工伤准备金被误判为保险公司。
  if (
    l.claimReserves != null &&
    l.claimReserves > 0 &&
    row.totalAssets != null &&
    row.totalAssets > 0 &&
    l.claimReserves / row.totalAssets >= 0.05
  ) {
    return true;
  }
  if (
    (l.deposits != null || l.interestBearingDeposits != null) &&
    (l.loansNet != null ||
      l.loansGross != null ||
      l.netInterestIncome != null ||
      l.provisionCreditLosses != null ||
      l.interestExpenseDeposits != null)
  ) {
    return true;
  }
  // 兼容极简银行测试或仅披露净利息收入的金融主体：正净利息收入占总营收 ≥ 20% 属金融主营收入
  if (
    l.netInterestIncome != null &&
    l.netInterestIncome > 0 &&
    row.revenue != null &&
    row.revenue > 0 &&
    l.netInterestIncome / row.revenue >= 0.2
  ) {
    return true;
  }
  return false;
}

function isReitRow(row: Pick<QuarterWithMargins, "lines">): boolean {
  const l = row.lines;
  return Boolean(l && (l.realEstateNet != null || l.realEstateAtCost != null || l.rentalRevenue != null));
}

/**
 * 单季利息负担（绝对值）：
 * - 一般企业取利润表 interestExpense；
 * - 住宅建筑商等按 ASC 835-20 将借款利息资本化计入存货的公司，利润表 interestExpense 常缺失或仅为极小残值，
 *   此时优先取标准 US-GAAP 披露的 interestIncurred（发生利息总额）以反映真实债务付息压力；
 * - 非银行/券商/保险企业（如 REIT O/INVH、工业 ETN/COHR）将债务利息报在 InterestExpenseOperating 时回退采用。
 */
export function resolveQuarterInterestBurden(
  row: Pick<QuarterWithMargins, "lines"> & { revenue?: number | null; totalAssets?: number | null },
): number | null {
  const expensed = finiteVal(row.lines?.interestExpense);
  const incurred = finiteVal(row.lines?.interestIncurred);
  if (incurred != null && Math.abs(incurred) > 0) {
    return expensed != null ? Math.max(Math.abs(expensed), Math.abs(incurred)) : Math.abs(incurred);
  }
  if (expensed != null) return Math.abs(expensed);
  if (!isBankOrInsurerRow(row)) {
    const opInterest = finiteVal(row.lines?.interestExpenseOperating);
    if (opInterest != null) return Math.abs(opInterest);
    // 非金融公司仅以净额披露 InterestIncomeExpenseNet / NonoperatingNet / InterestRevenueExpenseNet
    // 且为净利息支出（< 0，如 AZO/DLTR/SJM/ULTA/TJX/NEM）时，取绝对值作为净利息负担。
    const netInt = finiteVal(row.lines?.netInterestIncome);
    if (netInt != null && netInt < 0) return Math.abs(netInt);
  }
  return null;
}

/**
 * 单季 EBIT（息税前利润，读时推导不落库）：
 * - 优先取直接披露的 operatingIncome（或 revenue × opMargin）；若公司按 ASC 835-20 资本化利息且在
 *   COGS 中摊销了 capitalizedInterestInCogs，加回该部分资本化利息摊销；
 * - 未列营业利润小计时，按 pretaxIncome + |interestExpense| + |capitalizedInterestInCogs| 推导；
 * - 非银行/保险/券商企业若仅以净额形式披露 InterestIncomeExpenseNet / InterestIncomeExpenseNonoperatingNet
 *   （正=净利息收入，负=净利息支出），按 pretaxIncome − netInterest 推导（覆盖 NEM/NKE/EMR/NWS 等）；
 * - REIT 属免税透传主体，未列税前利润且无所得税与终止经营时，以净利润（含少数股东）近似税前利润。
 */
export function resolveQuarterEbit(
  row: Pick<QuarterWithMargins, "revenue" | "opMargin" | "lines"> & {
    netIncome?: number | null;
    totalAssets?: number | null;
  },
): number | null {
  const expensed = finiteVal(row.lines?.interestExpense);
  const incurred = finiteVal(row.lines?.interestIncurred);
  const capInCogs = finiteVal(row.lines?.capitalizedInterestInCogs);
  const directOi =
    finiteVal(row.lines?.operatingIncome) ??
    (row.revenue != null && row.opMargin != null ? finiteVal(row.revenue * row.opMargin) : null);
  if (directOi != null) {
    return directOi + (incurred != null && capInCogs != null ? Math.abs(capInCogs) : 0);
  }
  let pretax = finiteVal(row.lines?.pretaxIncome);
  if (pretax == null && row.lines?.discontinuedOperations == null) {
    const ni = finiteVal(row.lines?.netIncomeIncludingNci) ?? finiteVal(row.netIncome);
    const tax = finiteVal(row.lines?.incomeTax);
    if (ni != null && tax != null) pretax = ni + tax;
    else if (ni != null && tax == null && isReitRow(row)) pretax = ni;
  }
  if (pretax == null) return null;
  if (expensed != null || incurred != null) {
    return pretax + Math.abs(expensed ?? 0) + Math.abs(capInCogs ?? 0);
  }
  if (!isBankOrInsurerRow(row)) {
    const opInterest = finiteVal(row.lines?.interestExpenseOperating);
    if (opInterest != null) return pretax + Math.abs(opInterest) + Math.abs(capInCogs ?? 0);
    const netInt = finiteVal(row.lines?.netInterestIncome);
    if (netInt != null) return pretax - netInt + Math.abs(capInCogs ?? 0);
  }
  return null;
}

/**
 * 单季毛利率（读时解析）：优先存储值，其次 grossProfit / revenue，最后 (revenue − costOfRevenue) / revenue。
 */
export function resolveQuarterGrossMargin(
  row: Pick<QuarterWithMargins, "revenue" | "grossMargin" | "lines">,
): number | null {
  if (row.grossMargin != null && Number.isFinite(row.grossMargin)) return row.grossMargin;
  const revenue = finiteVal(row.revenue);
  if (revenue == null || revenue <= 0) return null;
  const gp = finiteVal(row.lines?.grossProfit);
  if (gp != null) return finiteVal(gp / revenue);
  const cost = finiteVal(row.lines?.costOfRevenue);
  if (cost != null && cost >= 0) return finiteVal((revenue - cost) / revenue);
  return null;
}

/**
 * 单季营业利润率（读时解析）：
 * - 优先取直接申报的 opMargin（或 lines.operatingIncome / revenue）；
 * - 单步式利润表非金融公司（如 XOM/CVX/COP/IBM/BMY/HCA/ETN/NEM/NKE/EMR/ARE/BXP，未单列 OperatingIncomeLoss）
 *   回退至 EBIT / revenue（排除银行/保险/券商，避免把金融机构净利息或保费口径混作营业利润率）。
 */
export function resolveQuarterOpMargin(
  row: Pick<QuarterWithMargins, "revenue" | "opMargin" | "lines"> & {
    netIncome?: number | null;
    totalAssets?: number | null;
  },
): number | null {
  if (row.opMargin != null && Number.isFinite(row.opMargin)) return row.opMargin;
  const revenue = finiteVal(row.revenue);
  if (revenue == null || revenue <= 0) return null;
  const directOi = finiteVal(row.lines?.operatingIncome);
  if (directOi != null) return finiteVal(directOi / revenue);
  if (isBankOrInsurerRow(row)) return null;
  const ebit = resolveQuarterEbit(row);
  return ebit != null ? finiteVal(ebit / revenue) : null;
}

/** 滚动 4 季利息保障倍数 = TTM EBIT / TTM 利息负担（缺披露或分母为 0 返回 null） */
export function computeInterestCoverageTtm(
  rows: readonly (Pick<QuarterWithMargins, "revenue" | "opMargin" | "lines"> & {
    netIncome?: number | null;
    totalAssets?: number | null;
  })[],
  end: number,
): number | null {
  if (end < 3 || end >= rows.length) return null;
  let ebitSum = 0;
  let intSum = 0;
  for (let k = end - 3; k <= end; k++) {
    const q = rows[k]!;
    const burden = resolveQuarterInterestBurden(q);
    if (burden == null) return null;
    const ebit = resolveQuarterEbit(q);
    if (ebit == null) return null;
    ebitSum += ebit;
    intSum += burden;
  }
  return intSum > 0 ? ebitSum / intSum : null;
}

/** 滚动 4 季推导 EBITDA = TTM(EBIT + 折旧摊销)，要求连续 4 季（240–300 天），读时计算不落库 */
export function computeDerivedEbitdaTtm(
  rows: readonly (Pick<QuarterWithMargins, "fiscalDate" | "revenue" | "opMargin" | "lines"> & {
    netIncome?: number | null;
    totalAssets?: number | null;
  })[],
  end: number,
): number | null {
  if (end < 3 || end >= rows.length) return null;
  const span = spanDays(rows[end - 3]!.fiscalDate, rows[end]!.fiscalDate);
  if (span < 240 || span > 300) return null;
  let sum = 0;
  for (let k = end - 3; k <= end; k++) {
    const q = rows[k]!;
    const ebit = resolveQuarterEbit(q);
    const da = finiteVal(q.lines?.depreciationAmortization) ?? finiteVal(q.lines?.depreciationAmortizationIs);
    if (ebit == null || da == null) return null;
    sum += ebit + Math.abs(da);
  }
  return Number.isFinite(sum) ? sum : null;
}

function spanDays(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

function sumOrNull(
  rows: readonly QuarterWithMargins[],
  sel: (r: QuarterWithMargins) => number | null | undefined,
): number | null {
  let acc = 0;
  for (const r of rows) {
    const v = sel(r);
    if (v == null || !Number.isFinite(v)) return null;
    acc += v;
  }
  return acc;
}

/**
 * 四个连续季度合成一期：流量求和、时点取末季、毛利/营业利润率按营收加权重算。
 * 财年（aggregateFiscalYears）与任意 TTM 窗口共用这一口径。period 标为末季标签，调用方可覆盖。
 */
export function aggregateQuarterGroup(g: readonly QuarterWithMargins[]): FiscalYearRow {
  const last = g[3]!;
  const revenue = sumOrNull(g, (r) => r.revenue);
  const grossAmt = sumOrNull(g, (r) => {
    if (r.grossMargin != null && r.revenue != null) return r.grossMargin * r.revenue;
    if (r.lines?.grossProfit != null && Number.isFinite(r.lines.grossProfit)) return r.lines.grossProfit;
    if (
      r.revenue != null &&
      r.revenue > 0 &&
      r.lines?.costOfRevenue != null &&
      Number.isFinite(r.lines.costOfRevenue) &&
      r.lines.costOfRevenue >= 0
    ) {
      return r.revenue - r.lines.costOfRevenue;
    }
    return null;
  });
  const opAmt = sumOrNull(g, (r) => {
    if (r.opMargin != null && r.revenue != null) return r.opMargin * r.revenue;
    if (r.lines?.operatingIncome != null && Number.isFinite(r.lines.operatingIncome)) return r.lines.operatingIncome;
    if (!isBankOrInsurerRow(r)) return resolveQuarterEbit(r);
    return null;
  });
  const ocf = sumOrNull(g, (r) => r.ocf);
  const capex = sumOrNull(g, (r) => r.capex);
  return {
    period: last.period,
    fiscalDate: last.fiscalDate,
    quarterPeriods: g.map((r) => r.period),
    revenue,
    revenueYoY: null,
    grossMargin: revenue != null && revenue !== 0 && grossAmt != null ? grossAmt / revenue : null,
    opMargin: revenue != null && revenue !== 0 && opAmt != null ? opAmt / revenue : null,
    netIncome: sumOrNull(g, (r) => r.netIncome),
    eps: sumOrNull(g, (r) => r.eps),
    epsYoY: null,
    ocf,
    capex,
    dividendsPaid: sumOrNull(g, (r) => r.dividendsPaid),
    buybackPaid: sumOrNull(g, (r) => r.buybackPaid),
    totalAssets: last.totalAssets,
    totalLiabilities: last.totalLiabilities,
    equity: last.equity,
    longTermDebt: last.longTermDebt,
    cash: last.cash,
    sharesOutstanding: last.sharesOutstanding,
    lines: aggregateStatementLines(g.map((r) => r.lines ?? {})),
  };
}

/**
 * 截至第 end 季（升序下标）的滚动 4 季合成（TTM）。四季跨度不像连续四个季度（断档）时返回 null，
 * 与 aggregateFiscalYears 的断档判据一致。
 */
export function aggregateTrailingFour(rows: readonly QuarterWithMargins[], end: number): FiscalYearRow | null {
  if (end < 3 || end >= rows.length) return null;
  const g = rows.slice(end - 3, end + 1);
  const span = spanDays(g[0]!.fiscalDate, g[3]!.fiscalDate);
  if (span < 240 || span > 300) return null;
  return aggregateQuarterGroup(g);
}

/** 报表展示用的两个派生值：FCF = 经营现金流 − 资本开支；净利率 = 净利润 / 营收 */
export function withStatementDerived<T extends { revenue: number | null; netIncome: number | null; ocf: number | null; capex: number | null }>(r: T): T & { fcf: number | null; netMargin: number | null } {
  return {
    ...r,
    fcf: r.ocf != null && r.capex != null ? r.ocf - r.capex : null,
    netMargin: r.netIncome != null && r.revenue != null && r.revenue !== 0 ? r.netIncome / r.revenue : null,
  };
}

/**
 * 季度 → 财年视角：优先按 FQ4（10-K 锚定）对齐公司真实财年分组；
 * 无财季位置信息时退化为「从最新季往回每 4 季一组」（滚动口径）。
 * 流量求和、时点取组内末季、毛利/营业利润率按加权（金额/营收和）重算。
 * period 标记为财年末所在年份，如 "FY2025"（与公司年报命名一致）。
 */
export function aggregateFiscalYears(quarters: QuarterWithMargins[]): FiscalYearRow[] {
  const rows = [...quarters].sort((a, b) => a.fiscalDate.localeCompare(b.fiscalDate));
  const groups: QuarterWithMargins[][] = [];

  const q4Indices = rows
    .map((r, i) => (r.fiscalQuarter === 4 ? i : -1))
    .filter((i) => i >= 3);
  if (q4Indices.length) {
    for (const end of q4Indices) {
      const g = rows.slice(end - 3, end + 1);
      const span = spanDays(g[0]!.fiscalDate, g[3]!.fiscalDate);
      if (span < 240 || span > 300) continue; // 组内断档，跳过该财年
      groups.push(g);
    }
  } else {
    for (let end = rows.length - 1; end >= 3; end -= 4) {
      const g = rows.slice(end - 3, end + 1);
      const span = spanDays(g[0]!.fiscalDate, g[3]!.fiscalDate);
      if (span < 240 || span > 300) break; // 断档：更早的组不再可靠
      groups.unshift(g);
    }
  }

  const out: FiscalYearRow[] = groups.map((g) => ({
    ...aggregateQuarterGroup(g),
    period: `FY${g[3]!.fiscalDate.slice(0, 4)}`,
  }));

  for (let i = 1; i < out.length; i++) {
    const curr = out[i]!;
    const prev = out[i - 1]!;
    curr.revenueYoY =
      curr.revenue != null && prev.revenue != null && prev.revenue !== 0
        ? curr.revenue / prev.revenue - 1
        : null;
    curr.epsYoY =
      curr.eps != null && prev.eps != null && prev.eps !== 0 ? curr.eps / prev.eps - 1 : null;
  }
  return out;
}
