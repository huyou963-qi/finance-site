/**
 * 13F 机构持仓统一服务端查询层（Phase 2 API 与 Phase 3 Research MCP 共用）。
 *
 * 设计约束：
 * - 单一数据源：直接查询 mds.institutional_manager / institutional_filing / institutional_holding /
 *   sec_cusip_security，并复用既有 equity_security / equity_split / equity_daily_bar /
 *   equity_fundamental_snapshot，不建冗余派生宽表；
 * - 统一口径：所有组合与跨季调仓均通过 effectivePortfolio.ts 解析（正确处理 RESTATEMENT 与
 *   NEW HOLDINGS、拆股归一与官方 tableValueTotal 权重分母）；
 * - 有界缓存：使用全站规范 createBoundedCache 防止高并发或高基数参数打爆 2–3.4GB 生产机。
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createBoundedCache, estimateJsonBytes } from "@/lib/observability/boundedCache";
import { getCuratedEtf } from "@/lib/equity/etfCatalog";
import { getSectorDef, isGicsSector } from "@/lib/equity/gicsCatalog";
import { MIN_FILER_COVERAGE } from "@/lib/quant/fundingFactors";
import {
  normalizeCik,
  type AmendmentType,
  type PutCall,
} from "@/lib/quant/thirteenF";
import {
  diffPortfoliosQoQ,
  resolveEffectivePortfolio,
  selectEffectiveFilings,
  splitFactorBetweenPeriods,
  type EffectivePortfolio,
  type FilingHeaderInput,
  type HoldingItemInput,
  type PositionAction,
  type SplitEventInput,
} from "./effectivePortfolio";
import type { ManagerType } from "./featuredManagers";

const CACHE_TTL_MS = 15 * 60_000;

type ManagerMetadata = {
  leadManager?: string;
  groupKey?: string;
  groupLabelZh?: string;
  relatedCiks?: string[];
  historicalOnly?: boolean;
};

export type ManagerListItem = {
  cik: string;
  canonicalName: string;
  displayNameZh: string | null;
  displayNameEn: string | null;
  managerType: ManagerType | null;
  isCurated: boolean;
  isFeatured: boolean;
  featuredRank: number | null;
  city: string | null;
  stateOrCountry: string | null;
  latestPeriodEnd: string | null;
  latestFiledAt: string | null;
  latestTotalValue: number | null;
  latestHoldingsCount: number | null;
  leadManager: string | null;
  groupKey: string | null;
  groupLabelZh: string | null;
  relatedCiks: string[];
  topHoldings?: {
    cusip: string;
    symbol: string | null;
    name: string;
    weight: number | null;
    value: number;
  }[];
};

export type LatestFilingItem = {
  accession: string;
  filerCik: string;
  canonicalName: string;
  displayNameZh: string | null;
  displayNameEn: string | null;
  managerType: ManagerType | null;
  isCurated: boolean;
  isFeatured: boolean;
  periodEnd: string;
  filedAt: string;
  submissionType: string;
  isAmendment: boolean;
  amendmentType: AmendmentType | null;
  isConfidentialOmitted: boolean;
  tableEntryTotal: number | null;
  tableValueTotal: number | null;
  primaryDocUrl: string | null;
};

export type ManagerPortfolioHoldingView = {
  cusip: string;
  putCall: PutCall;
  symbol: string | null;
  name: string;
  titleOfClass: string | null;
  securityType: string | null;
  gicsSector: string | null;
  gicsSectorZh: string | null;
  action: PositionAction;
  shares: number;
  prevSharesAdjusted: number;
  splitFactorApplied: number;
  sharesDelta: number;
  sharesDeltaPct: number | null;
  value: number;
  prevValue: number;
  valueDelta: number;
  weight: number | null;
  prevWeight: number | null;
  weightDeltaPp: number | null;
  /** 季末收盘至最新收盘的区间涨跌幅（参考值，非机构真实成本盈亏） */
  postPeriodReturn: number | null;
  latestClose: number | null;
  fromAmendment: boolean;
  amendmentType: AmendmentType | null;
  filedAt: string | null;
};

export type ManagerPortfolioSnapshot = {
  manager: ManagerListItem & {
    relatedManagers: {
      cik: string;
      canonicalName: string;
      displayNameZh: string | null;
      displayNameEn: string | null;
      latestTotalValue: number | null;
    }[];
  };
  periodEnd: string;
  prevPeriodEnd: string | null;
  availablePeriods: string[];
  filing: {
    baseAccession: string | null;
    effectiveAccessions: string[];
    latestFiledAt: string | null;
    isConfidentialOmitted: boolean;
    hasAmendments: boolean;
    amendmentTypes: AmendmentType[];
    primaryDocUrl: string | null;
    totalValue: number;
    totalValueBasis: "official_summary" | "holdings_sum";
    holdingsValueSum: number;
    coverageRatio: number | null;
    officialEntryTotal: number | null;
    stockCount: number;
    optionCount: number;
    cr10: number | null;
  };
  counts: {
    newCount: number;
    addCount: number;
    unchangedCount: number;
    trimCount: number;
    soldCount: number;
  };
  sectorBreakdown: {
    key: string;
    labelZh: string;
    value: number;
    weight: number;
    count: number;
  }[];
  aumHistory: {
    periodEnd: string;
    filedAt: string;
    totalValue: number | null;
    entryTotal: number | null;
  }[];
  holdings: ManagerPortfolioHoldingView[];
};

export type ManagerHoldingHistoryPoint = {
  periodEnd: string;
  filedAt: string;
  sharesRaw: number;
  sharesAdjusted: number;
  value: number;
  weight: number | null;
  fromAmendment: boolean;
};

export type StockHolderItem = {
  filerCik: string;
  canonicalName: string;
  displayNameZh: string | null;
  displayNameEn: string | null;
  managerType: ManagerType | null;
  isCurated: boolean;
  isFeatured: boolean;
  shares: number;
  prevSharesAdjusted: number;
  sharesDelta: number;
  sharesDeltaPct: number | null;
  value: number;
  pctOfSharesOut: number | null;
  portfolioWeight: number | null;
  action: PositionAction;
  filedAt: string;
  fromAmendment: boolean;
  primaryDocUrl: string | null;
};

export type StockInstitutionsSnapshot = {
  symbol: string;
  name: string;
  periodEnd: string | null;
  prevPeriodEnd: string | null;
  availablePeriods: string[];
  summary: {
    totalShares: number;
    totalValue: number;
    sharesOutstanding: number | null;
    ownershipPct: number | null;
    holderCount: number;
    holderCountDelta: number | null;
    netSharesDelta: number | null;
    netSharesDeltaPct: number | null;
    hhi: number | null;
    optionHolderCount: number;
    marketFilerCount: number;
    coverageAdequate: boolean;
    coverageNote: string | null;
  };
  history: {
    periodEnd: string;
    holderCount: number;
    totalSharesAdjusted: number;
    totalValue: number;
    ownershipPct: number | null;
    hhi: number | null;
    coverageAdequate: boolean;
  }[];
  holders: StockHolderItem[];
};

export type ConsensusStockItem = {
  symbol: string;
  name: string;
  gicsSector: string | null;
  gicsSectorZh: string | null;
  holderCount: number;
  prevHolderCount: number;
  holderDelta: number;
  totalValue: number;
  valueDelta: number;
  newBuyers: number;
  addBuyers: number;
  trimSellers: number;
  exitedSellers: number;
};

export type QuarterlyConsensusResult = {
  periodEnd: string | null;
  prevPeriodEnd: string | null;
  availablePeriods: string[];
  scope: "active" | "featured" | "all";
  filerCount: number;
  prevFilerCount: number;
  hasPrevQuarter: boolean;
  topHeld: ConsensusStockItem[];
  topAdds: ConsensusStockItem[];
  topTrims: ConsensusStockItem[];
  topNewInitiations: ConsensusStockItem[];
  topExits: ConsensusStockItem[];
  sectorFlows: {
    sector: string;
    labelZh: string;
    value: number;
    weight: number;
    prevWeight: number | null;
    weightDeltaBp: number | null;
    valueDelta: number | null;
  }[];
};

const managerPortfolioCache = createBoundedCache<ManagerPortfolioSnapshot>({
  name: "equity:13f:manager-portfolio",
  maxEntries: 64,
  ttlMs: CACHE_TTL_MS,
  maxBytes: 24 * 1024 * 1024,
  sizeOf: estimateJsonBytes,
});

const stockHoldersCache = createBoundedCache<StockInstitutionsSnapshot>({
  name: "equity:13f:stock-holders",
  maxEntries: 64,
  ttlMs: CACHE_TTL_MS,
  maxBytes: 24 * 1024 * 1024,
  sizeOf: estimateJsonBytes,
});

