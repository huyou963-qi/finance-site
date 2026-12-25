import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { absoluteUrl } from "@/lib/seo/siteUrl";
import { day, MarketError } from "@/lib/market/schema";
import { filingIdentity, loadStockDisclosures, loadStockInsiderFilings, readReleaseAttachments, stockInsiderFilingCoverage } from "@/lib/equity/stockDisclosures";
import { getQuarterlyFundamentalsBatch, type QuarterSnapshotRow } from "@/lib/equity/equityFundamentalsStore";
import { loadManagementGuidance } from "@/lib/equity/managementGuidanceStore";
import { getIndicator } from "@/lib/equity/stockData/indicatorRegistry";
import { normalizeUsTicker } from "@/lib/equity/stockData/request";
import { quarterPositionFromDate, quarterStatementValues, resolveQuarterlyGrossMargin } from "@/lib/equity/stockData/resolve";
import { GICS_SECTOR_DEFS, GICS_SECTORS, normalizeGicsSector } from "@/lib/equity/gicsCatalog";
import {
  listIndustriesBySector,
  listSubIndustriesBySector,
  resolveGicsIndustryName,
  resolveGicsSubIndustryName,
} from "@/lib/equity/gicsIndustryCatalog";
import { searchCuratedEtfs, type CuratedEtfCategory } from "@/lib/equity/etfCatalog";
import {
  industryFinancialResponse,
  loadCustomBasketFinancials,
  loadIndustryFinancials,
} from "@/lib/equity/industryFinancialsStore";
import { FACTOR_DEFS, FACTOR_MAP } from "@/lib/quant/factorRegistry";
import { runScreenerQuery } from "@/lib/quant/screenerData";
import { validateScreenerConfig, type ScreenerConfig } from "@/lib/quant/screener";
import { loadOwnershipMonitor } from "@/lib/equity/ownershipMonitor";
import { computeTradeAccountHoldings, type EconomicTransaction } from "@/lib/equity/ownershipEngine";
import type { OwnershipCoverage } from "@/lib/equity/ownershipTypes";
import {
  getManagerPortfolio,
  getStockInstitutionalHolders,
  searchManagers,
} from "@/lib/equity/institutional/query";
import { normalizeCik } from "@/lib/quant/thirteenF";
import { loadStockContext } from "@/lib/equity/stockDetail";
import { loadStockOverview } from "@/lib/equity/stockOverview";

const symbolInput = z.string().trim().max(24).refine(value => normalizeUsTicker(value) !== null, "美股代码无效");
export const stockEvidence = z.object({ symbol: symbolInput }).strict();
export const insiderFilingInput = stockEvidence.extend({ limit: z.number().int().min(1).max(20).default(10) });
export const ownershipMonitorInput = stockEvidence.extend({
  asOf: day.optional(),
  from: day.optional().describe("默认截至日前 90 个自然日，最多回看 2 年。"),
  section: z.enum(["transactions", "plans"]).default("transactions"),
  offset: z.number().int().min(0).max(10_000).default(0),
  limit: z.number().int().min(1).max(30).default(15),
});
const maxQuarterHistoryDays = 15 * 366;
export const quarterlyFinancialsInput = stockEvidence.extend({
  startDate: day.describe("按实际财季末筛选，包含起始日期。"),
  endDate: day.describe("包含结束日期，区间最多 15 年。"),
  indicatorIds: z.array(z.string().min(1).max(80)).min(1).max(12)
    .describe("报表指标 ID，例如 fs.revenue、fs.netIncome、fs.costOfRevenue。"),
});
export const disclosureArchiveInput = stockEvidence.extend({
  accession: z.string().trim().regex(/^\d{10}-\d{2}-\d{6}$/).describe("从 get_stock_disclosures 获取的公告编号。"),
  filename: z.string().trim().min(1).max(256).optional().describe("从公告返回的附件名称取得。只有一个附件时可省略。"),
  offset: z.number().int().min(0).max(1_000_000).default(0).describe("下一页使用返回的 nextOffset，保持公告和附件不变。"),
  maxChars: z.number().int().min(1).max(12000).default(8000),
});

async function security(raw: string) {
  const symbol = normalizeUsTicker(raw)!;
  const row = await prisma.equitySecurity.findFirst({
    where: { symbol: { in: [symbol, symbol.replace("-", ".")] } },
    orderBy: { symbol: "asc" }, select: { symbol: true, cik: true },
  });
  if (!row) throw new MarketError("NOT_FOUND", "未在站内证券目录找到该标的，请先搜索证券");
  return row;
}

function safeFilingUrl(value: string | null) {
  return value?.startsWith("https://www.sec.gov/Archives/") ? value : null;
}

export function quarterlyStatementFields(ids: string[]) {
  return [...new Set(ids)].map(id => {
    const def = getIndicator(id);
    if (!def || def.source.kind !== "statement") {
      throw new MarketError("INVALID_INPUT", "仅支持股票财务报表指标，请先搜索股票指标");
    }
    return { id, label: def.label, unit: def.unit, line: def.source.line };
  });
}

export function quarterlyValues(quarter: QuarterSnapshotRow, fields: ReturnType<typeof quarterlyStatementFields>) {
  const values = quarterStatementValues(quarter, fields.map(field => field.line));
  const marginIndex = fields.findIndex(field => field.id === "fs.grossMargin");
  const margin = marginIndex >= 0 ? resolveQuarterlyGrossMargin(quarter) : null;
  if (marginIndex >= 0) values[marginIndex] = margin?.value ?? null;
  return { values, grossMarginSource: margin?.source ?? null };
}

export async function loadResearchQuarters(symbol: string, startDate: string, endDate: string) {
  const row = await security(symbol);
  const stored = await getQuarterlyFundamentalsBatch([row.symbol], { periodEndRange: { startDate, endDate } });
  return { symbol: row.symbol, quarters: stored.get(row.symbol) ?? [] };
}

export function prepareQuarterlyFinancials(input: z.output<typeof quarterlyFinancialsInput>) {
  const rangeDays = (Date.parse(input.endDate) - Date.parse(input.startDate)) / 86_400_000;
  if (rangeDays < 0 || rangeDays > maxQuarterHistoryDays) {
    throw new MarketError("INVALID_INPUT", "财季末日期区间必须按时间升序且不超过 15 年");
  }
  const fields = quarterlyStatementFields(input.indicatorIds);
  return {
    cost: 1 + Math.ceil((1 + rangeDays / 90) * fields.length / 10),
    run: async () => {
      const { startDate, endDate } = input;
      const { symbol, quarters: stored } = await loadResearchQuarters(input.symbol, startDate, endDate);
      const columns = fields.map(({ id, label, unit }) => ({ id, label, unit }));
      const quarters = stored.map(quarter => {
        const position = quarter.fiscalQuarter != null && quarter.fiscalQuarter >= 1 && quarter.fiscalQuarter <= 4
          ? quarterPositionFromDate(quarter) : null;
        const { values, grossMarginSource } = quarterlyValues(quarter, fields);
        return {
          periodEnd: quarter.fiscalDate, fiscalYear: position?.year ?? null, fiscalQuarter: position?.q ?? null,
          firstReportedAt: quarter.firstReportedAt,
          values: Object.fromEntries(columns.map(({ id }, i) => [id, values[i]])),
          ...(fields.some(field => field.id === "fs.grossMargin") ? { grossMarginSource } : {}),
          missingIndicatorIds: columns.filter((_, i) => values[i] === null).map(c => c.id),
        };
      });
      return {
        symbol, startDate, endDate, basis: "single_quarter", columns, quarters,
        coverage: { returnedQuarters: quarters.length, firstPeriodEnd: quarters[0]?.periodEnd ?? null, lastPeriodEnd: quarters.at(-1)?.periodEnd ?? null },
        valueNote: "pct 使用比例值，0.15 代表 15%；金额与股数使用未缩放原值。缺失值返回 null；区间仅返回已有财季，历史值可能包含后续修订。",
        ...(fields.some(field => field.id === "fs.grossMargin") ? {
          grossMarginNote: "优先使用已有毛利率。缺失时优先用同季毛利润除以营收，其次用同季营收减营业成本后除以营收。依据不足时返回空值。",
        } : {}),
        websiteUrl: absoluteUrl(`/equity/stocks/${encodeURIComponent(symbol)}`),
      };
    },
  };
}

