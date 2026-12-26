/**
 * 行业财报聚合：中位数 + 覆盖率。
 */

import { prisma } from "@/lib/prisma";
import { createBoundedCache, estimateJsonBytes } from "@/lib/observability/boundedCache";
import type { GicsSector } from "@/lib/equity/gicsCatalog";
import { GICS_SECTOR_DEFS, getSectorDef } from "@/lib/equity/gicsCatalog";
import { getDailyCloseRowsDbOnly, getLatestClosesDbOnly } from "@/lib/equity/equityPriceStore";
import { computeTtm, type QuarterFundamentalRow } from "@/lib/equity/ttm";

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export type FundamentalPeriodType = "FY" | "Q";

export type SectorFundamentalsAgg = {
  sector: GicsSector;
  nameZh: string;
  /** 实际使用的口径：Q（最新季 YoY/利润率 + TTM PE）或 FY（年报，Q 无数据时的回退） */
  basis: FundamentalPeriodType;
  sampleCount: number;
  universeCount: number;
  coveragePct: number;
  period: string | null;
  previousPeriod: string | null;
  revenueYoYMedian: number | null;
  previousRevenueYoYMedian: number | null;
  epsYoYMedian: number | null;
  grossMarginMedian: number | null;
  opMarginMedian: number | null;
  peMedian: number | null;
  previousPeMedian: number | null;
  members: {
    symbol: string;
    revenueYoY: number | null;
    previousRevenueYoY: number | null;
    epsYoY: number | null;
    pe: number | null;
    previousPe: number | null;
    grossMargin: number | null;
    opMargin: number | null;
    period: string | null;
    previousPeriod: string | null;
  }[];
};

type MemberRow = SectorFundamentalsAgg["members"][number];

function dominantPeriod(values: (string | null)[]): string | null {
  const counts = new Map<string, number>();
  for (const value of values) {
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([periodA, countA], [periodB, countB]) => countB - countA || periodB.localeCompare(periodA))[0]?.[0] ?? null;
}

/** 当前已完成的自然季度；财报季中只聚合这一季已披露的公司。 */
export function latestCompletedQuarter(asOf = new Date()): string {
  const year = asOf.getUTCFullYear();
  const currentQuarter = Math.floor(asOf.getUTCMonth() / 3) + 1;
  return currentQuarter === 1 ? `${year - 1}Q4` : `${year}Q${currentQuarter - 1}`;
}

export function previousQuarter(period: string): string {
  const match = /^(\d{4})Q([1-4])$/.exec(period);
  if (!match) return period;
  const year = Number(match[1]);
  const quarter = Number(match[2]);
  return quarter === 1 ? `${year - 1}Q4` : `${year}Q${quarter - 1}`;
}

function finalizeAgg(
  sector: GicsSector,
  basis: FundamentalPeriodType,
  universeCount: number,
  members: MemberRow[],
): SectorFundamentalsAgg {
  const pick = (sel: (m: MemberRow) => number | null) =>
    median(members.map(sel).filter((v): v is number => v != null && Number.isFinite(v)));
  const def = getSectorDef(sector);
  return {
    sector,
    nameZh: def.nameZh,
    basis,
    sampleCount: members.length,
    universeCount,
    coveragePct: universeCount ? members.length / universeCount : 0,
    period: dominantPeriod(members.map((m) => m.period)),
    previousPeriod: dominantPeriod(members.map((m) => m.previousPeriod)),
    revenueYoYMedian: pick((m) => m.revenueYoY),
    previousRevenueYoYMedian: pick((m) => m.previousRevenueYoY),
    epsYoYMedian: pick((m) => m.epsYoY),
    grossMarginMedian: pick((m) => m.grossMargin),
    opMarginMedian: pick((m) => m.opMargin),
    peMedian: pick((m) => m.pe),
    previousPeMedian: pick((m) => m.previousPe),
    members: members.sort((a, b) => a.symbol.localeCompare(b.symbol)),
  };
}

/**
 * 行业基本面聚合。默认季度口径（Bloomberg 惯例）：最新季 YoY/利润率 + TTM PE
 * （现价×股本 / TTM 净利，价格只读库不触发回补）；该 sector 无任何季度快照时回退 FY。
 */
