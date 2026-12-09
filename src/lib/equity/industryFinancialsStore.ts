import type { Prisma } from "@prisma/client";
import { createBoundedCache, estimateJsonBytes } from "@/lib/observability/boundedCache";
import { prisma } from "@/lib/prisma";
import { GICS_SECTOR_DEFS } from "./gicsCatalog";
import { latestCompletedQuarter } from "./fundamentalsAgg";
import { calendarQuarterLabel } from "./secFundamentals";
import { SEC_NPORT_HOLDINGS_SOURCE } from "./sectorEtfHoldings";
import { readStatementLines } from "./statementTemplate";
import { resolveQuarterlyGrossMargin } from "./stockData/resolve";
import {
  buildIndustryFinancialHistory, financialQuarterEnd, selectFinancialHoldingsDate, shiftFinancialQuarter,
  type FinancialBasis, type FinancialHistoryPoint, type FinancialUniverse, type MembershipBasis,
} from "./industryFinancials";

export type IndustryFinancialOptions = { etf: string; quarters: 12 | 20 | 40; membership: MembershipBasis };
const TTL_MS = 5 * 60_000;
const MAX_CACHE_BYTES = 16 * 1024 * 1024;
const MAX_SECURITIES = 1000;
const MAX_HOLDINGS = 600;
const iso = (date: Date) => date.toISOString().slice(0, 10);