export async function getStockDisclosureArchive(input: z.output<typeof disclosureArchiveInput>) {
  const row = await security(input.symbol);
  const filing = await prisma.secFiling.findFirst({
    where: { ...filingIdentity(row.symbol, row.cik), accession: input.accession },
    select: { accession: true, form: true, filedAt: true, reportPeriodEnd: true, url: true, items: true, earningsRelease: true },
  });
  if (!filing) throw new MarketError("NOT_FOUND", "未找到属于该证券的公告");
  const attachments = readReleaseAttachments(filing.earningsRelease);
  const info = {
    symbol: row.symbol, accession: filing.accession, form: filing.form,
    filedOn: filing.filedAt.toISOString().slice(0, 10),
    filingReportPeriodEnd: filing.reportPeriodEnd?.toISOString().slice(0, 10) ?? null,
    isEarnings: filing.items?.split(",").some(item => item.trim() === "2.02") ?? false,
    sourceUrl: safeFilingUrl(filing.url), attachments: attachments.map(attachment => ({
      filename: attachment.filename, sourceUrl: attachment.url, hasArchivedText: !!attachment.text.trim(),
    })),
    websiteUrl: absoluteUrl(`/equity/stocks/${encodeURIComponent(row.symbol)}`),
  };
  const attachment = input.filename ? attachments.find(item => item.filename === input.filename)
    : attachments.length === 1 ? attachments[0] : undefined;
  if (input.filename && !attachment) throw new MarketError("NOT_FOUND", "该公告没有此归档附件，请核对附件名称");
  if (!attachment || !attachment.text.trim()) {
    return { ...info, status: !attachment && attachments.length > 1 ? "select_attachment" : "archive_unavailable", nextOffset: null };
  }
  const chars = Array.from(attachment.text);
  if (input.offset > chars.length) throw new MarketError("INVALID_INPUT", "分页位置超出附件归档文字范围");
  const end = Math.min(input.offset + input.maxChars, chars.length);
  return {
    ...info, status: "ok", attachment: { filename: attachment.filename, sourceUrl: attachment.url },
    contentType: "text/plain", text: chars.slice(input.offset, end).join(""),
    offset: input.offset, nextOffset: end < chars.length ? end : null, archivedCharacters: chars.length,
    coverageNote: "返回站内已归档的附件文字，可能仅覆盖原公告的一部分。",
  };
}

export async function getStockDisclosures(symbol: string) {
  const row = await security(symbol);
  const data = await loadStockDisclosures(row.symbol, row.cik);
  return {
    symbol: row.symbol,
    announcements: data.announcements.map(item => ({
      accession: item.accession, form: item.form, date: item.date, isEarnings: item.isEarnings, sourceUrl: safeFilingUrl(item.url),
      attachments: item.attachments.slice(0, 3).map(a => ({
        label: a.filename, filename: a.filename, sourceUrl: a.url,
      })),
    })),
    latestFinancialFiling: data.financial ? {
      form: data.financial.form, date: data.financial.date, sourceUrl: safeFilingUrl(data.financial.url),
    } : null,
    websiteUrl: absoluteUrl(`/equity/stocks/${encodeURIComponent(row.symbol)}`),
  };
}

export async function getStockGuidance(symbol: string) {
  const row = await security(symbol);
  const data = await loadManagementGuidance(row.symbol, row.cik, { maxFilings: 24, includeDelivery: false });
  const ordered = [...data.series].sort((a, b) => b.latest.disclosedOn.localeCompare(a.latest.disclosedOn));
  return {
    symbol: row.symbol, asOf: data.asOf, coverage: data.coverage,
    truncated: data.coverage.truncated || ordered.length > 20,
    guidance: ordered.slice(0, 20).map(({ latest: g, change }) => ({
      metric: g.metric, basis: g.basis, target: g.target, value: g.value, status: g.status,
      guidanceAction: g.action ?? null, change,
      disclosedOn: g.disclosedOn, dateBasis: g.dateBasis, sourceUrl: safeFilingUrl(g.sourceUrl),
      evidence: g.evidence.slice(0, 500),
    })),
    websiteUrl: absoluteUrl(`/equity/stocks/${encodeURIComponent(row.symbol)}`),
  };
}

export async function getStockInsiderFilings(symbol: string, limit: number) {
  const row = await security(symbol);
  const result = await loadStockInsiderFilings(row.symbol, row.cik, limit);
  return {
    symbol: row.symbol, truncated: result.truncated,
    filings: result.filings.map(({ url, ...filing }) => ({ ...filing, sourceUrl: safeFilingUrl(url) })),
    coverageNote: "Form 4 及其修订的申报引用，申报本身不代表公开市场买卖。",
    websiteUrl: absoluteUrl("/equity/ownership"),
  };
}

function ownershipResultSummary(
  section: "transactions" | "plans",
  matchedCount: number,
  returnedCount: number,
  coverageStatus: "complete" | "incomplete" | "unknown",
  pendingCount = 0,
) {
  const subject = section === "plans" ? "10b5-1 计划" : "P/S 买卖交易";
  const coverageLabel = { complete: "同步覆盖满足请求区间", incomplete: "覆盖不完整", unknown: "覆盖未确认" }[coverageStatus];
  const result = matchedCount ? `检出 ${matchedCount} 条已核实${subject}，本页 ${returnedCount} 条` : `未检出已核实${subject}`;
  const pendingHint = section === "transactions" && pendingCount > 0 ? `（另有 ${pendingCount} 条待裁定 P/S 交易见 pendingTransactions）` : "";
  const caveat = coverageStatus !== "complete" ? "；当前结果仅反映站内已核实的记录" : "";
  return { coverageStatus, matchedCount, returnedCount, message: `${coverageLabel}，${result}${pendingHint}${caveat}。` };
}

type RangeAggBucket = {
  buyCount: number;
  buyShares: number | null;
  buyValueUsd: number;
  sellCount: number;
  sellShares: number | null;
  sellValueUsd: number;
  netBuyValueUsd: number;
  missingPriceCount: number;
};