const consensusCache = createBoundedCache<QuarterlyConsensusResult>({
  name: "equity:13f:quarterly-consensus",
  maxEntries: 24,
  ttlMs: 30 * 60_000,
  maxBytes: 12 * 1024 * 1024,
  sizeOf: estimateJsonBytes,
});

const periodCoverageCache = createBoundedCache<Map<string, number>>({
  name: "equity:13f:period-coverage",
  maxEntries: 4,
  ttlMs: 30 * 60_000,
});

function isoDate(d: Date | null | undefined): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

function mapManagerRow(m: {
  cik: string;
  canonicalName: string;
  displayNameZh: string | null;
  displayNameEn: string | null;
  managerType: string | null;
  isCurated: boolean;
  isFeatured: boolean;
  featuredRank: number | null;
  city: string | null;
  stateOrCountry: string | null;
  latestPeriodEnd: Date | null;
  latestFiledAt: Date | null;
  latestTotalValue: number | null;
  latestHoldingsCount: number | null;
  metadata: Prisma.JsonValue | null;
}): ManagerListItem {
  const meta = (m.metadata && typeof m.metadata === "object" && !Array.isArray(m.metadata)
    ? m.metadata
    : {}) as ManagerMetadata;
  return {
    cik: m.cik,
    canonicalName: m.canonicalName,
    displayNameZh: m.displayNameZh,
    displayNameEn: m.displayNameEn,
    managerType: (m.managerType as ManagerType | null) ?? null,
    isCurated: m.isCurated,
    isFeatured: m.isFeatured,
    featuredRank: m.featuredRank,
    city: m.city,
    stateOrCountry: m.stateOrCountry,
    latestPeriodEnd: isoDate(m.latestPeriodEnd),
    latestFiledAt: isoDate(m.latestFiledAt),
    latestTotalValue: m.latestTotalValue,
    latestHoldingsCount: m.latestHoldingsCount,
    leadManager: meta.leadManager ?? null,
    groupKey: meta.groupKey ?? null,
    groupLabelZh: meta.groupLabelZh ?? null,
    relatedCiks: Array.isArray(meta.relatedCiks) ? meta.relatedCiks : [],
  };
}

/** 获取各报告期全市场已加载持仓的机构数（用于覆盖度门槛校验） */
export async function getPeriodMarketFilerCounts(): Promise<Map<string, number>> {
  const cached = periodCoverageCache.get("all");
  if (cached) return cached;
  const rows = await prisma.$queryRaw<{ period_end: Date; n: bigint }[]>`
    SELECT period_end, COUNT(DISTINCT filer_cik) AS n
    FROM mds.institutional_filing
    WHERE submission_type IN ('13F-HR', '13F-HR/A') AND holdings_loaded = true
    GROUP BY period_end
    ORDER BY period_end DESC
  `;
  const map = new Map<string, number>();
  for (const r of rows) {
    map.set(r.period_end.toISOString().slice(0, 10), Number(r.n));
  }
  periodCoverageCache.set("all", map);
  return map;
}

/** 检索/列出 13F 机构（支持中英文名、别名、CIK、机构类型、精选筛选） */
export async function searchManagers(opts?: {
  q?: string;
  managerType?: string;
  featuredOnly?: boolean;
  curatedOnly?: boolean;
  sortBy?: "aum" | "holdings" | "filedAt" | "featured";
  includeTopHoldings?: boolean;
  offset?: number;
  limit?: number;
}): Promise<{ items: ManagerListItem[]; total: number; availablePeriods: string[] }> {
  const q = (opts?.q ?? "").trim();
  const limit = Math.max(1, Math.min(opts?.limit ?? 30, 100));
  const offset = Math.max(0, opts?.offset ?? 0);
  const managerType = opts?.managerType?.trim() || null;

  const conditions: Prisma.Sql[] = [];
  if (opts?.curatedOnly) {
    conditions.push(Prisma.sql`m."is_curated" = true`);
  } else if (opts?.featuredOnly) {
    conditions.push(Prisma.sql`m."is_featured" = true`);
  }
  if (managerType && managerType !== "all") {
    conditions.push(Prisma.sql`m."manager_type" = ${managerType}`);
  }
  if (q) {
    const like = `%${q.toLowerCase()}%`;
    const cikDigits = q.replace(/\D/g, "");
    if (cikDigits.length >= 4 && /^\d+$/.test(q)) {
      const padded = normalizeCik(cikDigits);
      conditions.push(
        Prisma.sql`(m."cik" = ${padded} OR m."cik" LIKE ${`%${cikDigits}%`} OR LOWER(m."canonical_name") LIKE ${like})`,
      );
    } else {
      conditions.push(Prisma.sql`(
        LOWER(m."canonical_name") LIKE ${like}
        OR LOWER(COALESCE(m."display_name_zh", '')) LIKE ${like}
        OR LOWER(COALESCE(m."display_name_en", '')) LIKE ${like}
        OR EXISTS (SELECT 1 FROM unnest(m."aliases") AS a WHERE LOWER(a) LIKE ${like})
      )`);
    }
  } else if (!opts?.curatedOnly) {
    // 无搜索词时默认过滤掉尚无任何 13F 申报快照的空主档
    conditions.push(Prisma.sql`m."latest_period_end" IS NOT NULL`);
  }

  const whereSql = conditions.length
    ? Prisma.sql`WHERE ${Prisma.join(conditions, " AND ")}`
    : Prisma.empty;

  let orderSql: Prisma.Sql;
  switch (opts?.sortBy) {
    case "holdings":
      orderSql = Prisma.sql`ORDER BY m."latest_holdings_count" DESC NULLS LAST, m."latest_total_value" DESC NULLS LAST, m."cik" ASC`;
      break;
    case "filedAt":
      orderSql = Prisma.sql`ORDER BY m."latest_filed_at" DESC NULLS LAST, m."latest_total_value" DESC NULLS LAST, m."cik" ASC`;
      break;
    case "featured":
      orderSql = Prisma.sql`ORDER BY m."is_curated" DESC, m."featured_rank" ASC NULLS LAST, m."latest_total_value" DESC NULLS LAST, m."cik" ASC`;
      break;
    case "aum":
    default:
      orderSql = Prisma.sql`ORDER BY m."latest_total_value" DESC NULLS LAST, m."is_curated" DESC, m."cik" ASC`;
      break;
  }

  const [countRows, rawItems, periodMap] = await Promise.all([
    prisma.$queryRaw<{ c: bigint }[]>`
      SELECT COUNT(*) AS c FROM "mds"."institutional_manager" m ${whereSql}
    `,
    prisma.$queryRaw<
      {
        cik: string;
        canonical_name: string;
        display_name_zh: string | null;
        display_name_en: string | null;
        manager_type: string | null;
        is_curated: boolean;
        is_featured: boolean;
        featured_rank: number | null;
        city: string | null;
        state_or_country: string | null;
        latest_period_end: Date | null;
        latest_filed_at: Date | null;
        latest_total_value: number | null;
        latest_holdings_count: number | null;
        metadata: Prisma.JsonValue | null;
      }[]
    >`
      SELECT
        m."cik", m."canonical_name", m."display_name_zh", m."display_name_en",
        m."manager_type", m."is_curated", m."is_featured", m."featured_rank",
        m."city", m."state_or_country", m."latest_period_end", m."latest_filed_at",
        m."latest_total_value", m."latest_holdings_count", m."metadata"
      FROM "mds"."institutional_manager" m
      ${whereSql}
      ${orderSql}
      LIMIT ${limit} OFFSET ${offset}
    `,
    getPeriodMarketFilerCounts(),
  ]);

  const items: ManagerListItem[] = rawItems.map((r) =>
    mapManagerRow({
      cik: r.cik,
      canonicalName: r.canonical_name,
      displayNameZh: r.display_name_zh,
      displayNameEn: r.display_name_en,
      managerType: r.manager_type,
      isCurated: r.is_curated,
      isFeatured: r.is_featured,
      featuredRank: r.featured_rank,
      city: r.city,
      stateOrCountry: r.state_or_country,
      latestPeriodEnd: r.latest_period_end,
      latestFiledAt: r.latest_filed_at,
      latestTotalValue: r.latest_total_value,
      latestHoldingsCount: r.latest_holdings_count,
      metadata: r.metadata,
    }),
  );

  // 为精选卡片批量附加前 3 大重仓股预览（上限 24 家，单次查询）
  if (opts?.includeTopHoldings && items.length > 0 && items.length <= 24) {
    const ciksWithPeriod = items.filter((it) => it.latestPeriodEnd).map((it) => it.cik);
    if (ciksWithPeriod.length) {
      const topRows = await prisma.$queryRaw<
        {
          filer_cik: string;
          cusip: string;
          symbol: string | null;
          value: number;
          name_of_issuer: string | null;
        }[]
      >`
        WITH latest_acc AS (
          SELECT DISTINCT ON (f.filer_cik)
            f.filer_cik, f.accession, f.period_end
          FROM mds.institutional_filing f
          INNER JOIN mds.institutional_manager m ON m.cik = f.filer_cik AND f.period_end = m.latest_period_end
          WHERE f.filer_cik = ANY(${ciksWithPeriod}::text[])
            AND f.submission_type IN ('13F-HR', '13F-HR/A')
            AND f.holdings_loaded = true
            AND COALESCE(f.amendment_type, '') <> 'NEW HOLDINGS'
          ORDER BY f.filer_cik, f.filed_at DESC, COALESCE(f.amendment_no, 0) DESC, f.accession DESC
        ),
        ranked AS (
          SELECT
            h.filer_cik, h.cusip, h.symbol, h.value,
            cs.name_of_issuer,
            ROW_NUMBER() OVER (PARTITION BY h.filer_cik ORDER BY h.value DESC) AS rn
          FROM mds.institutional_holding h
          INNER JOIN latest_acc la ON la.accession = h.accession
          LEFT JOIN mds.sec_cusip_security cs ON cs.cusip = h.cusip
          WHERE h.put_call = ''
        )
        SELECT filer_cik, cusip, symbol, value, name_of_issuer
        FROM ranked
        WHERE rn <= 3
        ORDER BY filer_cik, rn
      `;
      const byCik = new Map<string, typeof topRows>();
      for (const r of topRows) {
        const arr = byCik.get(r.filer_cik) ?? [];
        arr.push(r);
        byCik.set(r.filer_cik, arr);
      }
      for (const it of items) {
        const rows = byCik.get(it.cik) ?? [];
        const denom = it.latestTotalValue && it.latestTotalValue > 0 ? it.latestTotalValue : null;
        it.topHoldings = rows.map((r) => ({
          cusip: r.cusip,
          symbol: r.symbol,
          name: r.name_of_issuer || r.symbol || r.cusip,
          value: r.value,
          weight: denom ? r.value / denom : null,
        }));
      }
    }
  }

  return {
    items,
    total: Number(countRows[0]?.c ?? 0),
    availablePeriods: [...periodMap.keys()],
  };
}