async function readIndustryFinancials(options: IndustryFinancialOptions, db: Prisma.TransactionClient) {
  const def = GICS_SECTOR_DEFS.find(row => row.etf === options.etf)!;
  const now = new Date();
  const latestPeriod = latestCompletedQuarter(now);
  const periods = Array.from({ length: options.quarters }, (_, index) => shiftFinancialQuarter(latestPeriod, index - options.quarters + 1));
  const factPeriods = Array.from({ length: options.quarters + 7 }, (_, index) => shiftFinancialQuarter(latestPeriod, index - options.quarters - 6));
  const latestHolding = await db.sectorEtfHolding.findFirst({
    where: { etf: options.etf, asOfDate: { lte: now } }, orderBy: { asOfDate: "desc" }, select: { asOfDate: true },
  });
  const datesByPeriod = new Map<string, string>();
  if (options.membership === "historical") {
    const earliest = new Date(`${financialQuarterEnd(periods[0]!)}T00:00:00Z`);
    earliest.setUTCDate(earliest.getUTCDate() - 7);
    const dates = await db.sectorEtfHolding.groupBy({
      by: ["asOfDate"], where: { etf: options.etf, asOfDate: { gte: earliest, lte: new Date(`${financialQuarterEnd(latestPeriod)}T00:00:00Z`) } },
      orderBy: { asOfDate: "asc" }, take: 4001,
    });
    if (dates.length > 4000) throw new Error("持仓历史超出本页查询范围");
    for (const period of periods) {
      const date = selectFinancialHoldingsDate(dates.map(row => iso(row.asOfDate)), financialQuarterEnd(period));
      if (date) datesByPeriod.set(period, date);
    }
  }
  const requestedDates = [...new Set([
    ...(latestHolding ? [iso(latestHolding.asOfDate)] : []), ...datesByPeriod.values(),
  ])];
  const holdings = requestedDates.length ? await db.sectorEtfHolding.findMany({
    where: { etf: options.etf, asOfDate: { in: requestedDates.map(date => new Date(`${date}T00:00:00Z`)) }, weight: { gt: 0 } },
    select: { asOfDate: true, symbol: true, cusip: true, name: true, weight: true, source: true, holdingKey: true },
    orderBy: [{ asOfDate: "asc" }, { weight: "desc" }], take: requestedDates.length * MAX_HOLDINGS + 1,
  }) : [];
  const universes = new Map<string, FinancialUniverse>();
  for (const holding of holdings) {
    const date = iso(holding.asOfDate);
    if (!universes.has(date)) universes.set(date, { date, holdings: [] });
    const universe = universes.get(date)!;
    universe.holdings.push({ ...holding, equityHoldingKey: holding.source === SEC_NPORT_HOLDINGS_SOURCE ? holding.holdingKey : undefined });
    if (universe.holdings.length > MAX_HOLDINGS) throw new Error("ETF 成分超出本页查询范围");
  }
  if (holdings.length > requestedDates.length * MAX_HOLDINGS) throw new Error("ETF 成分超出本页查询范围");
  const symbols = [...new Set(holdings.flatMap(row => row.symbol ? [row.symbol] : []))];
  const cusips = [...new Set(holdings.flatMap(row => row.cusip ? [row.cusip] : []))];
  const securitySelect = { symbol: true, cik: true, cusip: true, name: true } as const;
  let securities = symbols.length || cusips.length ? await db.equitySecurity.findMany({
    where: { OR: [{ symbol: { in: symbols } }, { cusip: { in: cusips } }] }, select: securitySelect, take: MAX_SECURITIES + 1,
  }) : [];
  const ciks = [...new Set(securities.flatMap(row => row.cik ? [row.cik, row.cik.replace(/^0+/, ""), row.cik.padStart(10, "0")] : []))];
  if (ciks.length) {
    const aliases = await db.equitySecurity.findMany({ where: { cik: { in: ciks } }, select: securitySelect, take: MAX_SECURITIES + 1 });
    securities = [...new Map([...securities, ...aliases].map(row => [row.symbol, row])).values()];
  }
  if (securities.length > MAX_SECURITIES) throw new Error("ETF 公司数超出本页查询范围");
  const snapshots: Parameters<typeof buildIndustryFinancialHistory>[0]["snapshots"] = [];
  const annualSnapshots: NonNullable<Parameters<typeof buildIndustryFinancialHistory>[0]["annualSnapshots"]> = [];
  const annualStart = new Date(`${factPeriods[0]!.slice(0, 4)}-${String((Number(factPeriods[0]!.slice(-1)) - 1) * 3 + 1).padStart(2, "0")}-01T00:00:00Z`);
  const annualEnd = new Date(`${financialQuarterEnd(latestPeriod)}T00:00:00Z`);
  annualEnd.setUTCDate(annualEnd.getUTCDate() + 7); // 52/53周财年可在下一自然季首周结束。
  const maxAnnualRows = Math.ceil(factPeriods.length / 4) + 2;
  let sourceUpdatedAt: string | null = null;
  // 40 个代码一批，串行查询；不触发个股读取层的外部懒回补。
  for (let index = 0; index < securities.length; index += 40) {
    const batch = securities.slice(index, index + 40);
    const rows = await db.equityFundamentalSnapshot.findMany({
      where: { symbol: { in: batch.map(row => row.symbol) }, OR: [
        { periodType: "Q", period: { in: factPeriods } },
        { periodType: "FY12", asOf: { gte: annualStart, lte: annualEnd }, fiscalDate: { not: null } },
      ] },
      select: { symbol: true, period: true, periodType: true, fiscalDate: true, asOf: true, revenue: true, netIncome: true, ocf: true, capex: true, updatedAt: true },
      take: batch.length * (factPeriods.length + maxAnnualRows) + 1,
    });
    if (rows.length > batch.length * (factPeriods.length + maxAnnualRows)) throw new Error("季度/年报事实超出查询范围");
    for (const row of rows) {
      const updated = row.updatedAt.toISOString();
      if (!sourceUpdatedAt || updated > sourceUpdatedAt) sourceUpdatedAt = updated;
      if (row.periodType === "FY12") {
        const fiscalDate = iso(row.fiscalDate!); const period = calendarQuarterLabel(fiscalDate);
        if (factPeriods.includes(period)) annualSnapshots.push({ ...row, period, fiscalDate });
      } else snapshots.push({ ...row, fiscalDate: iso(row.fiscalDate ?? row.asOf) });
    }
  }
  const current = latestHolding ? universes.get(iso(latestHolding.asOfDate)) ?? null : null;
  const historical = new Map<string, FinancialUniverse>();
  for (const [period, date] of datesByPeriod) {
    const universe = universes.get(date);
    if (universe) historical.set(period, universe);
  }
  const history = buildIndustryFinancialHistory({ periods, membership: options.membership, current, historical, securities, snapshots, annualSnapshots });
  const batch = await db.equityDisclosureBatch.findFirst({
    where: { symbols: { isEmpty: true } }, orderBy: [{ startedAt: "desc" }],
    select: { status: true, throughDay: true, finishedAt: true, pending: true, failed: true, remaining: true, missingIndexes: true },
  });
  return {
    etf: def.etf, nameZh: def.nameZh, indexName: `${def.sector === "Information Technology" ? "Technology" : def.sector} Select Sector Index`,
    membership: options.membership, latestPeriod, holdingsDate: current?.date ?? null,
    holdingsStale: current ? Date.parse(iso(now)) - Date.parse(current.date) > 7 * 86_400_000 : false,
    sourceUpdatedAt, generatedAt: now.toISOString(), history,
    batch: batch ? { status: batch.status, through: iso(batch.throughDay), finishedAt: batch.finishedAt?.toISOString() ?? null,
      pending: batch.pending + batch.remaining, failed: batch.failed, missingIndexes: batch.missingIndexes.length } : null,
  };
}

