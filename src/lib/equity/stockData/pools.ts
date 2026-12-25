/** 「股票数据」页的系统股票池：标普 500、公众流通市值前 3000 与 GICS 11 个一级行业（成分按市值降序） */

import { prisma } from "@/lib/prisma";
import { SP500_INDEX_CODE } from "@/lib/equity/equitySecurities";
import { TOP_UNIVERSE_INDEX_CODE } from "@/lib/equity/fundamentalsUniverse";
import { GICS_SECTOR_DEFS, isGicsSector } from "@/lib/equity/gicsCatalog";
import { GICS_SUB_INDUSTRIES, getIndustryByCode, lookupSubIndustry } from "@/lib/equity/gicsIndustryCatalog";
import { getIndustryNameZh, getSubIndustryNameZh } from "@/lib/equity/industryValuationCatalog";
import { getManagerPortfolio } from "@/lib/equity/institutional/query";
import { normalizeCik } from "@/lib/quant/thirteenF";

export type PoolSummary = { id: string; label: string; count: number };
export type PoolMember = { symbol: string; name: string };
export type PoolResult = { label?: string; members: PoolMember[] };

const SECTOR_PREFIX = "sector:";
const INDUSTRY_PREFIX = "industry:";
const SUB_INDUSTRY_PREFIX = "subindustry:";
const INSTITUTIONAL_13F_PREFIX = "13f:";

export function isInstitutionalPoolId(id: string): boolean {
  return id.startsWith(INSTITUTIONAL_13F_PREFIX);
}

export function isIndustryValuationPoolId(id: string): boolean {
  return id.startsWith(INDUSTRY_PREFIX) || id.startsWith(SUB_INDUSTRY_PREFIX);
}

async function latestIndexAsOf(indexCode: string) {
  return prisma.indexConstituent.findFirst({
    where: { indexCode },
    orderBy: { asOfDate: "desc" },
    select: { asOfDate: true },
  });
}

async function loadIndexMembers(indexCode: string): Promise<PoolMember[]> {
  const latest = await latestIndexAsOf(indexCode);
  if (!latest) return [];
  const members = await prisma.indexConstituent.findMany({
    where: { indexCode, asOfDate: latest.asOfDate },
    select: { symbol: true },
  });
  const secs = await prisma.equitySecurity.findMany({
    where: { symbol: { in: members.map((m) => m.symbol) } },
    select: { symbol: true, name: true, marketCap: true },
  });
  const bySymbol = new Map(secs.map((s) => [s.symbol, s]));
  return members
    .map((m) => ({
      symbol: m.symbol.replace(".", "-"),
      name: bySymbol.get(m.symbol)?.name ?? m.symbol,
      cap: bySymbol.get(m.symbol)?.marketCap ?? -1,
    }))
    .sort((a, b) => b.cap - a.cap || a.symbol.localeCompare(b.symbol))
    .map(({ symbol, name }) => ({ symbol, name }));
}

export async function listSystemPools(): Promise<PoolSummary[]> {
  const [spLatest, topLatest, sectorCounts] = await Promise.all([
    latestIndexAsOf(SP500_INDEX_CODE),
    latestIndexAsOf(TOP_UNIVERSE_INDEX_CODE),
    prisma.equitySecurity.groupBy({ by: ["gicsSector"], where: { gicsSector: { not: null } }, _count: { _all: true } }),
  ]);
  const [spCount, topCount] = await Promise.all([
    spLatest ? prisma.indexConstituent.count({ where: { indexCode: SP500_INDEX_CODE, asOfDate: spLatest.asOfDate } }) : 0,
    topLatest ? prisma.indexConstituent.count({ where: { indexCode: TOP_UNIVERSE_INDEX_CODE, asOfDate: topLatest.asOfDate } }) : 0,
  ]);
  const countBy = new Map(sectorCounts.map((r) => [r.gicsSector, r._count._all]));
  return [
    ...(spCount ? [{ id: "sp500", label: "标普 500", count: spCount }] : []),
    ...(topCount ? [{ id: "us-top3000", label: "美股公众流通市值前 3000", count: topCount }] : []),
    ...GICS_SECTOR_DEFS.map((d) => ({ id: `${SECTOR_PREFIX}${d.sector}`, label: `GICS · ${d.nameZh}`, count: countBy.get(d.sector) ?? 0 }))
      .filter((p) => p.count > 0),
  ];
}