/** 最新 13F 披露动态流（按 filedAt 降序） */
export async function listLatestFilings(opts?: {
  featuredOnly?: boolean;
  offset?: number;
  limit?: number;
}): Promise<{ items: LatestFilingItem[]; total: number }> {
  const limit = Math.max(1, Math.min(opts?.limit ?? 30, 100));
  const offset = Math.max(0, opts?.offset ?? 0);
  const featuredFilter = opts?.featuredOnly ? Prisma.sql`AND m."is_featured" = true` : Prisma.empty;

  const [countRows, rows] = await Promise.all([
    prisma.$queryRaw<{ c: bigint }[]>`
      SELECT COUNT(*) AS c
      FROM mds.institutional_filing f
      INNER JOIN mds.institutional_manager m ON m.cik = f.filer_cik
      WHERE f.submission_type IN ('13F-HR', '13F-HR/A')
        AND f.holdings_loaded = true
        ${featuredFilter}
    `,
    prisma.$queryRaw<
      {
        accession: string;
        filer_cik: string;
        canonical_name: string;
        display_name_zh: string | null;
        display_name_en: string | null;
        manager_type: string | null;
        is_curated: boolean;
        is_featured: boolean;
        period_end: Date;
        filed_at: Date;
        submission_type: string;
        is_amendment: boolean;
        amendment_type: string | null;
        is_confidential_omitted: boolean;
        table_entry_total: number | null;
        table_value_total: number | null;
        primary_doc_url: string | null;
      }[]
    >`
      SELECT
        f.accession, f.filer_cik, m.canonical_name, m.display_name_zh, m.display_name_en,
        m.manager_type, m.is_curated, m.is_featured, f.period_end, f.filed_at,
        f.submission_type, f.is_amendment, f.amendment_type, f.is_confidential_omitted,
        f.table_entry_total, f.table_value_total, f.primary_doc_url
      FROM mds.institutional_filing f
      INNER JOIN mds.institutional_manager m ON m.cik = f.filer_cik
      WHERE f.submission_type IN ('13F-HR', '13F-HR/A')
        AND f.holdings_loaded = true
        ${featuredFilter}
      ORDER BY f.filed_at DESC, f.table_value_total DESC NULLS LAST, f.accession DESC
      LIMIT ${limit} OFFSET ${offset}
    `,
  ]);

  return {
    total: Number(countRows[0]?.c ?? 0),
    items: rows.map((r) => ({
      accession: r.accession,
      filerCik: r.filer_cik,
      canonicalName: r.canonical_name,
      displayNameZh: r.display_name_zh,
      displayNameEn: r.display_name_en,
      managerType: (r.manager_type as ManagerType | null) ?? null,
      isCurated: r.is_curated,
      isFeatured: r.is_featured,
      periodEnd: r.period_end.toISOString().slice(0, 10),
      filedAt: r.filed_at.toISOString().slice(0, 10),
      submissionType: r.submission_type,
      isAmendment: r.is_amendment,
      amendmentType: (r.amendment_type as AmendmentType | null) ?? null,
      isConfidentialOmitted: r.is_confidential_omitted,
      tableEntryTotal: r.table_entry_total,
      tableValueTotal: r.table_value_total,
      primaryDocUrl: r.primary_doc_url,
    })),
  };
}

function toFilingHeader(f: {
  accession: string;
  filerCik: string;
  filerName: string;
  periodEnd: Date;
  filedAt: Date;
  submissionType: string;
  isAmendment: boolean;
  amendmentType: string | null;
  amendmentNo: number | null;
  isConfidentialOmitted: boolean;
  tableEntryTotal: number | null;
  tableValueTotal: number | null;
  primaryDocUrl: string | null;
}): FilingHeaderInput {
  return {
    accession: f.accession,
    filerCik: f.filerCik,
    filerName: f.filerName,
    periodEndIso: f.periodEnd.toISOString().slice(0, 10),
    filedAtIso: f.filedAt.toISOString().slice(0, 10),
    submissionType: f.submissionType,
    isAmendment: f.isAmendment,
    amendmentType: (f.amendmentType as AmendmentType | null) ?? null,
    amendmentNo: f.amendmentNo,
    isConfidentialOmitted: f.isConfidentialOmitted,
    tableEntryTotal: f.tableEntryTotal,
    tableValueTotal: f.tableValueTotal,
    primaryDocUrl: f.primaryDocUrl,
  };
}