type CachedHistory = Awaited<ReturnType<typeof readIndustryFinancials>>;
const cache = createBoundedCache<CachedHistory>({
  name: "equity:industry-financials",
  maxEntries: 11,
  ttlMs: TTL_MS,
  maxBytes: MAX_CACHE_BYTES,
  sizeOf: estimateJsonBytes,
});
const pending = new Map<string, Promise<CachedHistory>>();
let queue: Promise<unknown> = Promise.resolve();

/** 11 项 / 16 MiB 上限、5 分钟 TTL、同键合并、跨键串行，保护混部服务器。 */
export function loadIndustryFinancials(options: IndustryFinancialOptions, { bounded = false } = {}): Promise<CachedHistory> {
  const key = `${options.etf}:${options.quarters}:${options.membership}`;
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const running = pending.get(key);
  if (running) return running;
  const work = queue.catch(() => undefined).then(async () => {
    const value = bounded
      ? await prisma.$transaction(async tx => {
          await tx.$executeRaw`SET TRANSACTION READ ONLY`;
          await tx.$executeRaw`SET LOCAL statement_timeout = '8000'`;
          return readIndustryFinancials(options, tx);
        }, { maxWait: 2000, timeout: 15000 })
      : await readIndustryFinancials(options, prisma);
    cache.set(key, value);
    return value;
  });
  queue = work;
  pending.set(key, work);
  void work.finally(() => pending.delete(key)).catch(() => undefined);
  return work;
}

/** 网络只返回所选季度的公司列表，避免每个历史点重复携带公司明细。 */
export function industryFinancialResponse(data: CachedHistory, period?: string | null) {
  const selectedPeriod = period ?? data.latestPeriod;
  const selected = data.history.find(row => row.period === selectedPeriod);
  if (!selected) return null;
  const strip = (point: FinancialHistoryPoint["Q"]) => {
    const { members: _members, ...summary } = point;
    return summary;
  };
  return { ...data, selectedPeriod, selected,
    history: data.history.map(row => ({ period: row.period, Q: strip(row.Q), TTM: strip(row.TTM) })),
  };
}

export type IndustryFinancialResponse = NonNullable<ReturnType<typeof industryFinancialResponse>>;

export type CustomBasketOptions = {
  name: string;
  symbols: string[];
  basis: FinancialBasis;
  periods: number;
  weighting: "marketCap" | "equal";
};