function roundUsd(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundShares(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function aggregateRangeTrades(trades: readonly EconomicTransaction[], includeShares: boolean): RangeAggBucket {
  let buyCount = 0;
  let buyShares = 0;
  let buyValueUsd = 0;
  let sellCount = 0;
  let sellShares = 0;
  let sellValueUsd = 0;
  let missingPriceCount = 0;
  for (const t of trades) {
    const priced = t.pricePerShare != null && Number.isFinite(t.pricePerShare);
    const value = priced ? t.shares * t.pricePerShare! : 0;
    if (!priced) missingPriceCount++;
    if (t.transactionCode === "P" && t.acquiredDisposedCode === "A") {
      buyCount++;
      buyShares += t.adjustedShares;
      buyValueUsd += value;
    } else if (t.transactionCode === "S" && t.acquiredDisposedCode === "D") {
      sellCount++;
      sellShares += t.adjustedShares;
      sellValueUsd += value;
    }
  }
  const roundedBuy = roundUsd(buyValueUsd);
  const roundedSell = roundUsd(sellValueUsd);
  return {
    buyCount,
    buyShares: includeShares ? roundShares(buyShares) : null,
    buyValueUsd: roundedBuy,
    sellCount,
    sellShares: includeShares ? roundShares(sellShares) : null,
    sellValueUsd: roundedSell,
    netBuyValueUsd: roundUsd(roundedBuy - roundedSell),
    missingPriceCount,
  };
}

function quarterKeyOf(date: string): string {
  const month = Number(date.slice(5, 7));
  const q = Number.isFinite(month) && month >= 1 && month <= 12 ? Math.ceil(month / 3) : 1;
  return `${date.slice(0, 4)}-Q${q}`;
}

export function buildOwnershipRangeSummary(
  trades: readonly EconomicTransaction[],
  pendingCount: number,
  from: string,
  asOf: string,
) {
  const bySecMap = new Map<string, EconomicTransaction[]>();
  const byQuarterMap = new Map<string, EconomicTransaction[]>();
  const byPlanMap: Record<"yes" | "no" | "unknown", EconomicTransaction[]> = { yes: [], no: [], unknown: [] };
  for (const t of trades) {
    const secList = bySecMap.get(t.security) ?? [];
    secList.push(t);
    bySecMap.set(t.security, secList);
    const qKey = quarterKeyOf(t.transactionDate);
    const qList = byQuarterMap.get(qKey) ?? [];
    qList.push(t);
    byQuarterMap.set(qKey, qList);
    byPlanMap[t.planStatus].push(t);
  }
  const bySecurity = [...bySecMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([security, list]) => ({ security, ...aggregateRangeTrades(list, true) }));
  const singleClass = bySecurity.length <= 1;
  const totals = aggregateRangeTrades(trades, singleClass);
  const byQuarter = [...byQuarterMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([quarter, list]) => ({ quarter, ...aggregateRangeTrades(list, singleClass) }));
  return {
    from,
    asOf,
    confirmedCount: trades.length,
    pendingCount,
    distinctFilers: new Set(trades.map(t => t.owner)).size,
    ...totals,
    bySecurity,
    byPlanStatus: {
      yes: aggregateRangeTrades(byPlanMap.yes, singleClass),
      no: aggregateRangeTrades(byPlanMap.no, singleClass),
      unknown: aggregateRangeTrades(byPlanMap.unknown, singleClass),
    },
    byQuarter,
    note: "汇总请求区间内已核实 P/S 交易；股数统一至截至日拆股口径，金额按申报原价与原股数计算（缺价行不计入金额）。多证券类别时顶层与季度股数为 null，请以 bySecurity 区分。",
  };
}

function tradeSourceUrl(trade: EconomicTransaction): string | null {
  return /^\d+$/.test(trade.cik) && /^\d{10}-\d{2}-\d{6}$/.test(trade.accession)
    ? `https://www.sec.gov/Archives/edgar/data/${trade.cik.replace(/^0+/, "")}/${trade.accession.replace(/-/g, "")}/`
    : null;
}

function formatOwnershipTradeBase(trade: EconomicTransaction) {
  const coFilers = (trade.evidence?.owners ?? [])
    .slice(1)
    .map(o => o.name.trim())
    .filter(Boolean);
  const lineIndex = trade.lineIndex ?? Number(trade.id.split(":")[1] ?? 0);
  return {
    accession: trade.accession,
    lineIndex: Number.isFinite(lineIndex) ? lineIndex : 0,
    security: trade.security,
    filer: trade.filerName,
    officerTitle: trade.officerTitle?.trim() || null,
    isDirector: Boolean(trade.isDirector),
    isOfficer: Boolean(trade.isOfficer),
    isTenPercentOwner: Boolean(trade.isTenPercentOwner),
    ...(coFilers.length ? { coFilers } : {}),
    transactionDate: trade.transactionDate,
    filedOn: trade.filedAt,
    side: trade.transactionCode === "P" ? "buy" : "sell",
    transactionCode: trade.transactionCode,
    directOrIndirect: trade.evidence?.ownership ?? null,
    ownershipNature: trade.evidence?.nature?.trim() || null,
    reportedShares: trade.shares,
    adjustedShares: trade.adjustedShares,
    reportedPricePerShare: trade.pricePerShare,
    sharesOwnedAfter: trade.sharesOwnedAfter,
    planStatus: trade.planStatus,
    sourceUrl: tradeSourceUrl(trade),
  };
}

export function resolveDefaultOwnershipWindow(
  input: { asOf?: string; from?: string },
  today: string,
  coverage: OwnershipCoverage | null | undefined,
): { asOf: string; from: string } {
  let asOf = input.asOf ?? today;
  // 每日同步在 UTC 前一日晚间完成（北京时间次日 03:20）；未显式指定 asOf 且覆盖仅落后 ≤2 天时，
  // 对齐到最新已完成同步日 coverage.through，避免每天有 19 小时全站误报 coverageStatus="incomplete"。
  if (!input.asOf && coverage?.complete && coverage.through && coverage.through < today) {
    const lagDays = (Date.parse(today) - Date.parse(coverage.through)) / 86_400_000;
    if (lagDays > 0 && lagDays <= 2 && (!input.from || input.from <= coverage.through)) {
      asOf = coverage.through;
    }
  }
  const from = input.from ?? new Date(Date.parse(asOf) - 89 * 86_400_000).toISOString().slice(0, 10);
  return { asOf, from };
}

export function prepareOwnershipMonitor(input: z.output<typeof ownershipMonitorInput>) {
  const today = new Date().toISOString().slice(0, 10);
  const requestedAsOf = input.asOf ?? today;
  const requestedFrom = input.from ?? new Date(Date.parse(requestedAsOf) - 89 * 86_400_000).toISOString().slice(0, 10);
  const days = (Date.parse(requestedAsOf) - Date.parse(requestedFrom)) / 86_400_000;
  if (requestedAsOf > today || requestedFrom < "1990-01-01" || days < 0 || days > 2 * 366) {
    throw new MarketError("INVALID_INPUT", "请提供有效的历史查询区间，最多回看 2 年");
  }
  return { cost: 8 + Math.ceil(days / 90), run: async () => {
    const stock = await security(input.symbol);
    const metaRow = !input.asOf
      ? await prisma.equitySecurity.findUnique({ where: { symbol: stock.symbol }, select: { metadata: true } })
      : null;
    const storedCoverage = (metaRow?.metadata as { ownershipCoverage?: OwnershipCoverage } | null)?.ownershipCoverage;
    const { asOf, from } = resolveDefaultOwnershipWindow(input, today, storedCoverage);
    const [monitor, form4Coverage] = await Promise.all([
      loadOwnershipMonitor(stock.symbol, asOf, from),
      stockInsiderFilingCoverage(stock.symbol, stock.cik, from, asOf),
    ]);
    if (!monitor) throw new MarketError("NOT_FOUND", "站内未找到该标的");
    const coverage = monitor.coverage;
    const form4Gap = input.section === "transactions" && form4Coverage.readable < form4Coverage.indexed;
    const buySellTransactions = input.section === "transactions" ? monitor.transactions.filter(trade =>
      !trade.evidence?.derivative && (
        (trade.transactionCode === "P" && trade.acquiredDisposedCode === "A") ||
        (trade.transactionCode === "S" && trade.acquiredDisposedCode === "D")
      )) : [];
    const pendingTrades = buySellTransactions.some(trade => trade.status === "pending");
    const coverageStatus = monitor.truncated || form4Gap || pendingTrades ||
      (coverage && (!coverage.complete || coverage.since > from || coverage.through < asOf))
      ? "incomplete"
      : coverage ? "complete" : "unknown";
    const common = {
      symbol: monitor.symbol, name: monitor.name, asOf, from,
      coverage: monitor.coverage && {
        since: monitor.coverage.since, through: monitor.coverage.through, complete: monitor.coverage.complete,
        checkedAt: monitor.coverage.checkedAt,
      },
      truncated: monitor.truncated,
      form4Coverage: {
        ...form4Coverage,
        note: "按请求区间内的申报日期统计 Form 4/4-A；已结构化申报可能只含非 P/S 变动。计划另依据定期报告，申报数不代表交易或计划笔数。",
      },
      supply: monitor.supply.slice(0, 20).map(row => ({
        security: row.security, sells90: row.sells90, buys90: row.buys90, netSells90: row.netSells90,
        complete90: row.complete90, pending90: row.pending, pendingNonPs90: row.pendingNonPs90,
        floatShares: row.floatShares, floatDate: row.floatDate,
        netSellingToFloat90: row.supplyRatio90,
        sharesOutstanding: row.sharesOutstanding, sharesOutstandingDate: row.sharesOutstandingDate,
        netSellingToSharesOutstanding90: row.sharesOutstandingRatio90,
        sharesOutstandingNote: row.sharesOutstandingReason,
        sellingToAdv30: row.sellingAdv30, coverageNote: row.reason,
      })),
      supplyTruncated: monitor.supply.length > 20,
      coverageNote: "按截至日已披露资料及当前核实结果重建。P/S 可包括私下成交。floatShares 与 sharesOutstanding 为独立分母，互不替代；sharesOwnedAfter 与 tradePctOfAccountShares 仅反映该直接/间接账户维度。计划剩余量为有证据支持的条件性上限。",
      websiteUrl: absoluteUrl(`/equity/ownership?symbol=${encodeURIComponent(stock.symbol)}`),
    };
    const { offset, limit, section } = input;
    if (section === "plans") {
      const plans = monitor.plans.filter(plan => plan.verified && plan.rule10b51 === true &&
        (plan.filedAt >= from || plan.state === "可能执行中" || plan.state === "待执行窗口"))
        .sort((a, b) => b.filedAt.localeCompare(a.filedAt) || a.id.localeCompare(b.id));
      const page = plans.slice(offset, offset + limit);
      return { ...common, section, resultSummary: ownershipResultSummary(section, plans.length, page.length, coverageStatus), plans: page.map(plan => ({
        id: plan.id, owner: plan.ownerName, security: plan.security, status: plan.state,
        disclosedOn: plan.filedAt, adoptedOn: plan.adopted, start: plan.start, end: plan.end, terminatedOn: plan.terminated,
        maximumShares: plan.adjustedMaximum, linkedExecutedShares: plan.linkedExecuted,
        remainingUpperBoundShares: plan.remainingUpperBound, note: plan.calculationNote,
        sourceUrl: safeFilingUrl(plan.sourceUrl),
      })), nextOffset: plans.length > offset + limit ? offset + limit : null };
    }
    const trades = buySellTransactions.filter(trade => trade.status === "included")
      .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate) || b.filedAt.localeCompare(a.filedAt) || a.id.localeCompare(b.id));
    const pendingPsTrades = buySellTransactions.filter(trade => trade.status === "pending")
      .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate) || b.filedAt.localeCompare(a.filedAt) || a.id.localeCompare(b.id));
    const accountHoldings = computeTradeAccountHoldings(monitor.transactions);
    const page = trades.slice(offset, offset + limit);
    const rangeSummary = buildOwnershipRangeSummary(trades, pendingPsTrades.length, from, asOf);
    const pendingSample = pendingPsTrades.slice(0, 10);
    const pendingReasons: Record<string, number> = {};
    for (const t of pendingPsTrades) pendingReasons[t.reason] = (pendingReasons[t.reason] ?? 0) + 1;
    return {
      ...common,
      section,
      resultSummary: ownershipResultSummary(section, trades.length, page.length, coverageStatus, pendingPsTrades.length),
      rangeSummary,
      transactions: page.map(trade => {
        const holding = accountHoldings.get(trade.id);
        return {
          ...formatOwnershipTradeBase(trade),
          preTradeAccountShares: holding?.preTradeAccountShares ?? null,
          tradePctOfAccountShares: holding?.tradePctOfAccountShares ?? null,
        };
      }),
      ...(pendingPsTrades.length > 0 ? {
        pendingSummary: {
          count: pendingPsTrades.length,
          returnedCount: pendingSample.length,
          truncated: pendingPsTrades.length > pendingSample.length,
          reasons: pendingReasons,
          note: "以下为尚未自动裁定的 P/S 交易样本（不计入 supply 确认净卖出与 rangeSummary 已核实汇总）。",
        },
        pendingTransactions: pendingSample.map(trade => ({
          ...formatOwnershipTradeBase(trade),
          pendingReason: trade.reason,
        })),
      } : {}),
      nextOffset: trades.length > offset + limit ? offset + limit : null,
    };
  } };
}