async function computeManagerPortfolioSnapshot(
  cik: string,
  periodEndParam: string | null,
  asOf: string | null,
): Promise<ManagerPortfolioSnapshot | null> {
  const managerRow = await prisma.institutionalManager.findUnique({ where: { cik } });
  if (!managerRow) return null;
  const managerBase = mapManagerRow(managerRow);

  const [allFilings, relatedRows] = await Promise.all([
    prisma.institutionalFiling.findMany({
      where: {
        filerCik: cik,
        submissionType: { in: ["13F-HR", "13F-HR/A"] },
        ...(asOf ? { filedAt: { lte: new Date(`${asOf}T00:00:00.000Z`) } } : {}),
      },
      orderBy: [{ periodEnd: "desc" }, { filedAt: "desc" }],
    }),
    managerBase.relatedCiks.length
      ? prisma.institutionalManager.findMany({
          where: { cik: { in: managerBase.relatedCiks } },
          select: {
            cik: true,
            canonicalName: true,
            displayNameZh: true,
            displayNameEn: true,
            latestTotalValue: true,
          },
        })
      : Promise.resolve([]),
  ]);

  const byPeriod = new Map<string, typeof allFilings>();
  for (const f of allFilings) {
    const p = f.periodEnd.toISOString().slice(0, 10);
    const arr = byPeriod.get(p) ?? [];
    arr.push(f);
    byPeriod.set(p, arr);
  }

  // 有明细加载的报告期排在最前供选择
  const availablePeriods = [...byPeriod.entries()]
    .filter(([, fs]) => fs.some((f) => f.holdingsLoaded))
    .map(([p]) => p)
    .sort((a, b) => b.localeCompare(a));

  if (!availablePeriods.length) return null;

  const targetPeriod =
    periodEndParam && availablePeriods.includes(periodEndParam)
      ? periodEndParam
      : availablePeriods[0]!;
  const targetIdx = availablePeriods.indexOf(targetPeriod);
  const prevPeriod = targetIdx >= 0 && targetIdx + 1 < availablePeriods.length
    ? availablePeriods[targetIdx + 1]!
    : null;

  const curHeaders = (byPeriod.get(targetPeriod) ?? []).map(toFilingHeader);
  const prevHeaders = prevPeriod ? (byPeriod.get(prevPeriod) ?? []).map(toFilingHeader) : [];

  const curSel = selectEffectiveFilings(curHeaders, asOf ? { asOf } : undefined);
  const prevSel = prevPeriod ? selectEffectiveFilings(prevHeaders, asOf ? { asOf } : undefined) : null;

  const neededAccessions = [
    ...curSel.effectiveFilings.map((f) => f.accession),
    ...(prevSel?.effectiveFilings.map((f) => f.accession) ?? []),
  ];

  const rawHoldings = neededAccessions.length
    ? await prisma.institutionalHolding.findMany({
        where: { accession: { in: neededAccessions } },
        select: {
          accession: true,
          cusip: true,
          putCall: true,
          symbol: true,
          shares: true,
          value: true,
          filedAt: true,
        },
      })
    : [];

  const toItem = (h: (typeof rawHoldings)[number]): HoldingItemInput => ({
    accession: h.accession,
    cusip: h.cusip,
    putCall: (h.putCall as PutCall) || "",
    symbol: h.symbol,
    shares: h.shares,
    value: h.value,
    filedAtIso: h.filedAt.toISOString().slice(0, 10),
  });

  const holdingItems = rawHoldings.map(toItem);
  const curPort: EffectivePortfolio = resolveEffectivePortfolio(
    cik,
    targetPeriod,
    curHeaders,
    holdingItems,
    asOf ? { asOf } : undefined,
  );
  const prevPort: EffectivePortfolio | null = prevPeriod
    ? resolveEffectivePortfolio(
        cik,
        prevPeriod,
        prevHeaders,
        holdingItems,
        asOf ? { asOf } : undefined,
      )
    : null;

  const allCusips = [
    ...new Set([...curPort.holdings.map((h) => h.cusip), ...(prevPort?.holdings.map((h) => h.cusip) ?? [])]),
  ];
  const allSymbols = [
    ...new Set([
      ...curPort.holdings.map((h) => h.symbol).filter(Boolean),
      ...(prevPort?.holdings.map((h) => h.symbol).filter(Boolean) ?? []),
    ] as string[]),
  ];

  const [cusipRows, secRows, splitRows, barPerfRows] = await Promise.all([
    allCusips.length
      ? prisma.secCusipSecurity.findMany({
          where: { cusip: { in: allCusips } },
          select: { cusip: true, nameOfIssuer: true, titleOfClass: true, securityType: true },
        })
      : Promise.resolve([]),
    allSymbols.length
      ? prisma.equitySecurity.findMany({
          where: { symbol: { in: allSymbols } },
          select: { symbol: true, name: true, gicsSector: true },
        })
      : Promise.resolve([]),
    allSymbols.length && prevPeriod
      ? prisma.equitySplit.findMany({
          where: { symbol: { in: allSymbols } },
          orderBy: [{ symbol: "asc" }, { exDate: "asc" }],
          select: { symbol: true, exDate: true, ratio: true },
        })
      : Promise.resolve([]),
    // 批量查季末日与最新日的复权收盘价（单次 SQL，无循环查库）
    allSymbols.length
      ? prisma.$queryRaw<{ symbol: string; period_adj: number | null; latest_adj: number | null; latest_close: number | null }[]>`
          WITH target_syms AS (SELECT unnest(${allSymbols}::text[]) AS symbol),
          p_bar AS (
            SELECT DISTINCT ON (b.symbol) b.symbol, b.adj_close
            FROM mds.equity_daily_bar b
            INNER JOIN target_syms ts ON ts.symbol = b.symbol
            WHERE b.date <= ${new Date(`${targetPeriod}T00:00:00.000Z`)}::date
              AND b.date >= ${new Date(`${targetPeriod}T00:00:00.000Z`)}::date - INTERVAL '10 days'
            ORDER BY b.symbol, b.date DESC
          ),
          l_bar AS (
            SELECT DISTINCT ON (b.symbol) b.symbol, b.adj_close, b.close
            FROM mds.equity_daily_bar b
            INNER JOIN target_syms ts ON ts.symbol = b.symbol
            ORDER BY b.symbol, b.date DESC
          )
          SELECT ts.symbol, p_bar.adj_close AS period_adj, l_bar.adj_close AS latest_adj, l_bar.close AS latest_close
          FROM target_syms ts
          LEFT JOIN p_bar ON p_bar.symbol = ts.symbol
          LEFT JOIN l_bar ON l_bar.symbol = ts.symbol
        `
      : Promise.resolve([]),
  ]);

  const cusipMap = new Map(cusipRows.map((c) => [c.cusip, c]));
  const secMap = new Map(secRows.map((s) => [s.symbol, s]));
  const splitsBySymbol = new Map<string, SplitEventInput[]>();
  for (const s of splitRows) {
    const arr = splitsBySymbol.get(s.symbol) ?? [];
    arr.push({ exIso: s.exDate.toISOString().slice(0, 10), ratio: s.ratio });
    splitsBySymbol.set(s.symbol, arr);
  }
  const priceMap = new Map(barPerfRows.map((r) => [r.symbol, r]));

  const diff = diffPortfoliosQoQ(curPort, prevPort, splitsBySymbol);

  const holdings: ManagerPortfolioHoldingView[] = diff.rows.map((r) => {
    const cm = cusipMap.get(r.cusip);
    const sm = r.symbol ? secMap.get(r.symbol) : undefined;
    const etf = r.symbol ? getCuratedEtf(r.symbol) : undefined;
    const gicsSector = sm?.gicsSector ?? etf?.gicsSector ?? null;
    const gicsSectorZh = gicsSector && isGicsSector(gicsSector) ? (getSectorDef(gicsSector)?.nameZh ?? null) : null;
    const px = r.symbol ? priceMap.get(r.symbol) : undefined;
    const postPeriodReturn =
      px?.period_adj && px.period_adj > 0 && px.latest_adj && px.latest_adj > 0
        ? px.latest_adj / px.period_adj - 1
        : null;

    return {
      cusip: r.cusip,
      putCall: r.putCall,
      symbol: r.symbol,
      name: sm?.name ?? etf?.name ?? cm?.nameOfIssuer ?? r.symbol ?? r.cusip,
      titleOfClass: cm?.titleOfClass ?? null,
      securityType: etf ? "etf" : (cm?.securityType ?? null),
      gicsSector,
      gicsSectorZh,
      action: r.action,
      shares: r.shares,
      prevSharesAdjusted: r.prevSharesAdjusted,
      splitFactorApplied: r.splitFactorApplied,
      sharesDelta: r.sharesDelta,
      sharesDeltaPct: r.sharesDeltaPct,
      value: r.value,
      prevValue: r.prevValue,
      valueDelta: r.valueDelta,
      weight: r.weight,
      prevWeight: r.prevWeight,
      weightDeltaPp: r.weightDeltaPp,
      postPeriodReturn,
      latestClose: px?.latest_close ?? null,
      fromAmendment: r.fromAmendment,
      amendmentType: r.amendmentType,
      filedAt: r.filedAtIso,
    };
  });

  // 行业分布（仅计当期有效持仓正股，按 GICS 11 板块 + ETF + 其他/未分类聚合）
  const sectorAcc = new Map<string, { labelZh: string; value: number; count: number }>();
  for (const h of holdings) {
    if (h.value <= 0 || h.putCall !== "") continue;
    let key: string;
    let labelZh: string;
    if (h.gicsSector && h.gicsSectorZh) {
      key = h.gicsSector;
      labelZh = h.gicsSectorZh;
    } else if (h.securityType === "etf") {
      key = "ETF";
      labelZh = "ETF 基金";
    } else {
      key = "OTHER";
      labelZh = "其他/未分类";
    }
    const cur = sectorAcc.get(key) ?? { labelZh, value: 0, count: 0 };
    cur.value += h.value;
    cur.count += 1;
    sectorAcc.set(key, cur);
  }
  const stockValueSum = [...sectorAcc.values()].reduce((s, x) => s + x.value, 0);
  const sectorBreakdown = [...sectorAcc.entries()]
    .map(([key, v]) => ({
      key,
      labelZh: v.labelZh,
      value: v.value,
      weight: stockValueSum > 0 ? v.value / stockValueSum : 0,
      count: v.count,
    }))
    .sort((a, b) => b.value - a.value);

  // 历史总规模序列（直接由申报头计算，零持仓表扫描，最近 20 期升序）
  const aumHistory: ManagerPortfolioSnapshot["aumHistory"] = [];
  const allPeriodsAsc = [...byPeriod.keys()].sort((a, b) => a.localeCompare(b)).slice(-20);
  for (const p of allPeriodsAsc) {
    const sel = selectEffectiveFilings((byPeriod.get(p) ?? []).map(toFilingHeader), asOf ? { asOf } : undefined);
    if (!sel.latestFiledAtIso) continue;
    aumHistory.push({
      periodEnd: p,
      filedAt: sel.latestFiledAtIso,
      totalValue: sel.officialTotalValue,
      entryTotal: sel.officialEntryTotal,
    });
  }

  const amendmentTypes = [
    ...new Set(
      curPort.selection.effectiveFilings
        .filter((f) => f.isAmendment && f.amendmentType)
        .map((f) => f.amendmentType!),
    ),
  ];

  return {
    manager: {
      ...managerBase,
      relatedManagers: relatedRows,
    },
    periodEnd: targetPeriod,
    prevPeriodEnd: prevPeriod,
    availablePeriods,
    filing: {
      baseAccession: curPort.selection.baseFiling?.accession ?? null,
      effectiveAccessions: curPort.selection.effectiveFilings.map((f) => f.accession),
      latestFiledAt: curPort.selection.latestFiledAtIso,
      isConfidentialOmitted: curPort.selection.isConfidentialOmitted,
      hasAmendments: curPort.selection.effectiveFilings.some((f) => f.isAmendment),
      amendmentTypes,
      primaryDocUrl:
        curPort.selection.effectiveFilings[curPort.selection.effectiveFilings.length - 1]?.primaryDocUrl ??
        null,
      totalValue: curPort.totalValue,
      totalValueBasis: curPort.totalValueBasis,
      holdingsValueSum: curPort.holdingsValueSum,
      coverageRatio: curPort.coverageRatio,
      officialEntryTotal: curPort.selection.officialEntryTotal,
      stockCount: curPort.stockCount,
      optionCount: curPort.optionCount,
      cr10: curPort.cr10,
    },
    counts: diff.counts,
    sectorBreakdown,
    aumHistory,
    holdings,
  };
}

