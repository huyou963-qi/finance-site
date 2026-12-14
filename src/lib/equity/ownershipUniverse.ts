import { Prisma, type PrismaClient } from "@prisma/client";
import { SP500_INDEX_CODE } from "./equitySecurities";
import { TOP_UNIVERSE_INDEX_CODE } from "./fundamentalsUniverse";
import { loadFundamentalsCoverage } from "./fundamentalsCoverage";
import type { OwnershipCoverage } from "./ownershipTypes";

export type OwnershipUniverseName = "tracked" | "sp500" | "top3000" | "coverage";

export type OwnershipSecuritySeedRow = {
  symbol: string;
  cik: string | null;
  marketCap: number | null;
  metadata: unknown;
};

export type OwnershipCikGroup = {
  cik: string;
  primarySymbol: string;
  symbols: string[];
  marketCap: number | null;
  coverages: Map<string, OwnershipCoverage | null>;
};

export function padCik(cik: string): string {
  return cik.replace(/\D/g, "").padStart(10, "0");
}

export function shiftIsoDay(day: string, offsetDays: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

function readCoverage(metadata: unknown): OwnershipCoverage | null {
  if (!metadata || typeof metadata !== "object") return null;
  const cov = (metadata as { ownershipCoverage?: unknown }).ownershipCoverage;
  if (!cov || typeof cov !== "object") return null;
  const c = cov as Partial<OwnershipCoverage>;
  if (typeof c.since !== "string" || typeof c.through !== "string" || typeof c.complete !== "boolean") return null;
  return c as OwnershipCoverage;
}

/**
 * 按 10 位发行人 CIK 对证券去重分组：
 * - 同组内按市值降序、代码升序确定 `primarySymbol`（确保 GOOG/GOOGL、FOX/FOXA 等只拉一次 SEC）；
 * - 组间按最大市值降序、主代码升序排列（优先覆盖大中盘龙头如 RKT、TOL）。
 */
export function groupSecuritiesByCik(rows: readonly OwnershipSecuritySeedRow[]): OwnershipCikGroup[] {
  const map = new Map<string, { symbol: string; marketCap: number | null; coverage: OwnershipCoverage | null }[]>();
  for (const row of rows) {
    if (!row.cik) continue;
    const digits = row.cik.replace(/\D/g, "");
    if (!digits) continue;
    const cik = digits.padStart(10, "0");
    const list = map.get(cik) ?? [];
    list.push({ symbol: row.symbol.toUpperCase(), marketCap: row.marketCap, coverage: readCoverage(row.metadata) });
    map.set(cik, list);
  }
  const groups: OwnershipCikGroup[] = [];
  for (const [cik, members] of map) {
    members.sort((a, b) => {
      const ma = a.marketCap ?? -1;
      const mb = b.marketCap ?? -1;
      if (ma !== mb) return mb - ma;
      return a.symbol.localeCompare(b.symbol);
    });
    const dedupSymbols: string[] = [];
    const coverages = new Map<string, OwnershipCoverage | null>();
    let maxCap: number | null = null;
    for (const m of members) {
      if (!coverages.has(m.symbol)) dedupSymbols.push(m.symbol);
      coverages.set(m.symbol, m.coverage);
      if (m.marketCap != null && (maxCap == null || m.marketCap > maxCap)) maxCap = m.marketCap;
    }
    groups.push({
      cik,
      primarySymbol: dedupSymbols[0]!,
      symbols: dedupSymbols,
      marketCap: maxCap,
      coverages,
    });
  }
  return groups.sort((a, b) => {
    const ma = a.marketCap ?? -1;
    const mb = b.marketCap ?? -1;
    if (ma !== mb) return mb - ma;
    return a.primarySymbol.localeCompare(b.primarySymbol);
  });
}

/** 组内任一代码缺少完整覆盖，或覆盖起点晚于目标 `since`，即需回填。 */
export function needsOwnershipBackfill(group: OwnershipCikGroup, since: string): boolean {
  for (const symbol of group.symbols) {
    const cov = group.coverages.get(symbol);
    if (!cov || !cov.complete || cov.since > since) return true;
  }
  return false;
}

/** 组内任一已跟踪代码不完整，或 `through` 落后于日索引窗口起点前一日（存在日索引无法桥接的缺口），即需补齐。 */
export function needsDailyCatchup(group: OwnershipCikGroup, windowStart: string): boolean {
  const minContinuousThrough = shiftIsoDay(windowStart, -1);
  for (const symbol of group.symbols) {
    const cov = group.coverages.get(symbol);
    if (!cov) continue;
    if (!cov.complete || cov.through < minContinuousThrough) return true;
  }
  return false;
}

async function loadLatestIndexSymbols(db: PrismaClient, indexCode: string): Promise<string[]> {
  const head = await db.indexConstituent.findFirst({
    where: { indexCode },
    orderBy: { asOfDate: "desc" },
    select: { asOfDate: true },
  });
  if (!head) return [];
  const rows = await db.indexConstituent.findMany({
    where: { indexCode, asOfDate: head.asOfDate },
    select: { symbol: true },
  });
  return rows.map(r => r.symbol.toUpperCase());
}

/**
 * 加载持股监控同步宇宙并按 CIK 去重：
 * - `tracked`：库内已有 `ownershipCoverage` 的全部标的；
 * - `sp500`：最新 S&P 500 成分（无快照时回退 `gicsSector != null`）；
 * - `top3000`：最新 `US_TOP3000` ∪ 最新 S&P 500（无 `US_TOP3000` 快照时平滑回退 S&P 500 ∪ tracked）；
 * - `coverage`：基本面全覆盖宇宙（`loadFundamentalsCoverage`）∪ tracked。
 */
export async function loadOwnershipUniverseGroups(
  db: PrismaClient,
  universe: OwnershipUniverseName,
): Promise<OwnershipCikGroup[]> {
  if (universe === "tracked") {
    const rows = await db.equitySecurity.findMany({
      where: { cik: { not: null }, metadata: { path: ["ownershipCoverage"], not: Prisma.DbNull } },
      select: { symbol: true, cik: true, marketCap: true, metadata: true },
    });
    return groupSecuritiesByCik(rows);
  }

  let symbolSet: Set<string>;
  if (universe === "sp500") {
    const sp = await loadLatestIndexSymbols(db, SP500_INDEX_CODE);
    if (sp.length) {
      symbolSet = new Set(sp);
    } else {
      const fallback = await db.equitySecurity.findMany({
        where: { cik: { not: null }, gicsSector: { not: null } },
        select: { symbol: true },
      });
      symbolSet = new Set(fallback.map(r => r.symbol.toUpperCase()));
    }
  } else if (universe === "top3000") {
    const [top, sp] = await Promise.all([
      loadLatestIndexSymbols(db, TOP_UNIVERSE_INDEX_CODE),
      loadLatestIndexSymbols(db, SP500_INDEX_CODE),
    ]);
    symbolSet = new Set([...top, ...sp]);
    if (!top.length) {
      console.warn("[ownership] 未找到 US_TOP3000 成分快照，暂回退至 S&P 500 与已跟踪标的");
      const tracked = await db.equitySecurity.findMany({
        where: { cik: { not: null }, metadata: { path: ["ownershipCoverage"], not: Prisma.DbNull } },
        select: { symbol: true },
      });
      for (const t of tracked) symbolSet.add(t.symbol.toUpperCase());
    }
  } else {
    const [cov, tracked] = await Promise.all([
      loadFundamentalsCoverage(db),
      db.equitySecurity.findMany({
        where: { cik: { not: null }, metadata: { path: ["ownershipCoverage"], not: Prisma.DbNull } },
        select: { symbol: true },
      }),
    ]);
    symbolSet = new Set([...cov, ...tracked.map(r => r.symbol.toUpperCase())]);
  }

  if (!symbolSet.size) return [];
  const rows = await db.equitySecurity.findMany({
    where: { cik: { not: null }, symbol: { in: [...symbolSet] } },
    select: { symbol: true, cik: true, marketCap: true, metadata: true },
  });
  return groupSecuritiesByCik(rows);
}