const customBasketSchema = z.object({
  name: z.string().trim().min(1).max(64).describe("自定义篮子名称，如「美国住宅建筑商」。"),
  symbols: z.array(symbolInput).min(2).max(30).describe("成分美股代码列表（Pro 最多 30 只）。"),
  weighting: z.enum(["marketCap", "equal"]).default("marketCap").describe("成分权重：marketCap（当前市值加权，默认）或 equal（等权）。"),
}).strict();

const customBasketAdminSchema = z.object({
  name: z.string().trim().min(1).max(64),
  symbols: z.array(symbolInput).min(2),
  weighting: z.enum(["marketCap", "equal"]).default("marketCap"),
}).strict();

const industryComparisonBaseFields = {
  basis: z.enum(["Q", "TTM"]).default("TTM"),
  membership: z.enum(["current", "historical"]).default("current"),
  basketName: z.string().trim().min(1).max(64).optional().describe("当直接传 symbols 快捷字段时的篮子名称（默认 Custom Basket）。"),
  weighting: z.enum(["marketCap", "equal"]).default("marketCap").describe("直接传 symbols 时的权重口径。"),
};

export const industryComparison = z.object({
  ...industryComparisonBaseFields,
  etfs: z.array(z.enum(GICS_SECTOR_DEFS.map(row => row.etf))).min(1).max(3).optional()
    .describe("最多 3 只 SPDR 板块 ETF（如 XLY、XLRE）。可与 baskets/symbols 单独或组合使用。"),
  baskets: z.array(customBasketSchema).min(1).max(3).optional()
    .describe("最多 3 个自定义同业篮子（如美国住宅建筑商、AI 光模块），按市值加权或等权输出近 N 季整体营收增速、毛利率中位数、总经营现金流与总净债务。"),
  symbols: z.array(symbolInput).min(2).max(30).optional()
    .describe("快捷单篮子入口：直接传入股票列表（如 [\"DHI\",\"LEN\",\"PHM\",\"NVR\",\"TOL\"]）聚合该细分赛道财务。"),
  periods: z.number().int().min(1).max(12).default(4),
}).strict();