/** 读取单家机构持仓与调仓明细（支持缓存 + 筛选与分页） */
export async function getManagerPortfolio(
  cikRaw: string,
  opts?: {
    periodEnd?: string;
    asOf?: string;
    action?: "all" | PositionAction;
    assetKind?: "all" | "stock" | "option";
    q?: string;
    offset?: number;
    limit?: number;
  },
): Promise<(Omit<ManagerPortfolioSnapshot, "holdings"> & { holdings: ManagerPortfolioHoldingView[]; totalFiltered: number }) | null> {
  const cik = normalizeCik(cikRaw);
  if (!cik) return null;
  const periodKey = opts?.periodEnd?.trim() || "latest";
  const asOfKey = opts?.asOf?.trim() || "now";
  const cacheKey = `${cik}|${periodKey}|${asOfKey}`;

  let snap = managerPortfolioCache.get(cacheKey);
  if (!snap) {
    const computed = await computeManagerPortfolioSnapshot(
      cik,
      opts?.periodEnd?.trim() || null,
      opts?.asOf?.trim() || null,
    );
    if (!computed) return null;
    snap = computed;
    managerPortfolioCache.set(cacheKey, snap);
  }

  const action = opts?.action ?? "all";
  const assetKind = opts?.assetKind ?? "all";
  const q = (opts?.q ?? "").trim().toLowerCase();
  const offset = Math.max(0, opts?.offset ?? 0);
  const limit = Math.max(1, Math.min(opts?.limit ?? 100, 200));

  const filtered = snap.holdings.filter((h) => {
    if (action !== "all" && h.action !== action) return false;
    if (assetKind === "stock" && h.putCall !== "") return false;
    if (assetKind === "option" && h.putCall === "") return false;
    if (q) {
      const hit =
        (h.symbol && h.symbol.toLowerCase().includes(q)) ||
        h.name.toLowerCase().includes(q) ||
        h.cusip.toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });

  return {
    ...snap,
    totalFiltered: filtered.length,
    holdings: filtered.slice(offset, offset + limit),
  };
}

/** 单家机构对单只标的（CUSIP 或 symbol）的历史持仓趋势 */
export async function getManagerHoldingHistory(
  cikRaw: string,
  cusipOrSymbol: string,
  opts?: { putCall?: PutCall },
): Promise<{
  cik: string;
  cusip: string | null;
  symbol: string | null;
  putCall: PutCall;
  points: ManagerHoldingHistoryPoint[];
}> {
  const cik = normalizeCik(cikRaw);
  const putCall: PutCall = opts?.putCall ?? "";
  const raw = cusipOrSymbol.trim().toUpperCase();
  if (!cik || !raw) return { cik, cusip: null, symbol: null, putCall, points: [] };

  const isCusip = /^[0-9A-Z*@#]{9}$/.test(raw);
  const [filings, holdings] = await Promise.all([
    prisma.institutionalFiling.findMany({
      where: { filerCik: cik, submissionType: { in: ["13F-HR", "13F-HR/A"] } },
      orderBy: [{ periodEnd: "asc" }, { filedAt: "asc" }],
    }),
    prisma.institutionalHolding.findMany({
      where: {
        filerCik: cik,
        putCall,
        ...(isCusip ? { cusip: raw } : { symbol: raw }),
      },
      select: {
        accession: true,
        cusip: true,
        symbol: true,
        periodEnd: true,
        filedAt: true,
        shares: true,
        value: true,
      },
    }),
  ]);

  const resolvedSymbol = holdings.find((h) => h.symbol)?.symbol ?? (isCusip ? null : raw);
  const resolvedCusip = holdings[0]?.cusip ?? (isCusip ? raw : null);

  const splits = resolvedSymbol
    ? await prisma.equitySplit.findMany({
        where: { symbol: resolvedSymbol },
        orderBy: { exDate: "asc" },
        select: { exDate: true, ratio: true },
      })
    : [];
  const splitList: SplitEventInput[] = splits.map((s) => ({
    exIso: s.exDate.toISOString().slice(0, 10),
    ratio: s.ratio,
  }));

  const filingsByPeriod = new Map<string, FilingHeaderInput[]>();
  for (const f of filings) {
    const p = f.periodEnd.toISOString().slice(0, 10);
    const arr = filingsByPeriod.get(p) ?? [];
    arr.push(toFilingHeader(f));
    filingsByPeriod.set(p, arr);
  }
  const holdingByAcc = new Map<string, { shares: number; value: number }>();
  for (const h of holdings) {
    const prev = holdingByAcc.get(h.accession);
    if (!prev) holdingByAcc.set(h.accession, { shares: h.shares, value: h.value });
    else {
      prev.shares += h.shares;
      prev.value += h.value;
    }
  }

  const latestIso = "9999-12-31";
  const points: ManagerHoldingHistoryPoint[] = [];
  for (const [periodEnd, pFilings] of [...filingsByPeriod.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const sel = selectEffectiveFilings(pFilings);
    if (!sel.effectiveFilings.length || !sel.latestFiledAtIso) continue;
    let sharesRaw = 0;
    let value = 0;
    let fromAmendment = false;
    let matched = false;
    for (const f of sel.effectiveFilings) {
      const hit = holdingByAcc.get(f.accession);
      if (hit) {
        // 同 CUSIP 在基座与增补中若重复以较晚申报为准
        sharesRaw = hit.shares;
        value = hit.value;
        fromAmendment = f.isAmendment;
        matched = true;
      }
    }
    if (!matched) continue;
    const sf = splitFactorBetweenPeriods(splitList, periodEnd, latestIso);
    points.push({
      periodEnd,
      filedAt: sel.latestFiledAtIso,
      sharesRaw,
      sharesAdjusted: sharesRaw * sf,
      value,
      weight: sel.officialTotalValue && sel.officialTotalValue > 0 ? value / sel.officialTotalValue : null,
      fromAmendment,
    });
  }

  return { cik, cusip: resolvedCusip, symbol: resolvedSymbol, putCall, points };
}

async function resolveCanonicalSymbol(raw: string): Promise<{ symbol: string; name: string } | null> {
  const up = raw.trim().toUpperCase();
  const candidates = [...new Set([up, up.replace(".", "-"), up.replace("-", ".")])];
  const sec = await prisma.equitySecurity.findFirst({
    where: { symbol: { in: candidates } },
    orderBy: { symbol: "asc" },
    select: { symbol: true, name: true },
  });
  if (sec) return sec;
  for (const c of candidates) {
    const etf = getCuratedEtf(c);
    if (etf) return { symbol: etf.symbol, name: etf.name };
  }
  return null;
}

async function computeStockInstitutionsSnapshot(
  symbol: string,
  name: string,
  periodEndParam: string | null,
  asOf: string | null,
): Promise<StockInstitutionsSnapshot> {
  const [periodRows, periodCoverage, splits, latestFund] = await Promise.all([
    prisma.$queryRaw<{ period_end: Date }[]>`
      SELECT DISTINCT period_end
      FROM mds.institutional_holding
      WHERE symbol = ${symbol} AND put_call = ''
      ORDER BY period_end DESC
      LIMIT 20
    `,
    getPeriodMarketFilerCounts(),
    prisma.equitySplit.findMany({
      where: { symbol },
      orderBy: { exDate: "asc" },
      select: { exDate: true, ratio: true },
    }),
    prisma.equityFundamentalSnapshot.findFirst({
      where: { symbol, sharesOutstanding: { not: null } },
      orderBy: { asOf: "desc" },
      select: { sharesOutstanding: true },
    }),
  ]);

  const availablePeriods = periodRows.map((r) => r.period_end.toISOString().slice(0, 10));
  const sharesOutstanding = latestFund?.sharesOutstanding ?? null;
  const splitList: SplitEventInput[] = splits.map((s) => ({
    exIso: s.exDate.toISOString().slice(0, 10),
    ratio: s.ratio,
  }));

  if (!availablePeriods.length) {
    return {
      symbol,
      name,
      periodEnd: null,
      prevPeriodEnd: null,
      availablePeriods: [],
      summary: {
        totalShares: 0,
        totalValue: 0,
        sharesOutstanding,
        ownershipPct: null,
        holderCount: 0,
        holderCountDelta: null,
        netSharesDelta: null,
        netSharesDeltaPct: null,
        hhi: null,
        optionHolderCount: 0,
        marketFilerCount: 0,
        coverageAdequate: false,
        coverageNote: "站内暂未同步该标的的 13F 机构持仓记录",
      },
      history: [],
      holders: [],
    };
  }

  // 默认优先选最新「全市场覆盖达标」的报告期（避免披露季初期仅 6 家快轨入库时，个股页默认只显示 4 家机构）；
  // 早期快轨期仍保留在 availablePeriods 首位，用户可手动切换预览。
  const defaultPeriod =
    availablePeriods.find((p) => (periodCoverage.get(p) ?? 0) >= MIN_FILER_COVERAGE) ??
    availablePeriods[0]!;
  const targetPeriod =
    periodEndParam && availablePeriods.includes(periodEndParam)
      ? periodEndParam
      : defaultPeriod;
  const targetIdx = availablePeriods.indexOf(targetPeriod);
  const prevPeriod =
    targetIdx >= 0 && targetIdx + 1 < availablePeriods.length
      ? availablePeriods[targetIdx + 1]!
      : null;

  // 1) 历史季度汇总曲线（按各季每 filer 取最新有效正股行，拆股归一到现刻度）
  const historyRaw = await prisma.$queryRaw<
    { period_end: Date; filer_cik: string; shares: number; value: number }[]
  >`
    SELECT DISTINCT ON (h.period_end, h.filer_cik)
      h.period_end, h.filer_cik, h.shares, h.value
    FROM mds.institutional_holding h
    WHERE h.symbol = ${symbol}
      AND h.put_call = ''
      AND h.period_end = ANY(${availablePeriods.map((p) => new Date(`${p}T00:00:00.000Z`))}::date[])
      ${asOf ? Prisma.sql`AND h.filed_at <= ${new Date(`${asOf}T00:00:00.000Z`)}::date` : Prisma.empty}
    ORDER BY h.period_end DESC, h.filer_cik ASC, h.filed_at DESC, h.is_amendment DESC, h.accession DESC
  `;

  const histGrouped = new Map<string, { sharesList: number[]; totalShares: number; totalValue: number }>();
  for (const r of historyRaw) {
    const p = r.period_end.toISOString().slice(0, 10);
    const sf = splitFactorBetweenPeriods(splitList, p, "9999-12-31");
    const adj = r.shares * sf;
    const g = histGrouped.get(p) ?? { sharesList: [], totalShares: 0, totalValue: 0 };
    if (adj > 0) {
      g.sharesList.push(adj);
      g.totalShares += adj;
    }
    g.totalValue += r.value;
    histGrouped.set(p, g);
  }

  const history = [...availablePeriods]
    .reverse()
    .map((p) => {
      const g = histGrouped.get(p);
      const marketFilers = periodCoverage.get(p) ?? 0;
      const coverageAdequate = marketFilers >= MIN_FILER_COVERAGE;
      if (!g || g.sharesList.length === 0) {
        return {
          periodEnd: p,
          holderCount: 0,
          totalSharesAdjusted: 0,
          totalValue: 0,
          ownershipPct: null,
          hhi: null,
          coverageAdequate,
        };
      }
      g.sharesList.sort((a, b) => a - b);
      let hhi = 0;
      for (const s of g.sharesList) {
        const w = s / g.totalShares;
        hhi += w * w;
      }
      return {
        periodEnd: p,
        holderCount: g.sharesList.length,
        totalSharesAdjusted: g.totalShares,
        totalValue: g.totalValue,
        ownershipPct:
          coverageAdequate && sharesOutstanding && sharesOutstanding > 0
            ? g.totalShares / sharesOutstanding
            : null,
        hhi: coverageAdequate ? hhi : null,
        coverageAdequate,
      };
    });

  // 2) 当期与上期逐机构明细对比
  const comparePeriods = prevPeriod ? [targetPeriod, prevPeriod] : [targetPeriod];
  const [detailRows, optionCountRows] = await Promise.all([
    prisma.$queryRaw<
      {
        period_end: Date;
        filer_cik: string;
        accession: string;
        shares: number;
        value: number;
        filed_at: Date;
        is_amendment: boolean;
        table_value_total: number | null;
        primary_doc_url: string | null;
        canonical_name: string | null;
        display_name_zh: string | null;
        display_name_en: string | null;
        manager_type: string | null;
        is_curated: boolean | null;
        is_featured: boolean | null;
      }[]
    >`
      SELECT DISTINCT ON (h.period_end, h.filer_cik)
        h.period_end, h.filer_cik, h.accession, h.shares, h.value, h.filed_at, h.is_amendment,
        f.table_value_total, f.primary_doc_url,
        m.canonical_name, m.display_name_zh, m.display_name_en,
        m.manager_type, m.is_curated, m.is_featured
      FROM mds.institutional_holding h
      LEFT JOIN mds.institutional_filing f ON f.accession = h.accession
      LEFT JOIN mds.institutional_manager m ON m.cik = h.filer_cik
      WHERE h.symbol = ${symbol}
        AND h.put_call = ''
        AND h.period_end = ANY(${comparePeriods.map((p) => new Date(`${p}T00:00:00.000Z`))}::date[])
        ${asOf ? Prisma.sql`AND h.filed_at <= ${new Date(`${asOf}T00:00:00.000Z`)}::date` : Prisma.empty}
      ORDER BY h.period_end DESC, h.filer_cik ASC, h.filed_at DESC, h.is_amendment DESC, h.accession DESC
    `,
    prisma.$queryRaw<{ c: bigint }[]>`
      SELECT COUNT(DISTINCT filer_cik) AS c
      FROM mds.institutional_holding
      WHERE symbol = ${symbol}
        AND put_call <> ''
        AND period_end = ${new Date(`${targetPeriod}T00:00:00.000Z`)}::date
    `,
  ]);

  const curByCik = new Map<string, (typeof detailRows)[number]>();
  const prevByCik = new Map<string, (typeof detailRows)[number]>();
  for (const r of detailRows) {
    const p = r.period_end.toISOString().slice(0, 10);
    if (p === targetPeriod) curByCik.set(r.filer_cik, r);
    else if (prevPeriod && p === prevPeriod) prevByCik.set(r.filer_cik, r);
  }

  const sfPrevToCur = prevPeriod ? splitFactorBetweenPeriods(splitList, prevPeriod, targetPeriod) : 1;
  const sfCurToNow = splitFactorBetweenPeriods(splitList, targetPeriod, "9999-12-31");
  const allCiks = new Set<string>([...curByCik.keys(), ...prevByCik.keys()]);
  const prevMarketFilers = prevPeriod ? (periodCoverage.get(prevPeriod) ?? 0) : 0;
  const curMarketFilers = periodCoverage.get(targetPeriod) ?? 0;
  const bothAdequate = prevPeriod != null && curMarketFilers >= MIN_FILER_COVERAGE && prevMarketFilers >= MIN_FILER_COVERAGE;

  const holders: StockHolderItem[] = [];
  for (const cik of allCiks) {
    const c = curByCik.get(cik) ?? null;
    const p = prevByCik.get(cik) ?? null;
    const ref = c ?? p!;
    const curShares = c?.shares ?? 0;
    const prevAdj = (p?.shares ?? 0) * sfPrevToCur;
    const delta = curShares - prevAdj;

    let action: PositionAction;
    let deltaPct: number | null;
    if (!prevPeriod) {
      action = "unchanged";
      deltaPct = null;
    } else if (prevAdj <= 0 && curShares > 0) {
      action = "new";
      deltaPct = null;
    } else if (prevAdj > 0 && curShares <= 0) {
      action = "sold";
      deltaPct = -1;
    } else {
      const rel = prevAdj > 0 ? delta / prevAdj : 0;
      if (Math.abs(rel) < 1e-6) {
        action = "unchanged";
        deltaPct = 0;
      } else if (delta > 0) {
        action = "add";
        deltaPct = rel;
      } else {
        action = "trim";
        deltaPct = rel;
      }
    }

    holders.push({
      filerCik: cik,
      canonicalName: ref.canonical_name ?? cik,
      displayNameZh: ref.display_name_zh,
      displayNameEn: ref.display_name_en,
      managerType: (ref.manager_type as ManagerType | null) ?? null,
      isCurated: Boolean(ref.is_curated),
      isFeatured: Boolean(ref.is_featured),
      shares: curShares,
      prevSharesAdjusted: prevAdj,
      sharesDelta: delta,
      sharesDeltaPct: deltaPct,
      value: c?.value ?? 0,
      pctOfSharesOut:
        c && sharesOutstanding && sharesOutstanding > 0 ? (curShares * sfCurToNow) / sharesOutstanding : null,
      portfolioWeight:
        c && c.table_value_total && c.table_value_total > 0 ? c.value / c.table_value_total : null,
      action,
      filedAt: (c ?? p!).filed_at.toISOString().slice(0, 10),
      fromAmendment: Boolean(c?.is_amendment),
      primaryDocUrl: c?.primary_doc_url ?? p?.primary_doc_url ?? null,
    });
  }

  const curHist = history.find((h) => h.periodEnd === targetPeriod);
  const prevHist = prevPeriod ? history.find((h) => h.periodEnd === prevPeriod) : null;
  const coverageAdequate = curMarketFilers >= MIN_FILER_COVERAGE;

  return {
    symbol,
    name,
    periodEnd: targetPeriod,
    prevPeriodEnd: prevPeriod,
    availablePeriods,
    summary: {
      totalShares: curHist?.totalSharesAdjusted ?? 0,
      totalValue: curHist?.totalValue ?? 0,
      sharesOutstanding,
      ownershipPct: curHist?.ownershipPct ?? null,
      holderCount: curHist?.holderCount ?? 0,
      holderCountDelta:
        bothAdequate && curHist && prevHist ? curHist.holderCount - prevHist.holderCount : null,
      netSharesDelta:
        bothAdequate && curHist && prevHist ? curHist.totalSharesAdjusted - prevHist.totalSharesAdjusted : null,
      netSharesDeltaPct:
        bothAdequate && curHist && prevHist && prevHist.totalSharesAdjusted > 0
          ? curHist.totalSharesAdjusted / prevHist.totalSharesAdjusted - 1
          : null,
      hhi: curHist?.hhi ?? null,
      optionHolderCount: Number(optionCountRows[0]?.c ?? 0),
      marketFilerCount: curMarketFilers,
      coverageAdequate,
      coverageNote: coverageAdequate
        ? null
        : `该报告期全市场已入库机构仅 ${curMarketFilers} 家（低于 ${MIN_FILER_COVERAGE} 完整门槛），占比与集中度指标已暂停显示，仅展示已入库机构明细`,
    },
    history,
    holders,
  };
}

/** 读取单只美股的 13F 机构持仓与趋势 */
export async function getStockInstitutionalHolders(
  symbolRaw: string,
  opts?: {
    periodEnd?: string;
    asOf?: string;
    view?: "top" | "adds" | "trims" | "featured";
    activeOnly?: boolean;
    offset?: number;
    limit?: number;
  },
): Promise<(Omit<StockInstitutionsSnapshot, "holders"> & { holders: StockHolderItem[]; totalFiltered: number }) | null> {
  const resolved = await resolveCanonicalSymbol(symbolRaw);
  if (!resolved) return null;

  const periodKey = opts?.periodEnd?.trim() || "latest";
  const asOfKey = opts?.asOf?.trim() || "now";
  const cacheKey = `${resolved.symbol}|${periodKey}|${asOfKey}`;

  let snap = stockHoldersCache.get(cacheKey);
  if (!snap) {
    snap = await computeStockInstitutionsSnapshot(
      resolved.symbol,
      resolved.name,
      opts?.periodEnd?.trim() || null,
      opts?.asOf?.trim() || null,
    );
    stockHoldersCache.set(cacheKey, snap);
  }

  const view = opts?.view ?? "top";
  const activeOnly = Boolean(opts?.activeOnly);
  const offset = Math.max(0, opts?.offset ?? 0);
  const limit = Math.max(1, Math.min(opts?.limit ?? 50, 100));

  let list = snap.holders.filter((h) => (!activeOnly ? true : h.managerType !== "passive"));
  if (view === "top") {
    list = list.filter((h) => h.shares > 0).sort((a, b) => b.value - a.value || b.shares - a.shares);
  } else if (view === "adds") {
    list = list
      .filter((h) => h.action === "new" || h.action === "add")
      .sort((a, b) => b.sharesDelta - a.sharesDelta || b.value - a.value);
  } else if (view === "trims") {
    list = list
      .filter((h) => h.action === "trim" || h.action === "sold")
      .sort((a, b) => a.sharesDelta - b.sharesDelta || b.prevSharesAdjusted - a.prevSharesAdjusted);
  } else if (view === "featured") {
    list = list
      .filter((h) => h.isFeatured && (h.shares > 0 || h.action === "sold"))
      .sort((a, b) => Number(b.isCurated) - Number(a.isCurated) || b.value - a.value);
  }

  return {
    ...snap,
    totalFiltered: list.length,
    holders: list.slice(offset, offset + limit),
  };
}

/** 全市场 / 主动 / 精选机构 13F 季度共识与 GICS 行业流向 */
export async function getQuarterlyConsensus(opts?: {
  periodEnd?: string;
  scope?: "active" | "featured" | "all";
  limit?: number;
}): Promise<QuarterlyConsensusResult> {
  const scope = opts?.scope ?? "active";
  const limit = Math.max(5, Math.min(opts?.limit ?? 20, 50));
  const periodMap = await getPeriodMarketFilerCounts();
  const availablePeriods = [...periodMap.keys()];

  if (!availablePeriods.length) {
    return {
      periodEnd: null,
      prevPeriodEnd: null,
      availablePeriods: [],
      scope,
      filerCount: 0,
      prevFilerCount: 0,
      hasPrevQuarter: false,
      topHeld: [],
      topAdds: [],
      topTrims: [],
      topNewInitiations: [],
      topExits: [],
      sectorFlows: [],
    };
  }

  // 全市场/主动口径默认选最新「全市场达标期」；重点池口径可用最新快轨期
  const defaultPeriod =
    scope === "featured"
      ? availablePeriods[0]!
      : (availablePeriods.find((p) => (periodMap.get(p) ?? 0) >= MIN_FILER_COVERAGE) ?? availablePeriods[0]!);
  const targetPeriod =
    opts?.periodEnd && availablePeriods.includes(opts.periodEnd)
      ? opts.periodEnd
      : defaultPeriod;
  const cacheKey = `${targetPeriod}|${scope}|${limit}`;
  const cached = consensusCache.get(cacheKey);
  if (cached) return cached;

  const targetIdx = availablePeriods.indexOf(targetPeriod);
  const prevPeriod =
    targetIdx >= 0 && targetIdx + 1 < availablePeriods.length
      ? availablePeriods[targetIdx + 1]!
      : null;

  const scopeFilter =
    scope === "featured"
      ? Prisma.sql`AND m.is_featured = true`
      : scope === "active"
        ? Prisma.sql`AND COALESCE(m.manager_type, 'other') <> 'passive'`
        : Prisma.empty;

  const comparePeriods = prevPeriod ? [targetPeriod, prevPeriod] : [targetPeriod];

  // 单条 SQL 在数据库侧聚合两期每只股票的持仓与变动统计，极低 Node 堆内存开销
  const [stockAggRows, sectorRows, filerStats] = await Promise.all([
    prisma.$queryRaw<
      {
        symbol: string;
        name: string;
        gics_sector: string | null;
        cur_holders: bigint;
        prev_holders: bigint;
        cur_val: number;
        prev_val: number;
        new_buyers: bigint;
        add_buyers: bigint;
        trim_sellers: bigint;
        exited_sellers: bigint;
      }[]
    >`
      WITH dedup AS (
        SELECT DISTINCT ON (h.period_end, h.filer_cik, h.symbol)
          h.period_end, h.filer_cik, h.symbol, h.shares, h.value
        FROM mds.institutional_holding h
        INNER JOIN mds.institutional_manager m ON m.cik = h.filer_cik
        WHERE h.symbol IS NOT NULL
          AND h.put_call = ''
          AND h.period_end = ANY(${comparePeriods.map((p) => new Date(`${p}T00:00:00.000Z`))}::date[])
          ${scopeFilter}
        ORDER BY h.period_end DESC, h.filer_cik, h.symbol, h.filed_at DESC, h.is_amendment DESC, h.accession DESC
      ),
      cur_p AS (
        SELECT filer_cik, symbol, shares, value
        FROM dedup
        WHERE period_end = ${new Date(`${targetPeriod}T00:00:00.000Z`)}::date
      ),
      prev_p AS (
        SELECT filer_cik, symbol, shares, value
        FROM dedup
        WHERE ${prevPeriod ? Prisma.sql`period_end = ${new Date(`${prevPeriod}T00:00:00.000Z`)}::date` : Prisma.sql`false`}
      ),
      paired AS (
        SELECT
          COALESCE(c.symbol, p.symbol) AS symbol,
          COALESCE(c.shares, 0) AS cur_shares,
          COALESCE(p.shares, 0) AS prev_shares,
          COALESCE(c.value, 0) AS cur_val,
          COALESCE(p.value, 0) AS prev_val
        FROM cur_p c
        FULL OUTER JOIN prev_p p ON p.filer_cik = c.filer_cik AND p.symbol = c.symbol
      )
      SELECT
        pa.symbol,
        COALESCE(es.name, pa.symbol) AS name,
        es.gics_sector,
        COUNT(*) FILTER (WHERE pa.cur_shares > 0) AS cur_holders,
        COUNT(*) FILTER (WHERE pa.prev_shares > 0) AS prev_holders,
        COALESCE(SUM(pa.cur_val), 0)::double precision AS cur_val,
        COALESCE(SUM(pa.prev_val), 0)::double precision AS prev_val,
        COUNT(*) FILTER (WHERE pa.prev_shares = 0 AND pa.cur_shares > 0) AS new_buyers,
        COUNT(*) FILTER (WHERE pa.prev_shares > 0 AND pa.cur_shares > pa.prev_shares * 1.001) AS add_buyers,
        COUNT(*) FILTER (WHERE pa.prev_shares > 0 AND pa.cur_shares > 0 AND pa.cur_shares < pa.prev_shares * 0.999) AS trim_sellers,
        COUNT(*) FILTER (WHERE pa.prev_shares > 0 AND pa.cur_shares = 0) AS exited_sellers
      FROM paired pa
      LEFT JOIN mds.equity_security es ON es.symbol = pa.symbol
      GROUP BY pa.symbol, es.name, es.gics_sector
      HAVING COUNT(*) FILTER (WHERE pa.cur_shares > 0) >= 2 OR COUNT(*) FILTER (WHERE pa.prev_shares > 0) >= 2
    `,
    prisma.$queryRaw<{ gics_sector: string; cur_val: number; prev_val: number }[]>`
      WITH dedup AS (
        SELECT DISTINCT ON (h.period_end, h.filer_cik, h.symbol)
          h.period_end, h.symbol, h.value
        FROM mds.institutional_holding h
        INNER JOIN mds.institutional_manager m ON m.cik = h.filer_cik
        WHERE h.symbol IS NOT NULL
          AND h.put_call = ''
          AND h.period_end = ANY(${comparePeriods.map((p) => new Date(`${p}T00:00:00.000Z`))}::date[])
          ${scopeFilter}
        ORDER BY h.period_end DESC, h.filer_cik, h.symbol, h.filed_at DESC, h.is_amendment DESC, h.accession DESC
      )
      SELECT
        es.gics_sector,
        COALESCE(SUM(d.value) FILTER (WHERE d.period_end = ${new Date(`${targetPeriod}T00:00:00.000Z`)}::date), 0)::double precision AS cur_val,
        COALESCE(SUM(d.value) FILTER (WHERE ${prevPeriod ? Prisma.sql`d.period_end = ${new Date(`${prevPeriod}T00:00:00.000Z`)}::date` : Prisma.sql`false`}), 0)::double precision AS prev_val
      FROM dedup d
      INNER JOIN mds.equity_security es ON es.symbol = d.symbol AND es.gics_sector IS NOT NULL
      GROUP BY es.gics_sector
    `,
    prisma.$queryRaw<{ period_end: Date; n: bigint }[]>`
      SELECT h.period_end, COUNT(DISTINCT h.filer_cik) AS n
      FROM mds.institutional_holding h
      INNER JOIN mds.institutional_manager m ON m.cik = h.filer_cik
      WHERE h.put_call = ''
        AND h.period_end = ANY(${comparePeriods.map((p) => new Date(`${p}T00:00:00.000Z`))}::date[])
        ${scopeFilter}
      GROUP BY h.period_end
    `,
  ]);

  const filerCount = Number(
    filerStats.find((r) => r.period_end.toISOString().slice(0, 10) === targetPeriod)?.n ?? 0,
  );
  const prevFilerCount = prevPeriod
    ? Number(filerStats.find((r) => r.period_end.toISOString().slice(0, 10) === prevPeriod)?.n ?? 0)
    : 0;
  // 只有两期机构基数相近（避免全市场 10,000 家对比仅 6 家快轨期造成假暴增）才开放跨季增减榜
  const hasPrevQuarter =
    prevPeriod != null &&
    prevFilerCount > 0 &&
    (scope === "featured"
      ? prevFilerCount >= Math.min(5, filerCount)
      : prevFilerCount >= Math.min(MIN_FILER_COVERAGE, filerCount * 0.5));

  const items: ConsensusStockItem[] = stockAggRows.map((r) => {
    const gicsSector = r.gics_sector;
    const gicsSectorZh =
      gicsSector && isGicsSector(gicsSector) ? (getSectorDef(gicsSector)?.nameZh ?? null) : null;
    const curHolders = Number(r.cur_holders);
    const prevHolders = Number(r.prev_holders);
    return {
      symbol: r.symbol,
      name: r.name,
      gicsSector,
      gicsSectorZh,
      holderCount: curHolders,
      prevHolderCount: prevHolders,
      holderDelta: curHolders - prevHolders,
      totalValue: r.cur_val,
      valueDelta: r.cur_val - r.prev_val,
      newBuyers: Number(r.new_buyers),
      addBuyers: Number(r.add_buyers),
      trimSellers: Number(r.trim_sellers),
      exitedSellers: Number(r.exited_sellers),
    };
  });

  const topHeld = [...items]
    .sort((a, b) => b.totalValue - a.totalValue || b.holderCount - a.holderCount)
    .slice(0, limit);

  const topAdds = hasPrevQuarter
    ? [...items]
        .filter((x) => x.newBuyers + x.addBuyers > x.trimSellers + x.exitedSellers && x.valueDelta > 0)
        .sort(
          (a, b) =>
            b.newBuyers + b.addBuyers - (b.trimSellers + b.exitedSellers) -
              (a.newBuyers + a.addBuyers - (a.trimSellers + a.exitedSellers)) ||
            b.valueDelta - a.valueDelta,
        )
        .slice(0, limit)
    : [];

  const topTrims = hasPrevQuarter
    ? [...items]
        .filter((x) => x.trimSellers + x.exitedSellers > x.newBuyers + x.addBuyers)
        .sort(
          (a, b) =>
            b.trimSellers + b.exitedSellers - (b.newBuyers + b.addBuyers) -
              (a.trimSellers + a.exitedSellers - (a.newBuyers + a.addBuyers)) ||
            a.valueDelta - b.valueDelta,
        )
        .slice(0, limit)
    : [];

  const topNewInitiations = hasPrevQuarter
    ? [...items]
        .filter((x) => x.newBuyers > 0)
        .sort((a, b) => b.newBuyers - a.newBuyers || b.totalValue - a.totalValue)
        .slice(0, limit)
    : [];

  const topExits = hasPrevQuarter
    ? [...items]
        .filter((x) => x.exitedSellers > 0)
        .sort((a, b) => b.exitedSellers - a.exitedSellers || a.valueDelta - b.valueDelta)
        .slice(0, limit)
    : [];

  const curSectorSum = sectorRows.reduce((s, r) => s + r.cur_val, 0);
  const prevSectorSum = sectorRows.reduce((s, r) => s + r.prev_val, 0);
  const sectorFlows = sectorRows
    .map((r) => {
      const weight = curSectorSum > 0 ? r.cur_val / curSectorSum : 0;
      const prevWeight = hasPrevQuarter && prevSectorSum > 0 ? r.prev_val / prevSectorSum : null;
      return {
        sector: r.gics_sector,
        labelZh: isGicsSector(r.gics_sector) ? (getSectorDef(r.gics_sector)?.nameZh ?? r.gics_sector) : r.gics_sector,
        value: r.cur_val,
        weight,
        prevWeight,
        weightDeltaBp: prevWeight != null ? (weight - prevWeight) * 10_000 : null,
        valueDelta: hasPrevQuarter ? r.cur_val - r.prev_val : null,
      };
    })
    .sort((a, b) => b.value - a.value);

  const result: QuarterlyConsensusResult = {
    periodEnd: targetPeriod,
    prevPeriodEnd: hasPrevQuarter ? prevPeriod : null,
    availablePeriods,
    scope,
    filerCount,
    prevFilerCount,
    hasPrevQuarter,
    topHeld,
    topAdds,
    topTrims,
    topNewInitiations,
    topExits,
    sectorFlows,
  };
  consensusCache.set(cacheKey, result);
  return result;
}