export async function aggregateSectorFundamentals(
  sector: GicsSector,
  periodType: FundamentalPeriodType = "Q",
): Promise<SectorFundamentalsAgg> {
  const securities = await prisma.equitySecurity.findMany({
    where: { gicsSector: sector },
    select: { symbol: true, marketCap: true },
  });
  const symbols = securities.map((s) => s.symbol);
  const universeCount = symbols.length;
  if (!symbols.length) return finalizeAgg(sector, periodType, 0, []);

  if (periodType === "Q") {
    const targetPeriod = latestCompletedQuarter();
    const priorPeriod = previousQuarter(targetPeriod);
    const snaps = await prisma.equityFundamentalSnapshot.findMany({
      where: {
        symbol: { in: symbols },
        periodType: "Q",
        // 550 天 ≈ 6 个财季窗口：足够 TTM，又剔除停更股
        asOf: { gte: new Date(Date.now() - 550 * 86_400_000) },
      },
      orderBy: { asOf: "asc" },
      select: {
        symbol: true,
        period: true,
        asOf: true,
        fiscalDate: true,
        firstReportedAt: true,
        revenue: true,
        revenueYoY: true,
        netIncome: true,
        eps: true,
        epsYoY: true,
        ocf: true,
        capex: true,
        dividendsPaid: true,
        buybackPaid: true,
        totalAssets: true,
        totalLiabilities: true,
        equity: true,
        longTermDebt: true,
        cash: true,
        sharesOutstanding: true,
        grossMargin: true,
        opMargin: true,
      },
    });

    if (snaps.length) {
      const rowsBySymbol = new Map<string, typeof snaps>();
      for (const s of snaps) {
        const arr = rowsBySymbol.get(s.symbol);
        if (arr) arr.push(s);
        else rowsBySymbol.set(s.symbol, [s]);
      }
      const previousAnchorBySymbol = new Map<string, Date>();
      for (const [symbol, rows] of rowsBySymbol) {
        if (!rows.some((row) => row.period === targetPeriod)) continue;
        const previous = rows.find((row) => row.period === priorPeriod);
        if (previous) previousAnchorBySymbol.set(symbol, previous.firstReportedAt ?? previous.fiscalDate ?? previous.asOf);
      }
      const previousAnchors = [...previousAnchorBySymbol.values()];
      const previousPriceRows = previousAnchors.length
        ? await getDailyCloseRowsDbOnly({
            symbols: [...previousAnchorBySymbol.keys()],
            from: new Date(Math.min(...previousAnchors.map((date) => date.getTime())) - 14 * 86_400_000),
            to: new Date(Math.max(...previousAnchors.map((date) => date.getTime()))),
          })
        : [];
      const previousCloses = new Map<string, number>();
      for (const row of previousPriceRows) {
        const anchor = previousAnchorBySymbol.get(row.symbol);
        if (anchor && row.date <= anchor && row.close > 0) previousCloses.set(row.symbol, row.close);
      }
      const closes = await getLatestClosesDbOnly([...rowsBySymbol.keys()]);
      const cachedMcap = new Map(securities.map((s) => [s.symbol, s.marketCap]));

      const members: MemberRow[] = [];
      for (const [sym, rows] of rowsBySymbol) {
        const latest = rows.find((row) => row.period === targetPeriod);
        if (!latest) continue;
        const previous = rows.find((row) => row.period === priorPeriod) ?? null;
        const throughTarget = rows.filter((row) => row.asOf <= latest.asOf);
        const ttmRows: QuarterFundamentalRow[] = throughTarget.map((r) => ({
          period: r.period,
          fiscalDate: (r.fiscalDate ?? r.asOf).toISOString().slice(0, 10),
          revenue: r.revenue,
          netIncome: r.netIncome,
          eps: r.eps,
          ocf: r.ocf,
          capex: r.capex,
          dividendsPaid: r.dividendsPaid,
          buybackPaid: r.buybackPaid,
          totalAssets: r.totalAssets,
          totalLiabilities: r.totalLiabilities,
          equity: r.equity,
          longTermDebt: r.longTermDebt,
          cash: r.cash,
          sharesOutstanding: r.sharesOutstanding,
        }));
        const ttm = computeTtm(ttmRows);
        const previousTtm = previous
          ? computeTtm(ttmRows.filter((_, index) => throughTarget[index]!.asOf <= previous.asOf))
          : null;
        const close = closes.get(sym) ?? null;
        const previousClose = previousCloses.get(sym) ?? null;
        const mcap =
          close != null && latest.sharesOutstanding != null && latest.sharesOutstanding > 0
            ? close * latest.sharesOutstanding
            : (cachedMcap.get(sym) ?? null);
        const previousMcap =
          previousClose != null && previous?.sharesOutstanding != null && previous.sharesOutstanding > 0
            ? previousClose * previous.sharesOutstanding
            : null;
        members.push({
          symbol: sym,
          revenueYoY: latest.revenueYoY,
          previousRevenueYoY: previous?.revenueYoY ?? null,
          epsYoY: latest.epsYoY,
          pe:
            mcap != null && ttm?.netIncome != null && ttm.netIncome > 0
              ? mcap / ttm.netIncome
              : null,
          previousPe:
            previousMcap != null && previousTtm?.netIncome != null && previousTtm.netIncome > 0
              ? previousMcap / previousTtm.netIncome
              : null,
          grossMargin: latest.grossMargin,
          opMargin: latest.opMargin,
          period: targetPeriod,
          previousPeriod: previous ? priorPeriod : null,
        });
      }
      return finalizeAgg(sector, "Q", universeCount, members);
    }
    // Q 无数据（如生产尚未跑季度同步）→ 回退 FY，保证表不空
  }

  const snaps = await prisma.equityFundamentalSnapshot.findMany({
    where: { symbol: { in: symbols }, periodType: "FY" },
    orderBy: [{ asOf: "desc" }],
    distinct: ["symbol"],
    select: {
      symbol: true,
      period: true,
      revenueYoY: true,
      epsYoY: true,
      pe: true,
      grossMargin: true,
      opMargin: true,
    },
  });
  const members: MemberRow[] = snaps.map((r) => ({
    symbol: r.symbol,
    revenueYoY: r.revenueYoY,
    previousRevenueYoY: null,
    epsYoY: r.epsYoY,
    pe: r.pe,
    previousPe: null,
    grossMargin: r.grossMargin,
    opMargin: r.opMargin,
    period: r.period,
    previousPeriod: null,
  }));
  return finalizeAgg(sector, "FY", universeCount, members);
}