export const industryComparisonAdmin = z.object({
  ...industryComparisonBaseFields,
  etfs: z.array(z.enum(GICS_SECTOR_DEFS.map(row => row.etf))).min(1).optional(),
  baskets: z.array(customBasketAdminSchema).min(1).optional(),
  symbols: z.array(symbolInput).min(2).optional(),
  periods: z.number().int().min(1).max(40).default(12),
}).strict();

export type IndustryComparisonInput =
  | z.output<typeof industryComparison>
  | z.output<typeof industryComparisonAdmin>;

export function prepareCompareIndustries(input: IndustryComparisonInput) {
  const baskets = [
    ...(input.baskets ?? []),
    ...(input.symbols?.length ? [{ name: input.basketName ?? "Custom Basket", symbols: input.symbols, weighting: input.weighting }] : []),
  ];
  const etfs = [...new Set(input.etfs ?? [])];
  if (!etfs.length && !baskets.length) {
    throw new MarketError("INVALID_INPUT", "请至少提供 etfs、baskets 或 symbols 之一");
  }
  const cost = 4
    + etfs.length * (input.membership === "historical" ? 14 : 8)
    + baskets.reduce((sum, b) => sum + 4 + Math.ceil(b.symbols.length / 5), 0);

  return {
    cost,
    run: async ({ adminExempt = false }: { adminExempt?: boolean } = {}) => {
      if (!adminExempt) {
        if (etfs.length > 3) throw new MarketError("INVALID_INPUT", "Pro 用户单次最多比较 3 只板块 ETF");
        if (baskets.length > 3) throw new MarketError("INVALID_INPUT", "Pro 用户单次最多比较 3 个自定义篮子");
        if (baskets.some(b => b.symbols.length > 30)) throw new MarketError("INVALID_INPUT", "Pro 用户每个自定义篮子最多 30 只成分股");
        if (input.periods > 12) throw new MarketError("INVALID_INPUT", "Pro 用户最多返回 12 个季度");
      }
      const industries = [];
      const quartersFetch: 12 | 20 | 40 = input.periods <= 12 ? 12 : input.periods <= 20 ? 20 : 40;
      for (const etf of etfs) {
        const data = await loadIndustryFinancials({ etf, quarters: quartersFetch, membership: input.membership }, { bounded: true });
        const result = industryFinancialResponse(data)!;
        industries.push({
          etf: result.etf, name: result.nameZh, holdingsDate: result.holdingsDate, holdingsStale: result.holdingsStale,
          sourceUpdatedAt: result.sourceUpdatedAt,
          history: result.history.slice(-input.periods).map(row => row[input.basis]),
        });
      }
      const customBaskets = [];
      for (const basket of baskets) {
        const result = await loadCustomBasketFinancials({
          name: basket.name,
          symbols: basket.symbols,
          basis: input.basis,
          periods: input.periods,
          weighting: basket.weighting,
        }, { bounded: true });
        customBaskets.push(result);
      }
      return {
        industries,
        ...(customBaskets.length ? { customBaskets } : {}),
        financialBasis: input.basis,
        membership: input.membership,
        units: { monetary: "USD", marginsAndGrowth: "fraction", weightCoverage: "fraction" },
        websiteUrl: absoluteUrl("/equity/industries"),
      };
    },
  };
}

export async function compareIndustries(input: z.output<typeof industryComparison>) {
  return prepareCompareIndustries(input).run({ adminExempt: false });
}

export const SEARCH_SECURITIES_PRO_MAX_LIMIT = 30;
export const SCREENER_PRO_MAX_SECTORS = 4;
export const SCREENER_PRO_MAX_INDUSTRIES = 8;
export const SCREENER_PRO_MAX_SUB_INDUSTRIES = 12;
export const SCREENER_PRO_MAX_CONDITIONS = 5;
export const SCREENER_PRO_MAX_TOP_N = 30;

const searchSecuritiesBaseFields = {
  query: z.string().trim().min(1).max(100).optional()
    .describe("按代码、公司名或 ETF 名称/中英文别名搜索；若已指定 GICS 行业筛选或 assetType=etf 可省略。"),
  gicsSector: z.string().trim().min(1).max(64).optional()
    .describe("按 GICS 一级板块筛选（如 Consumer Discretionary、Real Estate）。"),
  gicsIndustry: z.string().trim().min(1).max(128).optional()
    .describe("按 GICS 二级行业筛选（如 Household Durables、Banks）。"),
  gicsSubIndustry: z.string().trim().min(1).max(128).optional()
    .describe("按 GICS 四级子行业筛选（如 Homebuilding、Semiconductors）。"),
  assetType: z.enum(["all", "equity", "etf"]).default("all")
    .describe("资产类别：all（默认，个股+精选 ETF）、equity（仅个股）、etf（仅宽基/板块/主题 ETF）。"),
};

export const searchSecuritiesInput = z.object({
  ...searchSecuritiesBaseFields,
  limit: z.number().int().min(1).max(SEARCH_SECURITIES_PRO_MAX_LIMIT).default(10),
}).strict();

export const searchSecuritiesAdminInput = z.object({
  ...searchSecuritiesBaseFields,
  limit: z.number().int().min(1).default(20),
}).strict();

export type SearchSecuritiesInput =
  | z.output<typeof searchSecuritiesInput>
  | z.output<typeof searchSecuritiesAdminInput>;

export type SearchSecurityRow = {
  symbol: string;
  name: string;
  assetType: "EQUITY" | "ETF";
  gicsSector: string | null;
  gicsIndustry: string | null;
  gicsSubIndustry: string | null;
  etfCategory?: CuratedEtfCategory;
};