export async function loadPoolWithMeta(id: string): Promise<PoolResult | null> {
  if (id === "sp500") return { label: "标普 500", members: await loadIndexMembers(SP500_INDEX_CODE) };
  if (id === "us-top3000") return { label: "美股公众流通市值前 3000", members: await loadIndexMembers(TOP_UNIVERSE_INDEX_CODE) };
  if (id.startsWith(SECTOR_PREFIX)) {
    const sector = id.slice(SECTOR_PREFIX.length);
    if (!isGicsSector(sector)) return null;
    const rows = await prisma.equitySecurity.findMany({
      where: { gicsSector: sector },
      orderBy: [{ marketCap: { sort: "desc", nulls: "last" } }, { symbol: "asc" }],
      select: { symbol: true, name: true },
    });
    const def = GICS_SECTOR_DEFS.find((d) => d.sector === sector);
    return {
      label: def ? `GICS · ${def.nameZh}` : sector,
      members: rows.map((r) => ({ symbol: r.symbol.replace(".", "-"), name: r.name })),
    };
  }
  if (id.startsWith(INDUSTRY_PREFIX)) {
    const code = id.slice(INDUSTRY_PREFIX.length).trim();
    const ind = /^\d{6}$/.test(code) ? getIndustryByCode(code) : null;
    if (!ind) return null;
    const rows = await prisma.equitySecurity.findMany({
      where: { gicsIndustryCode: ind.code },
      orderBy: [{ marketCap: { sort: "desc", nulls: "last" } }, { symbol: "asc" }],
      select: { symbol: true, name: true },
    });
    return {
      label: `GICS · ${getIndustryNameZh(ind.code, ind.nameEn)}`,
      members: rows.map((r) => ({ symbol: r.symbol.replace(".", "-"), name: r.name })),
    };
  }
  if (id.startsWith(SUB_INDUSTRY_PREFIX)) {
    const code = id.slice(SUB_INDUSTRY_PREFIX.length).trim();
    const sub = /^\d{8}$/.test(code) ? GICS_SUB_INDUSTRIES.find((s) => s.subIndustryCode === code) : null;
    if (!sub) return null;
    const rows = await prisma.equitySecurity.findMany({
      where: { gicsIndustryCode: sub.industryCode },
      orderBy: [{ marketCap: { sort: "desc", nulls: "last" } }, { symbol: "asc" }],
      select: { symbol: true, name: true, gicsSubIndustry: true },
    });
    const filtered = rows.filter((r) => r.gicsSubIndustry && lookupSubIndustry(r.gicsSubIndustry) === sub.subIndustryCode);
    return {
      label: `GICS · ${getSubIndustryNameZh(sub.subIndustryCode, sub.subIndustry)}`,
      members: filtered.map((r) => ({ symbol: r.symbol.replace(".", "-"), name: r.name })),
    };
  }
  if (id.startsWith(INSTITUTIONAL_13F_PREFIX)) {
    const cik = normalizeCik(id.slice(INSTITUTIONAL_13F_PREFIX.length));
    if (!cik) return null;
    const portfolio = await getManagerPortfolio(cik, {
      assetKind: "stock",
      offset: 0,
      limit: 50,
    });
    if (!portfolio) return null;
    const seen = new Set<string>();
    const members: PoolMember[] = [];
    for (const h of portfolio.holdings) {
      if (!h.symbol || h.value <= 0) continue;
      const sym = h.symbol.replace(".", "-").toUpperCase();
      if (seen.has(sym)) continue;
      seen.add(sym);
      members.push({ symbol: sym, name: h.name || sym });
      if (members.length >= 30) break;
    }
    const label = portfolio.manager.displayNameZh ?? portfolio.manager.canonicalName;
    return { label, members };
  }
  return null;
}

export async function loadPoolMembers(id: string): Promise<PoolMember[] | null> {
  const res = await loadPoolWithMeta(id);
  return res ? res.members : null;
}