function medianOf(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * 自定义同业篮子聚合财务（如「美国住宅建筑商」["DHI","LEN","PHM","NVR","TOL"]）：
 * 复用 buildIndustryFinancialHistory 输出近 N 季营收增速、净利率、OCF/CapEx/FCF，
 * 并补充毛利率中位数（兼容建筑商/重资产 XBRL 口径）与总净债务。
 */
export async function loadCustomBasketFinancials(
  options: CustomBasketOptions,
  { bounded = false }: { bounded?: boolean } = {},
) {
  const run = async (db: Prisma.TransactionClient) => {
    const now = new Date();
    const latestPeriod = latestCompletedQuarter(now);
    const periodCount = Math.max(1, options.periods);
    const periods = Array.from({ length: periodCount }, (_, idx) => shiftFinancialQuarter(latestPeriod, idx - periodCount + 1));
    const factPeriods = Array.from({ length: periodCount + 7 }, (_, idx) => shiftFinancialQuarter(latestPeriod, idx - periodCount - 6));

    const requestedSymbols = [...new Set(options.symbols.map(s => s.trim().toUpperCase()).filter(Boolean))];
    const lookupSymbols = [...new Set(requestedSymbols.flatMap(s => [s, s.replace("-", "."), s.replace(".", "-")]))];

    const securitySelect = { symbol: true, cik: true, cusip: true, name: true, marketCap: true } as const;
    let securities = await db.equitySecurity.findMany({
      where: { symbol: { in: lookupSymbols } },
      select: securitySelect,
    });
    const ciks = [...new Set(securities.flatMap(row => row.cik ? [row.cik, row.cik.replace(/^0+/, ""), row.cik.padStart(10, "0")] : []))];
    if (ciks.length) {
      const aliases = await db.equitySecurity.findMany({
        where: { cik: { in: ciks } },
        select: securitySelect,
      });
      securities = [...new Map([...securities, ...aliases].map(row => [row.symbol, row])).values()];
    }

    const secByNorm = new Map<string, (typeof securities)[number]>();
    for (const s of securities) {
      secByNorm.set(s.symbol.toUpperCase(), s);
      secByNorm.set(s.symbol.toUpperCase().replace(".", "-"), s);
    }

    const unresolvedSymbols: string[] = [];
    const matchedRows: { symbol: string; name: string; cusip: string | null; marketCap: number | null }[] = [];
    for (const sym of requestedSymbols) {
      const sec = secByNorm.get(sym);
      if (!sec) {
        unresolvedSymbols.push(sym);
        continue;
      }
      matchedRows.push({ symbol: sec.symbol, name: sec.name, cusip: sec.cusip, marketCap: sec.marketCap });
    }

    const capSum = matchedRows.reduce((sum, r) => sum + (r.marketCap != null && r.marketCap > 0 ? r.marketCap : 0), 0);
    const useMarketCap = options.weighting === "marketCap" && capSum > 0;
    const holdings = matchedRows.map(r => ({
      symbol: r.symbol,
      cusip: r.cusip,
      name: r.name,
      weight: useMarketCap
        ? (r.marketCap != null && r.marketCap > 0 ? r.marketCap / capSum : 0)
        : (matchedRows.length > 0 ? 1 / matchedRows.length : 0),
    }));
    const current: FinancialUniverse = { date: iso(now), holdings };

    const snapshots: Parameters<typeof buildIndustryFinancialHistory>[0]["snapshots"] = [];
    const annualSnapshots: NonNullable<Parameters<typeof buildIndustryFinancialHistory>[0]["annualSnapshots"]> = [];
    const extraBySymbolPeriod = new Map<string, { grossMargin: number | null; netDebt: number | null }>();

    const annualStart = new Date(`${factPeriods[0]!.slice(0, 4)}-${String((Number(factPeriods[0]!.slice(-1)) - 1) * 3 + 1).padStart(2, "0")}-01T00:00:00Z`);
    const annualEnd = new Date(`${financialQuarterEnd(latestPeriod)}T00:00:00Z`);
    annualEnd.setUTCDate(annualEnd.getUTCDate() + 7);

    let sourceUpdatedAt: string | null = null;
    for (let idx = 0; idx < securities.length; idx += 40) {
      const batch = securities.slice(idx, idx + 40);
      const rows = await db.equityFundamentalSnapshot.findMany({
        where: {
          symbol: { in: batch.map(r => r.symbol) },
          OR: [
            { periodType: "Q", period: { in: factPeriods } },
            { periodType: "FY12", asOf: { gte: annualStart, lte: annualEnd }, fiscalDate: { not: null } },
          ],
        },
        select: {
          symbol: true, period: true, periodType: true, fiscalDate: true, asOf: true,
          revenue: true, grossMargin: true, netIncome: true, ocf: true, capex: true,
          cash: true, longTermDebt: true, lines: true, updatedAt: true,
        },
      });
      for (const row of rows) {
        const updated = row.updatedAt.toISOString();
        if (!sourceUpdatedAt || updated > sourceUpdatedAt) sourceUpdatedAt = updated;
        if (row.periodType === "FY12") {
          const fiscalDate = iso(row.fiscalDate!);
          const period = calendarQuarterLabel(fiscalDate);
          if (factPeriods.includes(period)) annualSnapshots.push({ ...row, period, fiscalDate });
        } else {
          const fiscalDate = iso(row.fiscalDate ?? row.asOf);
          snapshots.push({ ...row, fiscalDate });
          const parsedLines = readStatementLines(row.lines);
          const gm = resolveQuarterlyGrossMargin({
            revenue: row.revenue,
            grossMargin: row.grossMargin,
            lines: parsedLines,
          })?.value ?? null;
          const currentDebt = parsedLines.currentDebt ?? 0;
          const shortBorrowings = parsedLines.shortTermBorrowings ?? 0;
          const shortInv = parsedLines.shortTermInvestments ?? 0;
          const netDebt = row.longTermDebt != null && Number.isFinite(row.longTermDebt) && row.cash != null && Number.isFinite(row.cash)
            ? row.longTermDebt + currentDebt + shortBorrowings - row.cash - shortInv
            : null;
          extraBySymbolPeriod.set(`${row.symbol}|${row.period}`, { grossMargin: gm, netDebt });
        }
      }
    }

    const historyRaw = buildIndustryFinancialHistory({
      periods,
      membership: "current",
      current,
      historical: new Map(),
      securities,
      snapshots,
      annualSnapshots,
    });

    const latestView = historyRaw.at(-1)?.[options.basis];
    const history = historyRaw.map(point => {
      const view = point[options.basis];
      const { members: _members, ...summary } = view;
      const gmValues: number[] = [];
      let netDebtTotal = 0;
      let netDebtSamples = 0;
      for (const m of matchedRows) {
        if (options.basis === "Q") {
          const extra = extraBySymbolPeriod.get(`${m.symbol}|${point.period}`);
          if (extra?.grossMargin != null) gmValues.push(extra.grossMargin);
        } else {
          const qGms: number[] = [];
          for (let off = -3; off <= 0; off++) {
            const extra = extraBySymbolPeriod.get(`${m.symbol}|${shiftFinancialQuarter(point.period, off)}`);
            if (extra?.grossMargin != null) qGms.push(extra.grossMargin);
          }
          if (qGms.length === 4) gmValues.push(qGms.reduce((s, v) => s + v, 0) / 4);
        }
        const latestBal = extraBySymbolPeriod.get(`${m.symbol}|${point.period}`);
        if (latestBal?.netDebt != null) {
          netDebtTotal += latestBal.netDebt;
          netDebtSamples += 1;
        }
      }
      return {
        ...summary,
        grossMarginMedian: {
          value: medianOf(gmValues),
          sampleCount: gmValues.length,
          universeCount: matchedRows.length,
        },
        totalNetDebt: {
          value: netDebtSamples > 0 ? netDebtTotal : null,
          sampleCount: netDebtSamples,
          universeCount: matchedRows.length,
        },
      };
    });

    return {
      basketName: options.name,
      symbols: matchedRows.map(r => r.symbol),
      unresolvedSymbols,
      weighting: useMarketCap ? "marketCap" : "equal",
      weightingNote: options.weighting === "marketCap" && !useMarketCap
        ? "成分均缺少市值缓存，已回退等权"
        : undefined,
      sourceUpdatedAt,
      latestMembers: latestView?.members ?? [],
      history,
    };
  };

  return bounded
    ? prisma.$transaction(async tx => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        await tx.$executeRaw`SET LOCAL statement_timeout = '12000'`;
        return run(tx);
      }, { maxWait: 2000, timeout: 15_000 })
    : run(prisma);
}