export function prepareSearchSecurities(input: SearchSecuritiesInput) {
  const hasFilter = Boolean(
    input.query || input.gicsSector || input.gicsIndustry || input.gicsSubIndustry || input.assetType === "etf",
  );
  if (!hasFilter) {
    throw new MarketError("INVALID_INPUT", "请提供 query、GICS 板块/行业/子行业筛选条件，或设置 assetType='etf'");
  }
  const resolvedSector = input.gicsSector
    ? (normalizeGicsSector(input.gicsSector) ?? input.gicsSector.trim())
    : undefined;
  const resolvedIndustry = input.gicsIndustry
    ? (resolveGicsIndustryName(input.gicsIndustry) ?? input.gicsIndustry.trim())
    : undefined;
  const resolvedSubIndustry = input.gicsSubIndustry
    ? (resolveGicsSubIndustryName(input.gicsSubIndustry) ?? input.gicsSubIndustry.trim())
    : undefined;

  return {
    cost: 1,
    run: async ({ adminExempt = false }: { adminExempt?: boolean } = {}) => {
      if (!adminExempt && input.limit > SEARCH_SECURITIES_PRO_MAX_LIMIT) {
        throw new MarketError("INVALID_INPUT", `单次搜索最多返回 ${SEARCH_SECURITIES_PRO_MAX_LIMIT} 条结果`);
      }
      const effectiveLimit = adminExempt ? input.limit : Math.min(input.limit, SEARCH_SECURITIES_PRO_MAX_LIMIT);

      const etfMatches: SearchSecurityRow[] = input.assetType === "equity"
        ? []
        : searchCuratedEtfs({
            query: input.query,
            gicsSector: resolvedSector,
            gicsIndustry: resolvedIndustry,
            gicsSubIndustry: resolvedSubIndustry,
          }).map(etf => ({
            symbol: etf.symbol,
            name: etf.name,
            assetType: "ETF" as const,
            gicsSector: etf.gicsSector,
            gicsIndustry: etf.gicsIndustry,
            gicsSubIndustry: etf.gicsSubIndustry,
            etfCategory: etf.category,
          }));

      let equityMatches: SearchSecurityRow[] = [];
      let equityHasMore = false;
      if (input.assetType !== "etf") {
        const andClauses: Record<string, unknown>[] = [];
        if (input.query) {
          andClauses.push({
            OR: [
              { symbol: { startsWith: input.query.toUpperCase() } },
              { name: { contains: input.query, mode: "insensitive" } },
            ],
          });
        }
        if (resolvedSector) andClauses.push({ gicsSector: { equals: resolvedSector, mode: "insensitive" } });
        if (resolvedIndustry) andClauses.push({ gicsIndustry: { equals: resolvedIndustry, mode: "insensitive" } });
        if (resolvedSubIndustry) andClauses.push({ gicsSubIndustry: { equals: resolvedSubIndustry, mode: "insensitive" } });

        const rows = await prisma.equitySecurity.findMany({
          where: andClauses.length === 1 ? andClauses[0] : { AND: andClauses },
          orderBy: input.query
            ? { symbol: "asc" }
            : [{ marketCap: { sort: "desc", nulls: "last" } }, { symbol: "asc" }],
          take: effectiveLimit + 1,
          select: {
            symbol: true,
            name: true,
            gicsSector: true,
            gicsIndustry: true,
            gicsSubIndustry: true,
          },
        });
        equityHasMore = rows.length > effectiveLimit;
        equityMatches = rows.slice(0, effectiveLimit).map(row => ({
          symbol: row.symbol,
          name: row.name,
          assetType: "EQUITY" as const,
          gicsSector: row.gicsSector,
          gicsIndustry: row.gicsIndustry,
          gicsSubIndustry: row.gicsSubIndustry,
        }));
      }

      const qUpper = input.query?.trim().toUpperCase() ?? "";
      const seen = new Set<string>();
      const combined: SearchSecurityRow[] = [];
      const pushUnique = (row: SearchSecurityRow) => {
        const key = row.symbol.toUpperCase();
        if (seen.has(key)) return;
        seen.add(key);
        combined.push(row);
      };
      // 精确代码命中置顶（例如搜 "ITB" / "SPY" / "XLRE" 或 "DHI"）
      if (qUpper) {
        for (const row of etfMatches) if (row.symbol.toUpperCase() === qUpper) pushUnique(row);
        for (const row of equityMatches) if (row.symbol.toUpperCase() === qUpper) pushUnique(row);
      }
      // 按行业/子行业浏览时先列龙头个股再列对应主题 ETF；按关键词搜索时 ETF 与个股并列
      if (input.query) {
        for (const row of etfMatches) pushUnique(row);
        for (const row of equityMatches) pushUnique(row);
      } else {
        for (const row of equityMatches) pushUnique(row);
        for (const row of etfMatches) pushUnique(row);
      }

      const truncated = equityHasMore || combined.length > effectiveLimit;
      return {
        truncated,
        securities: combined.slice(0, effectiveLimit),
      };
    },
  };
}

export function listScreenerFactors() {
  const industriesBySector = Object.fromEntries(
    GICS_SECTORS.map(sector => [sector, listIndustriesBySector(sector).map(row => row.nameEn)]),
  );
  const subIndustriesBySector = Object.fromEntries(
    GICS_SECTORS.map(sector => [sector, listSubIndustriesBySector(sector).map(row => row.subIndustry)]),
  );
  return {
    factors: FACTOR_DEFS.map(({ key, nameZh, nameEn, category, higherIsBetter }) => ({
      key, name: nameZh, nameEn, category, higherIsBetter,
    })),
    sectors: GICS_SECTORS,
    industriesBySector,
    subIndustriesBySector,
  };
}

const screenerConditionSchema = z.object({
  factorKey: z.string().max(64),
  metric: z.enum(["value", "zscore", "sectorZscore", "percentile"]),
  op: z.enum(["gte", "lte", "between"]),
  bounds: z.object({ min: z.number().optional(), max: z.number().optional() }).strict(),
}).strict();

const screenStocksBaseFields = {
  date: day.optional().describe("未指定时使用站内最新选股截面；指定时取不晚于该日期的最近截面。"),
  minMarketCap: z.number().nonnegative().optional(),
  sortFactor: z.string().max(64).describe("从 list_screener_factors 取得；按因子的既有优先方向排序。"),
};

export const screenStocks = z.object({
  ...screenStocksBaseFields,
  sectors: z.array(z.enum(GICS_SECTORS)).max(SCREENER_PRO_MAX_SECTORS).optional(),
  gicsIndustries: z.array(z.string().trim().min(1).max(128)).max(SCREENER_PRO_MAX_INDUSTRIES).optional()
    .describe("按 GICS 二级行业筛选（如 Household Durables、Banks），可用 list_screener_factors 查看全量目录。"),
  gicsSubIndustries: z.array(z.string().trim().min(1).max(128)).max(SCREENER_PRO_MAX_SUB_INDUSTRIES).optional()
    .describe("按 GICS 四级子行业筛选（如 Homebuilding、Semiconductors），可用 list_screener_factors 查看全量目录。"),
  conditions: z.array(screenerConditionSchema).max(SCREENER_PRO_MAX_CONDITIONS).default([]),
  topN: z.number().int().min(1).max(SCREENER_PRO_MAX_TOP_N).default(10),
}).strict();

export const screenStocksAdmin = z.object({
  ...screenStocksBaseFields,
  sectors: z.array(z.enum(GICS_SECTORS)).optional(),
  gicsIndustries: z.array(z.string().trim().min(1).max(128)).optional()
    .describe("按 GICS 二级行业筛选（管理员不限数量）。"),
  gicsSubIndustries: z.array(z.string().trim().min(1).max(128)).optional()
    .describe("按 GICS 四级子行业筛选（管理员不限数量）。"),
  conditions: z.array(screenerConditionSchema).default([]),
  topN: z.number().int().min(1).optional().describe("可选返回条数上限；管理员省略时返回全部命中标的。"),
}).strict();