const sectorFundamentalsOverviewCache = createBoundedCache<
  Omit<SectorFundamentalsAgg, "members">[]
>({
  name: "equity:fundamentals-overview",
  maxEntries: 4,
  ttlMs: 15 * 60_000,
  maxBytes: 2 * 1024 * 1024,
  sizeOf: estimateJsonBytes,
});

export function clearSectorFundamentalsOverviewCache(): void {
  sectorFundamentalsOverviewCache.clear();
}

export async function aggregateAllSectorFundamentals(): Promise<
  Omit<SectorFundamentalsAgg, "members">[]
> {
  const key = latestCompletedQuarter();
  return sectorFundamentalsOverviewCache.getOrCompute(key, async () => {
    const out: Omit<SectorFundamentalsAgg, "members">[] = [];
    // Production uses a deliberately small Prisma pool. Process two sectors at
    // a time so the overview is faster than fully sequential aggregation without
    // exhausting the pool with all 11 sectors at once.
    for (let index = 0; index < GICS_SECTOR_DEFS.length; index += 2) {
      const batch = await Promise.all(
        GICS_SECTOR_DEFS.slice(index, index + 2).map(async (def) => {
          const full = await aggregateSectorFundamentals(def.sector);
          const { members: _members, ...rest } = full;
          return rest;
        }),
      );
      out.push(...batch);
    }
    return out;
  });
}

export type PeerQuarterMedians = {
  sampleCount: number;
  revenueYoYMedian: number | null;
  grossMarginMedian: number | null;
  opMarginMedian: number | null;
  netMarginMedian: number | null;
};

/** 同侪（industry 成分）最新一季中位数，供个股基本面页横向对比 */
export async function aggregatePeerQuarterMedians(symbols: string[]): Promise<PeerQuarterMedians> {
  if (!symbols.length) {
    return {
      sampleCount: 0,
      revenueYoYMedian: null,
      grossMarginMedian: null,
      opMarginMedian: null,
      netMarginMedian: null,
    };
  }
  const rows = await prisma.equityFundamentalSnapshot.findMany({
    where: { symbol: { in: symbols }, periodType: "Q" },
    orderBy: [{ asOf: "desc" }],
    distinct: ["symbol"],
    select: {
      symbol: true,
      revenueYoY: true,
      grossMargin: true,
      opMargin: true,
      netIncome: true,
      revenue: true,
    },
  });

  const finite = (xs: (number | null)[]) =>
    xs.filter((v): v is number => v != null && Number.isFinite(v));

  return {
    sampleCount: rows.length,
    revenueYoYMedian: median(finite(rows.map((r) => r.revenueYoY))),
    grossMarginMedian: median(finite(rows.map((r) => r.grossMargin))),
    opMarginMedian: median(finite(rows.map((r) => r.opMargin))),
    netMarginMedian: median(
      finite(
        rows.map((r) =>
          r.netIncome != null && r.revenue != null && r.revenue !== 0
            ? r.netIncome / r.revenue
            : null,
        ),
      ),
    ),
  };
}