export type ScreenStocksInput = z.output<typeof screenStocks> | z.output<typeof screenStocksAdmin>;

export function prepareScreener(input: ScreenStocksInput) {
  const canonicalIndustries = input.gicsIndustries?.map(raw => {
    const resolved = resolveGicsIndustryName(raw);
    if (!resolved) throw new MarketError("INVALID_INPUT", `未知 GICS Industry：${raw}，请先调用 list_screener_factors 查看`);
    return resolved;
  });
  const canonicalSubIndustries = input.gicsSubIndustries?.map(raw => {
    const resolved = resolveGicsSubIndustryName(raw);
    if (!resolved) throw new MarketError("INVALID_INPUT", `未知 GICS Sub-Industry：${raw}，请先调用 list_screener_factors 查看`);
    return resolved;
  });

  const config: ScreenerConfig = {
    date: input.date,
    universe: {
      sectors: input.sectors,
      gicsIndustries: canonicalIndustries,
      gicsSubIndustries: canonicalSubIndustries,
      minMarketCap: input.minMarketCap,
    },
    conditions: input.conditions,
    ranking: { mode: "single", sortFactor: input.sortFactor, topN: input.topN ?? null },
  };
  if (!FACTOR_MAP.has(input.sortFactor)) throw new MarketError("INVALID_INPUT", "排序因子不存在，请先查看因子目录");
  try { validateScreenerConfig(config); } catch {
    throw new MarketError("INVALID_INPUT", "请核对因子、比较符和上下界");
  }
  return {
    cost: 8 + input.conditions.length,
    run: async ({ adminExempt = false }: { adminExempt?: boolean } = {}) => {
      if (!adminExempt) {
        if ((input.sectors?.length ?? 0) > SCREENER_PRO_MAX_SECTORS) {
          throw new MarketError("INVALID_INPUT", `单次筛选板块数不能超过 ${SCREENER_PRO_MAX_SECTORS} 个`);
        }
        if ((canonicalIndustries?.length ?? 0) > SCREENER_PRO_MAX_INDUSTRIES) {
          throw new MarketError("INVALID_INPUT", `单次筛选二级行业数不能超过 ${SCREENER_PRO_MAX_INDUSTRIES} 个`);
        }
        if ((canonicalSubIndustries?.length ?? 0) > SCREENER_PRO_MAX_SUB_INDUSTRIES) {
          throw new MarketError("INVALID_INPUT", `单次筛选子行业数不能超过 ${SCREENER_PRO_MAX_SUB_INDUSTRIES} 个`);
        }
        if (input.conditions.length > SCREENER_PRO_MAX_CONDITIONS) {
          throw new MarketError("INVALID_INPUT", `单次筛选条件数不能超过 ${SCREENER_PRO_MAX_CONDITIONS} 个`);
        }
        if (input.topN == null || input.topN > SCREENER_PRO_MAX_TOP_N) {
          throw new MarketError("INVALID_INPUT", `单次筛选最多返回 ${SCREENER_PRO_MAX_TOP_N} 条结果`);
        }
      }
      const data = await prisma.$transaction(async tx => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        if (adminExempt) {
          await tx.$executeRaw`SET LOCAL statement_timeout = '30000'`;
        } else {
          await tx.$executeRaw`SET LOCAL statement_timeout = '8000'`;
        }
        return runScreenerQuery(config, tx, adminExempt ? undefined : 100000);
      }, { maxWait: 2000, timeout: adminExempt ? 35_000 : 15_000 });
      return {
        date: data.date,
        rows: data.rows,
        stats: data.stats,
        coverageNote: "使用该期站内因子截面。行业与子行业分类为当前 GICS 口径，结果会报告缺失因子造成的剔除。",
        websiteUrl: absoluteUrl("/quant/screener"),
      };
    },
  };
}

// ---------- SEC Form 13F 机构持仓 ----------

const managerTypeEnum = z.enum([
  "passive", "active_long", "hedge_fund", "bank_wealth", "sovereign", "other",
]);

export const search13fManagersInput = z.object({
  query: z.string().trim().min(1).max(100).optional()
    .describe("机构中英文名、基金经理别名或 CIK，例如 巴菲特、段永平、Berkshire、0001067983。"),
  managerType: managerTypeEnum.optional().describe("按机构类型筛选。"),
  featuredOnly: z.boolean().default(false).describe("仅看精选/Top 100 机构。"),
  curatedOnly: z.boolean().default(false).describe("仅看编辑精选明星机构。"),
  sortBy: z.enum(["aum", "holdings", "filedAt", "featured"]).default("aum"),
  offset: z.number().int().min(0).max(5000).default(0),
  limit: z.number().int().min(1).max(25).default(15),
}).strict();

export function prepareSearch13fManagers(input: z.output<typeof search13fManagersInput>) {
  return {
    cost: 1,
    run: async () => {
      const data = await searchManagers({
        q: input.query,
        managerType: input.managerType,
        featuredOnly: input.featuredOnly,
        curatedOnly: input.curatedOnly,
        sortBy: input.sortBy,
        offset: input.offset,
        limit: input.limit,
      });
      const nextOffset = input.offset + data.items.length < data.total
        ? input.offset + data.items.length
        : null;
      return {
        total: data.total,
        offset: input.offset,
        limit: input.limit,
        nextOffset,
        availablePeriods: data.availablePeriods.slice(0, 16),
        managers: data.items.map((m) => ({
          cik: m.cik,
          canonicalName: m.canonicalName,
          displayNameZh: m.displayNameZh,
          displayNameEn: m.displayNameEn,
          managerType: m.managerType,
          isCurated: m.isCurated,
          isFeatured: m.isFeatured,
          leadManager: m.leadManager,
          groupKey: m.groupKey,
          relatedCiks: m.relatedCiks,
          latestPeriodEnd: m.latestPeriodEnd,
          latestFiledAt: m.latestFiledAt,
          latestTotalValue: m.latestTotalValue,
          latestHoldingsCount: m.latestHoldingsCount,
          websiteUrl: absoluteUrl(`/equity/institutions/${m.cik}`),
        })),
        websiteUrl: absoluteUrl("/equity/institutions"),
      };
    },
  };
}

export const get13fManagerPortfolioInput = z.object({
  cik: z.string().trim().min(1).max(20)
    .describe("SEC 10 位 CIK（可省略前导零），可先调用 search_13f_managers 获取。"),
  periodEnd: day.optional().describe("报告期末（YYYY-MM-DD，如 2026-06-30）；默认该机构最新有效报告期。"),
  asOf: day.optional().describe("严格 PIT 截止日（YYYY-MM-DD），仅纳入 filedAt <= asOf 的申报与修正。"),
  action: z.enum(["all", "new", "add", "unchanged", "trim", "sold", "reappeared"]).default("all"),
  assetKind: z.enum(["all", "stock", "option"]).default("all"),
  query: z.string().trim().min(1).max(80).optional().describe("按代码、发行人名称或 CUSIP 筛选组合持仓。"),
  symbols: z.array(z.string().trim().min(1).max(16)).min(1).max(50).optional()
    .describe("按美股/ETF 代码批量过滤该机构持仓（最多 50 只，如 [\"DHI\",\"LEN\",\"PHM\",\"TOL\"]），免去多次分页。"),
  offset: z.number().int().min(0).max(5000).default(0),
  limit: z.number().int().min(1).max(100).default(25),
}).strict();

export function prepareGet13fManagerPortfolio(input: z.output<typeof get13fManagerPortfolioInput>) {
  const cik = normalizeCik(input.cik);
  if (!cik) throw new MarketError("INVALID_INPUT", "CIK 格式无效，应为纯数字（例如 0001067983）");
  let normalizedSymbols: string[] | undefined;
  if (input.symbols?.length) {
    normalizedSymbols = [];
    for (const raw of input.symbols) {
      const sym = normalizeUsTicker(raw);
      if (!sym) throw new MarketError("INVALID_INPUT", `美股代码无效：${raw}`);
      normalizedSymbols.push(sym);
    }
  }
  return {
    cost: 2,
    run: async () => {
      const data = await getManagerPortfolio(cik, {
        periodEnd: input.periodEnd,
        asOf: input.asOf,
        action: input.action,
        assetKind: input.assetKind,
        q: input.query,
        symbols: normalizedSymbols,
        offset: input.offset,
        limit: input.limit,
      });
      if (!data) throw new MarketError("NOT_FOUND", "未找到该 CIK 的 13F 机构持仓记录，请先调用 search_13f_managers 确认");
      const nextOffset = input.offset + data.holdings.length < data.totalFiltered
        ? input.offset + data.holdings.length
        : null;
      return {
        manager: {
          cik: data.manager.cik,
          canonicalName: data.manager.canonicalName,
          displayNameZh: data.manager.displayNameZh,
          displayNameEn: data.manager.displayNameEn,
          managerType: data.manager.managerType,
          isCurated: data.manager.isCurated,
          isFeatured: data.manager.isFeatured,
          leadManager: data.manager.leadManager,
          groupKey: data.manager.groupKey,
          relatedManagers: data.manager.relatedManagers.map((rm) => ({
            ...rm,
            websiteUrl: absoluteUrl(`/equity/institutions/${rm.cik}`),
          })),
        },
        periodEnd: data.periodEnd,
        prevPeriodEnd: data.prevPeriodEnd,
        availablePeriods: data.availablePeriods.slice(0, 16),
        ...(data.anomalousPeriods.length ? { anomalousPeriods: data.anomalousPeriods.slice(0, 8) } : {}),
        filing: {
          ...data.filing,
          primaryDocUrl: safeFilingUrl(data.filing.primaryDocUrl) ?? data.filing.primaryDocUrl,
        },
        counts: data.counts,
        sectorBreakdown: data.sectorBreakdown.slice(0, 12),
        aumHistory: data.aumHistory.slice(-12),
        totalFiltered: data.totalFiltered,
        offset: input.offset,
        limit: input.limit,
        nextOffset,
        holdings: data.holdings,
        methodologyNote:
          "SEC Form 13F 仅覆盖美国 13(f) 证券多头与挂牌期权，不含空头、现金、非美股普通股与保密申请豁免项；RESTATEMENT 已彻底作废原报，NEW HOLDINGS 已追加合并；空解析/全表保密占位申报已打标隔离不参与环比；若缺少上一连续报告期则自动暂停环比（prevPeriodEnd=null）；环比股数已做拆股对齐；postPeriodReturn 为季末收盘至最新收盘参考涨跌幅，并非机构真实持仓成本盈亏。",
        websiteUrl: absoluteUrl(`/equity/institutions/${cik}`),
      };
    },
  };
}

export const getStock13fHoldersInput = stockEvidence.extend({
  periodEnd: day.optional().describe("报告期末（YYYY-MM-DD）；默认最新全市场覆盖充分的报告期。"),
  asOf: day.optional().describe("严格 PIT 截止日（YYYY-MM-DD）。"),
  view: z.enum(["top", "adds", "trims", "featured"]).default("top")
    .describe("排序视图：top 重仓机构 / adds 增持最多 / trims 减持最多 / featured 精选明星机构。"),
  activeOnly: z.boolean().default(false).describe("仅看主动管理机构（排除被动指数巨头）。"),
  offset: z.number().int().min(0).max(5000).default(0),
  limit: z.number().int().min(1).max(30).default(20),
});

export function prepareGetStock13fHolders(input: z.output<typeof getStock13fHoldersInput>) {
  const symbol = normalizeUsTicker(input.symbol)!;
  return {
    cost: 2,
    run: async () => {
      const data = await getStockInstitutionalHolders(symbol, {
        periodEnd: input.periodEnd,
        asOf: input.asOf,
        view: input.view,
        activeOnly: input.activeOnly,
        offset: input.offset,
        limit: input.limit,
      });
      if (!data) throw new MarketError("NOT_FOUND", "未在站内找到该标的的 13F 机构持仓记录");
      const nextOffset = input.offset + data.holders.length < data.totalFiltered
        ? input.offset + data.holders.length
        : null;
      return {
        symbol: data.symbol,
        name: data.name,
        periodEnd: data.periodEnd,
        prevPeriodEnd: data.prevPeriodEnd,
        availablePeriods: data.availablePeriods.slice(0, 16),
        coverageAdequate: data.summary.coverageAdequate,
        marketFilerCount: data.summary.marketFilerCount,
        summary: data.summary,
        activeSummary: data.activeSummary,
        history: data.history.slice(-12),
        totalFiltered: data.totalFiltered,
        offset: input.offset,
        limit: input.limit,
        nextOffset,
        holders: data.holders.map((h) => ({
          ...h,
          primaryDocUrl: safeFilingUrl(h.primaryDocUrl) ?? h.primaryDocUrl,
          managerUrl: absoluteUrl(`/equity/institutions/${h.filerCik}`),
        })),
        methodologyNote:
          "个股 13F 统计仅计普通股正股（排除 Put/Call 期权），与机构组合共用同一套 effectiveAccessions 语义（RESTATEMENT 作废原报，空解析/保密占位申报已隔离）。仅当机构在当期存在有效申报且持股为 0 时才标 sold，尚未同步当期的机构已自动排除出变动统计（见 unfiledPrevHolderCount）；上期缺失有效申报的机构标为 reappeared 且不计入 new/adds 或环比净变动。summary.matched* 与 activeSummary 均基于「当期与上期均有有效申报的同机构匹配样本」计算（在 coverageAdequate=false 早鸟期同样无偏），activeSummary.estimatedNetFlowUsd = 匹配主动机构净增减股数 × 报告期末收盘价。多类股流通股本按 sharesBasis（outstanding/diluted/basic/implied_market_cap）透明标明，history 附每期 marketFilerCount 供判断跨期可比性。",
        websiteUrl: absoluteUrl(`/equity/stocks/${encodeURIComponent(data.symbol)}`),
      };
    },
  };
}

export async function getStockOverviewForMcp(rawSymbol: string) {
  const row = await security(rawSymbol);
  const stock = await loadStockContext(row.symbol);
  if (!stock) throw new MarketError("NOT_FOUND", "未在站内证券目录找到该标的，请先搜索证券");
  const overview = await loadStockOverview(stock);
  return {
    ...overview,
    websiteUrl: absoluteUrl(`/equity/stocks/${encodeURIComponent(stock.symbol)}?tab=overview`),
  };
}
