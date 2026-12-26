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
import {
  readSharesAnomaly,
  resolveValuationSharesFromHistory,
  type QuarterSharesInput,
} from "@/lib/equity/sharesValidation";
import { readStatementLines } from "@/lib/equity/statementTemplate";
import { MIN_FILER_COVERAGE } from "@/lib/quant/fundingFactors";
import {
  normalizeCik,
  type AmendmentType,
  type PutCall,
} from "@/lib/quant/thirteenF";
import {
  classifyPortfolioHealth,
  diffPortfoliosQoQ,
  expectedPrevQuarterEnd,
  isAdjacentQuarter,
  reconcileStockHoldersQoQ,
  resolveEffectivePortfolio,
  selectEffectiveFilings,
  splitFactorBetweenPeriods,
  type EffectivePortfolio,
  type FilingHeaderInput,
  type HoldingItemInput,
  type PortfolioHealthStatus,
  type PositionAction,
  type SplitEventInput,
  type StockActiveSummary,
  type StockFilerHoldingInput,
  type ValidFilerPeriodMeta,
} from "./effectivePortfolio";
import {
  detectAccessionValueScale,
  normalizeSingleStockHoldingValue,
} from "./valueScale";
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

export type AnomalousPeriodItem = {
  periodEnd: string;
  status: Exclude<PortfolioHealthStatus, "ok">;
  officialTotalValue: number | null;
  officialEntryTotal: number | null;
  warning: string;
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
  anomalousPeriods: AnomalousPeriodItem[];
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
    holdingsStatus: PortfolioHealthStatus;
    dataQualityWarning: string | null;
    priorQuarterNote: string | null;
    valueScaleApplied: 1 | 1000 | 0.001;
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

export type SharesDenominatorBasis = "outstanding" | "diluted" | "basic" | "implied_market_cap";

export type StockHolderItem = {
  filerCik: string;
  canonicalName: string;
  displayNameZh: string | null;
  displayNameEn: string | null;
  managerType: ManagerType | null;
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
    sharesBasis: SharesDenominatorBasis | null;
    ownershipPct: number | null;
    holderCount: number;
    holderCountDelta: number | null;
    netSharesDelta: number | null;
    netSharesDeltaPct: number | null;
    matchedFilerCount: number;
    matchedPrevShares: number | null;
    matchedCurShares: number | null;
    matchedNetSharesDelta: number | null;
    matchedNetSharesDeltaPct: number | null;
    unfiledPrevHolderCount: number;
    reappearedHolderCount: number;
    hhi: number | null;
    optionHolderCount: number;
    marketFilerCount: number;
    coverageAdequate: boolean;
    coverageNote: string | null;
  };
  activeSummary: StockActiveSummary;
  history: {
    periodEnd: string;
    holderCount: number;
    totalSharesAdjusted: number;
    totalValue: number;
    ownershipPct: number | null;
    hhi: number | null;
    marketFilerCount: number;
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
const managerPortfolioInFlight = new Map<string, Promise<ManagerPortfolioSnapshot | null>>();

function isMissingSharesAnomalyColumnError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const rec = err as { code?: unknown; message?: unknown; meta?: { code?: unknown } };
  const msg = typeof rec.message === "string" ? rec.message : "";
  return (
    rec.code === "P2022" ||
    rec.meta?.code === "42703" ||
    /shares_anomaly|42703/i.test(msg)
  );
}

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
let periodCoverageInFlight: Promise<Map<string, number>> | null = null;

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

/**
 * 获取各报告期全市场已加载有效正持仓（排除空解析/全表保密占位申报）的机构数。
 * 性能说明：慢轨 TSV 仅在写入正持仓后才置 holdings_loaded=true，仅快轨 XML 与保密声明申报
 * 可能出现「holdings_loaded=true 但无正持仓」的占位行，因此仅对该极小子集执行 EXISTS 探针，
 * 避免在生产库 30 万份全历史申报上触发 30 万次索引探查；同时用单飞复用防止冷缓存并发击穿。
 */
export async function getPeriodMarketFilerCounts(): Promise<Map<string, number>> {
  const cached = periodCoverageCache.get("all");
  if (cached) return cached;
  if (periodCoverageInFlight) return periodCoverageInFlight;

  periodCoverageInFlight = (async () => {
    const rows = await prisma.$queryRaw<{ period_end: Date; n: bigint }[]>`
      SELECT f.period_end, COUNT(DISTINCT f.filer_cik) AS n
      FROM mds.institutional_filing f
      WHERE UPPER(f.submission_type) IN ('13F-HR', '13F-HR/A')
        AND f.holdings_loaded = true
        AND (
          (f.source <> 'sec-edgar-xml' AND f.is_confidential_omitted = false)
          OR EXISTS (
            SELECT 1 FROM mds.institutional_holding h
            WHERE h.accession = f.accession AND (h.shares > 0 OR h.value > 0)
          )
        )
      GROUP BY f.period_end
      ORDER BY f.period_end DESC
    `;
    const map = new Map<string, number>();
    for (const r of rows) {
      map.set(r.period_end.toISOString().slice(0, 10), Number(r.n));
    }
    periodCoverageCache.set("all", map);
    return map;
  })().finally(() => {
    periodCoverageInFlight = null;
  });

  return periodCoverageInFlight;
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
        WITH eligible AS (
          SELECT
            f.filer_cik, f.accession, f.period_end, f.is_amendment, f.amendment_type,
            ROW_NUMBER() OVER (
              PARTITION BY f.filer_cik
              ORDER BY
                f.filed_at ASC,
                CASE WHEN NOT f.is_amendment AND UPPER(f.submission_type) = '13F-HR' THEN 0 ELSE 1 END ASC,
                COALESCE(f.amendment_no, 0) ASC,
                f.accession ASC
            ) AS seq_asc
          FROM mds.institutional_filing f
          INNER JOIN mds.institutional_manager m ON m.cik = f.filer_cik AND f.period_end = m.latest_period_end
          WHERE f.filer_cik = ANY(${ciksWithPeriod}::text[])
            AND UPPER(f.submission_type) IN ('13F-HR', '13F-HR/A')
        ),
        base_seq AS (
          SELECT filer_cik,
                 MAX(seq_asc) FILTER (WHERE NOT (is_amendment AND amendment_type = 'NEW HOLDINGS')) AS base_pos
          FROM eligible
          GROUP BY filer_cik
        ),
        effective_acc AS (
          SELECT e.filer_cik, e.accession, e.seq_asc
          FROM eligible e
          INNER JOIN base_seq b ON b.filer_cik = e.filer_cik
          WHERE b.base_pos IS NULL
             OR e.seq_asc = b.base_pos
             OR (e.seq_asc > b.base_pos AND e.is_amendment AND e.amendment_type = 'NEW HOLDINGS')
        ),
        dedup_h AS (
          SELECT DISTINCT ON (ea.filer_cik, h.cusip)
            ea.filer_cik, h.cusip, h.symbol, h.value
          FROM effective_acc ea
          INNER JOIN mds.institutional_holding h
            ON h.accession = ea.accession AND h.put_call = '' AND (h.shares > 0 OR h.value > 0)
          ORDER BY ea.filer_cik, h.cusip, ea.seq_asc DESC
        ),
        ranked AS (
          SELECT
            h.filer_cik, h.cusip, h.symbol, h.value,
            cs.name_of_issuer,
            ROW_NUMBER() OVER (PARTITION BY h.filer_cik ORDER BY h.value DESC) AS rn
          FROM dedup_h h
          LEFT JOIN mds.sec_cusip_security cs ON cs.cusip = h.cusip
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

function applyScaleToEffectivePortfolio(
  port: EffectivePortfolio,
  holdingScale: 1 | 1000 | 0.001,
  summaryScale: 1 | 1000 | 0.001,
): EffectivePortfolio {
  if (holdingScale === 1 && summaryScale === 1) return port;
  const scaledHoldings = port.holdings.map((h) => ({
    ...h,
    value: h.value * holdingScale,
  }));
  const holdingsValueSum = scaledHoldings.reduce((s, h) => s + h.value, 0);
  const officialTotalValue =
    port.selection.officialTotalValue != null && Number.isFinite(port.selection.officialTotalValue)
      ? port.selection.officialTotalValue * summaryScale
      : null;
  const useOfficial = officialTotalValue != null && officialTotalValue > 0;
  const totalValue = useOfficial ? officialTotalValue : holdingsValueSum;
  const totalValueBasis = useOfficial ? "official_summary" : "holdings_sum";
  const coverageRatio = useOfficial ? holdingsValueSum / officialTotalValue : null;
  for (const h of scaledHoldings) {
    h.weight = totalValue > 0 ? h.value / totalValue : null;
  }
  const cr10 =
    totalValue > 0
      ? scaledHoldings
          .filter((r) => r.putCall === "")
          .slice(0, 10)
          .reduce((s, r) => s + (r.weight ?? 0), 0)
      : null;
  return {
    ...port,
    selection: {
      ...port.selection,
      officialTotalValue,
    },
    totalValue,
    totalValueBasis,
    holdingsValueSum,
    coverageRatio,
    cr10,
    holdings: scaledHoldings,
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

  // 对该机构全部报告期预判有效生效申报，并单次聚合核验每份生效申报实际有效正持仓数（隔离空解析/全表保密占位申报）
  const selByPeriod = new Map<string, ReturnType<typeof selectEffectiveFilings>>();
  const allEffectiveAccessions: string[] = [];
  for (const [p, fs] of byPeriod.entries()) {
    const sel = selectEffectiveFilings(fs.map(toFilingHeader), asOf ? { asOf } : undefined);
    if (!sel.effectiveFilings.length) continue;
    selByPeriod.set(p, sel);
    for (const ef of sel.effectiveFilings) {
      allEffectiveAccessions.push(ef.accession);
    }
  }

  // 使用 unnest + EXISTS 探针（每份申报命中第 1 行即停，避免对 50 季 × 4,700 持仓做 23 万行全量 COUNT）
  const posAccRows = allEffectiveAccessions.length
    ? await prisma.$queryRaw<{ accession: string }[]>`
        SELECT a.accession
        FROM unnest(${allEffectiveAccessions}::text[]) AS a(accession)
        WHERE EXISTS (
          SELECT 1 FROM mds.institutional_holding h
          WHERE h.accession = a.accession AND (h.shares > 0 OR h.value > 0)
        )
      `
    : [];
  const hasPosAccSet = new Set<string>(posAccRows.map((r) => r.accession));

  const availablePeriods: string[] = [];
  const anomalousPeriods: AnomalousPeriodItem[] = [];
  const healthByPeriod = new Map<string, ReturnType<typeof classifyPortfolioHealth>>();

  for (const p of [...selByPeriod.keys()].sort((a, b) => b.localeCompare(a))) {
    const sel = selByPeriod.get(p)!;
    const hasPos = sel.effectiveFilings.some((f) => hasPosAccSet.has(f.accession));
    const health = classifyPortfolioHealth({
      effectiveFilingCount: sel.effectiveFilings.length,
      officialTotalValue: sel.officialTotalValue,
      officialEntryTotal: sel.officialEntryTotal,
      isConfidentialOmitted: sel.isConfidentialOmitted,
      positiveHoldingCount: hasPos ? 1 : 0,
    });
    healthByPeriod.set(p, health);

    if (hasPos && !health.isQuarantined) {
      availablePeriods.push(p);
    } else if (health.isQuarantined && health.status !== "ok") {
      anomalousPeriods.push({
        periodEnd: p,
        status: health.status,
        officialTotalValue: sel.officialTotalValue,
        officialEntryTotal: sel.officialEntryTotal,
        warning: health.warning ?? "空解析申报已隔离",
      });
    }
  }

  if (!availablePeriods.length && !anomalousPeriods.length) return null;

  const anomalousPeriodSet = new Set(anomalousPeriods.map((a) => a.periodEnd));
  const targetPeriod =
    periodEndParam && (availablePeriods.includes(periodEndParam) || anomalousPeriodSet.has(periodEndParam))
      ? periodEndParam
      : (availablePeriods[0] ?? anomalousPeriods[0]!);

  const targetHealth = healthByPeriod.get(targetPeriod) ?? {
    status: "ok" as const,
    isQuarantined: false,
    warning: null,
  };

  let prevPeriod: string | null = null;
  let priorQuarterNote: string | null = null;

  if (targetHealth.isQuarantined) {
    prevPeriod = null;
    priorQuarterNote = targetHealth.warning;
  } else {
    const targetIdx = availablePeriods.indexOf(targetPeriod);
    const candidatePrev =
      targetIdx >= 0 && targetIdx + 1 < availablePeriods.length
        ? availablePeriods[targetIdx + 1]!
        : null;
    const expectedPrev = expectedPrevQuarterEnd(targetPeriod);

    if (candidatePrev && isAdjacentQuarter(candidatePrev, targetPeriod)) {
      prevPeriod = candidatePrev;
    } else if (expectedPrev && anomalousPeriodSet.has(expectedPrev)) {
      prevPeriod = null;
      priorQuarterNote = `上一连续报告期 ${expectedPrev} 为空解析或全表保密占位申报（已隔离），本期暂停环比调仓统计`;
    } else if (candidatePrev) {
      prevPeriod = null;
      priorQuarterNote = `该机构缺少上一连续报告期 ${expectedPrev ?? "（相邻季度）"} 有效申报（上一可用期为 ${candidatePrev}），本期暂停环比调仓统计以避免误判新建/清仓`;
    }
  }

  const curHeaders = (byPeriod.get(targetPeriod) ?? []).map(toFilingHeader);
  const prevHeaders = prevPeriod ? (byPeriod.get(prevPeriod) ?? []).map(toFilingHeader) : [];

  const curSel = selByPeriod.get(targetPeriod) ?? selectEffectiveFilings(curHeaders, asOf ? { asOf } : undefined);
  const prevSel = prevPeriod
    ? (selByPeriod.get(prevPeriod) ?? selectEffectiveFilings(prevHeaders, asOf ? { asOf } : undefined))
    : null;

  const neededAccessions = targetHealth.isQuarantined
    ? []
    : [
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
  let curPort: EffectivePortfolio = resolveEffectivePortfolio(
    cik,
    targetPeriod,
    curHeaders,
    holdingItems,
    asOf ? { asOf } : undefined,
  );
  let prevPort: EffectivePortfolio | null = prevPeriod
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
    allSymbols.length
      ? prisma.equitySplit.findMany({
          where: { symbol: { in: allSymbols } },
          orderBy: [{ symbol: "asc" }, { exDate: "asc" }],
          select: { symbol: true, exDate: true, ratio: true },
        })
      : Promise.resolve([]),
    // 批量查当期季末、上期季末与最新日收盘价：严格使用 LATERAL + LIMIT 1 命中 (symbol, date DESC) 索引，
    // 避免对 T. Rowe Price / NBIM 等数千只持仓全量扫描数千万行历史日线
    allSymbols.length
      ? prisma.$queryRaw<
          {
            symbol: string;
            period_adj: number | null;
            period_close: number | null;
            prev_close: number | null;
            latest_adj: number | null;
            latest_close: number | null;
          }[]
        >`
          WITH target_syms AS (SELECT unnest(${allSymbols}::text[]) AS symbol)
          SELECT
            ts.symbol,
            p_bar.adj_close AS period_adj,
            p_bar.close AS period_close,
            prev_bar.close AS prev_close,
            l_bar.adj_close AS latest_adj,
            l_bar.close AS latest_close
          FROM target_syms ts
          LEFT JOIN LATERAL (
            SELECT b.adj_close, b.close
            FROM mds.equity_daily_bar b
            WHERE b.symbol = ts.symbol
              AND b.date <= ${new Date(`${targetPeriod}T00:00:00.000Z`)}::date
              AND b.date >= ${new Date(`${targetPeriod}T00:00:00.000Z`)}::date - INTERVAL '10 days'
            ORDER BY b.date DESC
            LIMIT 1
          ) p_bar ON true
          LEFT JOIN LATERAL (
            SELECT b.close
            FROM mds.equity_daily_bar b
            WHERE ${
              prevPeriod
                ? Prisma.sql`b.symbol = ts.symbol
                  AND b.date <= ${new Date(`${prevPeriod}T00:00:00.000Z`)}::date
                  AND b.date >= ${new Date(`${prevPeriod}T00:00:00.000Z`)}::date - INTERVAL '10 days'`
                : Prisma.sql`false`
            }
            ORDER BY b.date DESC
            LIMIT 1
          ) prev_bar ON true
          LEFT JOIN LATERAL (
            SELECT b.adj_close, b.close
            FROM mds.equity_daily_bar b
            WHERE b.symbol = ts.symbol
            ORDER BY b.date DESC
            LIMIT 1
          ) l_bar ON true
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

  // 读时兜底检测并修正个别机构 SEC XML $1 vs $1,000 千倍单位偏差（修库前即生效、修库后自然 noop）
  const curCloseBySym = new Map<string, number>();
  const prevCloseBySym = new Map<string, number>();
  const curSplitToNow = new Map<string, number>();
  const prevSplitToNow = new Map<string, number>();
  for (const r of barPerfRows) {
    const up = r.symbol.toUpperCase();
    if (r.period_close != null && r.period_close > 0) curCloseBySym.set(up, r.period_close);
    if (r.prev_close != null && r.prev_close > 0) prevCloseBySym.set(up, r.prev_close);
  }
  for (const sym of allSymbols) {
    const up = sym.toUpperCase();
    const list = splitsBySymbol.get(sym);
    curSplitToNow.set(up, splitFactorBetweenPeriods(list, targetPeriod, "9999-12-31"));
    if (prevPeriod) {
      prevSplitToNow.set(up, splitFactorBetweenPeriods(list, prevPeriod, "9999-12-31"));
    }
  }

  const curScaleDet = detectAccessionValueScale(curPort.holdings, curCloseBySym, {
    tableValueTotal: curPort.selection.officialTotalValue,
    splitFactorBySymbol: curSplitToNow,
  });
  curPort = applyScaleToEffectivePortfolio(curPort, curScaleDet.holdingScale, curScaleDet.summaryScale);

  let prevScaleDet: ReturnType<typeof detectAccessionValueScale> | null = null;
  if (prevPort) {
    prevScaleDet = detectAccessionValueScale(prevPort.holdings, prevCloseBySym, {
      tableValueTotal: prevPort.selection.officialTotalValue,
      splitFactorBySymbol: prevSplitToNow,
    });
    prevPort = applyScaleToEffectivePortfolio(prevPort, prevScaleDet.holdingScale, prevScaleDet.summaryScale);
  }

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

  // 历史总规模序列（直接由申报头计算，最近 20 期升序；当期/上期若触发读时单位归一同步修正）
  const aumHistory: ManagerPortfolioSnapshot["aumHistory"] = [];
  const allPeriodsAsc = [...byPeriod.keys()].sort((a, b) => a.localeCompare(b)).slice(-20);
  for (const p of allPeriodsAsc) {
    const sel = selByPeriod.get(p) ?? selectEffectiveFilings((byPeriod.get(p) ?? []).map(toFilingHeader), asOf ? { asOf } : undefined);
    if (!sel.latestFiledAtIso) continue;
    let totalValue = sel.officialTotalValue;
    if (p === targetPeriod && curScaleDet.summaryScale !== 1 && totalValue != null) {
      totalValue = totalValue * curScaleDet.summaryScale;
    } else if (p === prevPeriod && prevScaleDet && prevScaleDet.summaryScale !== 1 && totalValue != null) {
      totalValue = totalValue * prevScaleDet.summaryScale;
    }
    aumHistory.push({
      periodEnd: p,
      filedAt: sel.latestFiledAtIso,
      totalValue,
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
      latestTotalValue:
        managerBase.latestPeriodEnd === targetPeriod && curScaleDet.summaryScale !== 1 && managerBase.latestTotalValue != null
          ? managerBase.latestTotalValue * curScaleDet.summaryScale
          : managerBase.latestTotalValue,
      relatedManagers: relatedRows,
    },
    periodEnd: targetPeriod,
    prevPeriodEnd: prevPeriod,
    availablePeriods,
    anomalousPeriods,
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
      holdingsStatus: targetHealth.status,
      dataQualityWarning: targetHealth.warning,
      priorQuarterNote,
      valueScaleApplied: curScaleDet.holdingScale,
    },
    counts: diff.counts,
    sectorBreakdown,
    aumHistory,
    holdings,
  };
}

/** 读取单家机构持仓与调仓明细（支持缓存 + 筛选、symbols 批量过滤与分页） */
export async function getManagerPortfolio(
  cikRaw: string,
  opts?: {
    periodEnd?: string;
    asOf?: string;
    action?: "all" | PositionAction;
    assetKind?: "all" | "stock" | "option";
    q?: string;
    symbols?: readonly string[];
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
    let pending = managerPortfolioInFlight.get(cacheKey);
    if (!pending) {
      pending = computeManagerPortfolioSnapshot(
        cik,
        opts?.periodEnd?.trim() || null,
        opts?.asOf?.trim() || null,
      )
        .then((computed) => {
          if (computed) managerPortfolioCache.set(cacheKey, computed);
          return computed;
        })
        .finally(() => {
          if (managerPortfolioInFlight.get(cacheKey) === pending) {
            managerPortfolioInFlight.delete(cacheKey);
          }
        });
      managerPortfolioInFlight.set(cacheKey, pending);
    }
    const computed = await pending;
    if (!computed) return null;
    snap = computed;
  }

  const action = opts?.action ?? "all";
  const assetKind = opts?.assetKind ?? "all";
  const q = (opts?.q ?? "").trim().toLowerCase();
  let symbolSet: Set<string> | null = null;
  if (opts?.symbols && opts.symbols.length > 0) {
    symbolSet = new Set<string>();
    for (const raw of opts.symbols) {
      const s = raw.trim().toUpperCase();
      if (!s) continue;
      symbolSet.add(s);
      symbolSet.add(s.replace(/\./g, "-"));
      symbolSet.add(s.replace(/-/g, "."));
    }
  }
  const offset = Math.max(0, opts?.offset ?? 0);
  const limit = Math.max(1, Math.min(opts?.limit ?? 100, 200));

  const filtered = snap.holdings.filter((h) => {
    if (action !== "all" && h.action !== action) return false;
    if (assetKind === "stock" && h.putCall !== "") return false;
    if (assetKind === "option" && h.putCall === "") return false;
    if (symbolSet && symbolSet.size > 0) {
      if (!h.symbol || !symbolSet.has(h.symbol.toUpperCase())) return false;
    }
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

async function resolveCanonicalSymbol(
  raw: string,
): Promise<{ symbol: string; name: string; marketCap: number | null } | null> {
  const up = raw.trim().toUpperCase();
  const candidates = [...new Set([up, up.replace(".", "-"), up.replace("-", ".")])];
  const sec = await prisma.equitySecurity.findFirst({
    where: { symbol: { in: candidates } },
    orderBy: { symbol: "asc" },
    select: { symbol: true, name: true, marketCap: true },
  });
  if (sec) return sec;
  for (const c of candidates) {
    const etf = getCuratedEtf(c);
    if (etf) return { symbol: etf.symbol, name: etf.name, marketCap: null };
  }
  return null;
}

function emptyActiveSummary(): StockActiveSummary {
  return {
    activeHolderCount: 0,
    activeTotalShares: 0,
    activeTotalValue: 0,
    activeOwnershipPct: null,
    matchedActiveFilerCount: 0,
    buyersCount: 0,
    sellersCount: 0,
    newBuyers: 0,
    addBuyers: 0,
    trimSellers: 0,
    soldSellers: 0,
    unchangedCount: 0,
    netSharesDelta: null,
    netSharesDeltaPct: null,
    estimatedNetFlowUsd: null,
  };
}

/**
 * 为 13F 持股占比解析统一流通股本分母（现拆股刻度）：
 * 1. 优先沿用 sharesValidation.resolveValuationSharesFromHistory（自动覆盖多类股/Up-C 如 LEN/META/RKT：
 *    sharesOutstanding → lines.sharesDiluted → lines.sharesBasic）；
 * 2. 若仅因单类/合并口径差触发 shares_reference_mismatch 且有可靠的 sharesDiluted/sharesBasic 参考，
 *    按稀释/基本股本补齐占比分母（并透出 sharesBasis）；
 * 3. 若仍缺失且存在 equity_security.marketCap 与最新收盘价，兜底用 marketCap / latestClose 估算。
 */
function resolveStockSharesDenominator(
  fundSnapsDesc: readonly {
    asOf: Date;
    firstReportedAt: Date | null;
    sharesOutstanding: number | null;
    sharesAnomaly: Prisma.JsonValue | null;
    lines: Prisma.JsonValue | null;
    netIncome: number | null;
    eps: number | null;
  }[],
  splits: readonly SplitEventInput[],
  marketCap: number | null,
  latestClose: number | null,
): { shares: number | null; basis: SharesDenominatorBasis | null } {
  if (fundSnapsDesc.length > 0) {
    // 转为升序（resolveValuationSharesFromHistory 从末尾往前回溯）
    const asc = [...fundSnapsDesc].reverse();
    const latest = asc[asc.length - 1]!;
    const anchorIso =
      latest.firstReportedAt?.toISOString().slice(0, 10) ??
      latest.asOf.toISOString().slice(0, 10);
    const lateSplitFactor = splitFactorBetweenPeriods(splits, anchorIso, "9999-12-31");

    const quarterInputs: QuarterSharesInput[] = asc.map((s) => ({
      sharesOutstanding: s.sharesOutstanding,
      sharesAnomaly: readSharesAnomaly(s.sharesAnomaly),
      lines: readStatementLines(s.lines),
      netIncome: s.netIncome,
      eps: s.eps,
    }));

    const resolved = resolveValuationSharesFromHistory(quarterInputs, lateSplitFactor, 6);
    if (resolved.shares != null && resolved.shares > 0 && resolved.basis) {
      return { shares: resolved.shares, basis: resolved.basis };
    }
    // 多类股 / Up-C 封面单类流通股与合并稀释股本不一致时，优先使用被信任的总稀释/基本股本参考
    if (
      resolved.anomaly?.code === "shares_reference_mismatch" &&
      (resolved.anomaly.referenceSource === "sharesDiluted" ||
        resolved.anomaly.referenceSource === "sharesBasic") &&
      Number.isFinite(resolved.anomaly.reference) &&
      resolved.anomaly.reference > 0
    ) {
      return {
        shares: resolved.anomaly.reference * lateSplitFactor,
        basis: resolved.anomaly.referenceSource === "sharesDiluted" ? "diluted" : "basic",
      };
    }
  }

  if (
    marketCap != null &&
    Number.isFinite(marketCap) &&
    marketCap > 0 &&
    latestClose != null &&
    Number.isFinite(latestClose) &&
    latestClose > 0
  ) {
    return { shares: marketCap / latestClose, basis: "implied_market_cap" };
  }

  return { shares: null, basis: null };
}

async function computeStockInstitutionsSnapshot(
  symbol: string,
  name: string,
  marketCap: number | null,
  periodEndParam: string | null,
  asOf: string | null,
): Promise<StockInstitutionsSnapshot> {
  const [periodRows, periodCoverage, splits, fundSnapsDesc, latestBarRow] = await Promise.all([
    prisma.$queryRaw<{ period_end: Date }[]>`
      SELECT DISTINCT period_end
      FROM mds.institutional_holding
      WHERE symbol = ${symbol}
        AND put_call = ''
        AND shares > 0
        ${asOf ? Prisma.sql`AND filed_at <= ${new Date(`${asOf}T00:00:00.000Z`)}::date` : Prisma.empty}
      ORDER BY period_end DESC
      LIMIT 20
    `,
    getPeriodMarketFilerCounts(),
    prisma.equitySplit.findMany({
      where: { symbol },
      orderBy: { exDate: "asc" },
      select: { exDate: true, ratio: true },
    }),
    prisma.equityFundamentalSnapshot
      .findMany({
        where: { symbol },
        orderBy: { asOf: "desc" },
        take: 6,
        select: {
          asOf: true,
          firstReportedAt: true,
          sharesOutstanding: true,
          sharesAnomaly: true,
          lines: true,
          netIncome: true,
          eps: true,
        },
      })
      .catch(async (err) => {
        if (!isMissingSharesAnomalyColumnError(err)) throw err;
        // 兼容尚未应用 shares_anomaly 迁移的本地开发库
        const rows = await prisma.$queryRaw<
          {
            as_of: Date;
            first_reported_at: Date | null;
            shares_outstanding: number | null;
            lines: Prisma.JsonValue | null;
            net_income: number | null;
            eps: number | null;
          }[]
        >`
          SELECT as_of, first_reported_at, shares_outstanding, lines, net_income, eps
          FROM mds.equity_fundamental_snapshot
          WHERE symbol = ${symbol}
          ORDER BY as_of DESC
          LIMIT 6
        `;
        return rows.map((r) => ({
          asOf: r.as_of,
          firstReportedAt: r.first_reported_at,
          sharesOutstanding: r.shares_outstanding,
          sharesAnomaly: null as Prisma.JsonValue | null,
          lines: r.lines,
          netIncome: r.net_income,
          eps: r.eps,
        }));
      }),
    prisma.equityDailyBar.findFirst({
      where: { symbol },
      orderBy: { date: "desc" },
      select: { close: true },
    }),
  ]);

  const availablePeriods = periodRows.map((r) => r.period_end.toISOString().slice(0, 10));
  const splitList: SplitEventInput[] = splits.map((s) => ({
    exIso: s.exDate.toISOString().slice(0, 10),
    ratio: s.ratio,
  }));
  const resolvedShares = resolveStockSharesDenominator(
    fundSnapsDesc,
    splitList,
    marketCap,
    latestBarRow?.close ?? null,
  );
  const sharesOutstanding = resolvedShares.shares;
  const sharesBasis = resolvedShares.basis;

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
        sharesBasis,
        ownershipPct: null,
        holderCount: 0,
        holderCountDelta: null,
        netSharesDelta: null,
        netSharesDeltaPct: null,
        matchedFilerCount: 0,
        matchedPrevShares: null,
        matchedCurShares: null,
        matchedNetSharesDelta: null,
        matchedNetSharesDeltaPct: null,
        unfiledPrevHolderCount: 0,
        reappearedHolderCount: 0,
        hhi: null,
        optionHolderCount: 0,
        marketFilerCount: 0,
        coverageAdequate: false,
        coverageNote: "站内暂未同步该标的的 13F 机构持仓记录",
      },
      activeSummary: emptyActiveSummary(),
      history: [],
      holders: [],
    };
  }

  // 默认优先选最新「全市场覆盖达标」的报告期（避免披露季初期仅少数快轨入库时，个股页默认只显示局部机构）；
  // 早期快轨期仍保留在 availablePeriods 首位，用户可手动切换预览。
  const defaultPeriod =
    availablePeriods.find((p) => (periodCoverage.get(p) ?? 0) >= MIN_FILER_COVERAGE) ??
    availablePeriods[0]!;
  const targetPeriod =
    periodEndParam && (availablePeriods.includes(periodEndParam) || periodCoverage.has(periodEndParam))
      ? periodEndParam
      : defaultPeriod;

  // 严格按连续相邻季度定位 prevPeriod（防止跨季断档触发伪环比）
  const expectedPrev = expectedPrevQuarterEnd(targetPeriod);
  const targetIdx = availablePeriods.indexOf(targetPeriod);
  const nextAvail = targetIdx >= 0 && targetIdx + 1 < availablePeriods.length ? availablePeriods[targetIdx + 1]! : null;
  const prevPeriod =
    expectedPrev && (periodCoverage.has(expectedPrev) || availablePeriods.includes(expectedPrev))
      ? expectedPrev
      : nextAvail && isAdjacentQuarter(nextAvail, targetPeriod)
        ? nextAvail
        : null;

  const historyPeriods = [...new Set([...availablePeriods, targetPeriod, ...(prevPeriod ? [prevPeriod] : [])])].sort(
    (a, b) => b.localeCompare(a),
  );
  const historyPeriodDates = historyPeriods.map((p) => new Date(`${p}T00:00:00.000Z`));
  const comparePeriods = prevPeriod ? [targetPeriod, prevPeriod] : [targetPeriod];
  const comparePeriodSet = new Set(comparePeriods);
  const comparePeriodDates = comparePeriods.map((p) => new Date(`${p}T00:00:00.000Z`));
  const otherHistoryPeriods = historyPeriods.filter((p) => !comparePeriodSet.has(p));
  const otherHistoryPeriodDates = otherHistoryPeriods.map((p) => new Date(`${p}T00:00:00.000Z`));
  const targetDate = new Date(`${targetPeriod}T00:00:00.000Z`);
  const asOfDate = asOf ? new Date(`${asOf}T00:00:00.000Z`) : null;

  // 1) 三条轻量单索引查询（零复杂 CTE Nested Loop，避免生产库 20 季全历史基数低估超时）：
  //    - 历史各期收盘价（LATERAL LIMIT 1 命中 (symbol, date DESC) 索引）
  //    - 该标的近 20 季全部正股持仓行（命中 (symbol, period_end) 索引）
  //    - 该标的当期期权持有行（命中 (symbol, period_end) 索引）
  const [periodCloseRows, rawStockHoldings, rawOptionHoldings] = await Promise.all([
    prisma.$queryRaw<{ period_end: Date; close: number | null }[]>`
      WITH p_list AS (SELECT unnest(${historyPeriodDates}::date[]) AS period_end)
      SELECT p.period_end, b.close
      FROM p_list p
      LEFT JOIN LATERAL (
        SELECT close
        FROM mds.equity_daily_bar
        WHERE symbol = ${symbol}
          AND date <= p.period_end
          AND date >= p.period_end - INTERVAL '10 days'
        ORDER BY date DESC
        LIMIT 1
      ) b ON true
    `,
    prisma.$queryRaw<
      {
        accession: string;
        period_end: Date;
        filer_cik: string;
        cusip: string;
        shares: number;
        value: number;
        filed_at: Date;
        is_amendment: boolean;
      }[]
    >`
      SELECT accession, period_end, filer_cik, cusip, shares, value, filed_at, is_amendment
      FROM mds.institutional_holding
      WHERE symbol = ${symbol}
        AND put_call = ''
        AND period_end = ANY(${historyPeriodDates}::date[])
        AND shares > 0
        ${asOfDate ? Prisma.sql`AND filed_at <= ${asOfDate}::date` : Prisma.empty}
    `,
    prisma.$queryRaw<{ accession: string; filer_cik: string }[]>`
      SELECT DISTINCT accession, filer_cik
      FROM mds.institutional_holding
      WHERE symbol = ${symbol}
        AND put_call <> ''
        AND period_end = ${targetDate}::date
        AND (shares > 0 OR value > 0)
        ${asOfDate ? Prisma.sql`AND filed_at <= ${asOfDate}::date` : Prisma.empty}
    `,
  ]);

  // 2) 拉取相关申报头（当期/上期全部候选机构 + 更早历史中仅存在修正报或多份申报的极小子集）与机构主档
  const historyCikSet = new Set<string>();
  const compareCikSet = new Set<string>();
  for (const h of rawStockHoldings) {
    historyCikSet.add(h.filer_cik);
    const pIso = h.period_end.toISOString().slice(0, 10);
    if (comparePeriodSet.has(pIso)) compareCikSet.add(h.filer_cik);
  }
  for (const o of rawOptionHoldings) {
    compareCikSet.add(o.filer_cik);
  }
  const historyCiks = [...historyCikSet];
  const compareCiks = [...compareCikSet];

  type StockFilingRow = {
    accession: string;
    filer_cik: string;
    filer_name: string;
    period_end: Date;
    filed_at: Date;
    submission_type: string;
    is_amendment: boolean;
    amendment_type: string | null;
    amendment_no: number | null;
    is_confidential_omitted: boolean;
    table_entry_total: number | null;
    table_value_total: number | null;
    holdings_loaded: boolean;
    primary_doc_url: string | null;
  };

  const [compareFilingRows, olderAmendedFilingRows, managerRows] = await Promise.all([
    compareCiks.length
      ? prisma.$queryRaw<StockFilingRow[]>`
          SELECT
            accession, filer_cik, filer_name, period_end, filed_at, submission_type,
            is_amendment, amendment_type, amendment_no, is_confidential_omitted,
            table_entry_total, table_value_total, holdings_loaded, primary_doc_url
          FROM mds.institutional_filing
          WHERE filer_cik = ANY(${compareCiks}::text[])
            AND period_end = ANY(${comparePeriodDates}::date[])
            AND UPPER(submission_type) IN ('13F-HR', '13F-HR/A')
            ${asOfDate ? Prisma.sql`AND filed_at <= ${asOfDate}::date` : Prisma.empty}
        `
      : Promise.resolve([] as StockFilingRow[]),
    historyCiks.length && otherHistoryPeriodDates.length
      ? prisma.$queryRaw<StockFilingRow[]>`
          SELECT
            accession, filer_cik, filer_name, period_end, filed_at, submission_type,
            is_amendment, amendment_type, amendment_no, is_confidential_omitted,
            table_entry_total, table_value_total, holdings_loaded, primary_doc_url
          FROM (
            SELECT
              accession, filer_cik, filer_name, period_end, filed_at, submission_type,
              is_amendment, amendment_type, amendment_no, is_confidential_omitted,
              table_entry_total, table_value_total, holdings_loaded, primary_doc_url,
              COUNT(*) OVER (PARTITION BY filer_cik, period_end) AS fp_cnt,
              BOOL_OR(is_amendment) OVER (PARTITION BY filer_cik, period_end) AS fp_has_amend
            FROM mds.institutional_filing
            WHERE period_end = ANY(${otherHistoryPeriodDates}::date[])
              AND filer_cik = ANY(${historyCiks}::text[])
              AND UPPER(submission_type) IN ('13F-HR', '13F-HR/A')
              ${asOfDate ? Prisma.sql`AND filed_at <= ${asOfDate}::date` : Prisma.empty}
          ) t
          WHERE t.fp_cnt > 1 OR t.fp_has_amend
        `
      : Promise.resolve([] as StockFilingRow[]),
    compareCiks.length
      ? prisma.institutionalManager.findMany({
          where: { cik: { in: compareCiks } },
          select: {
            cik: true,
            canonicalName: true,
            displayNameZh: true,
            displayNameEn: true,
            managerType: true,
            isCurated: true,
            isFeatured: true,
          },
        })
      : Promise.resolve([]),
  ]);

  // 3) 内存复用纯函数 selectEffectiveFilings() 裁决全部生效申报（与机构组合 100% 同源，彻底作废 RESTATEMENT 旧报）
  const filingsByFp = new Map<string, FilingHeaderInput[]>();
  const holdingsLoadedByAcc = new Map<string, boolean>();
  for (const f of [...compareFilingRows, ...olderAmendedFilingRows]) {
    holdingsLoadedByAcc.set(f.accession, f.holdings_loaded);
    const pIso = f.period_end.toISOString().slice(0, 10);
    const fpKey = `${f.filer_cik}|${pIso}`;
    const list = filingsByFp.get(fpKey) ?? [];
    list.push({
      accession: f.accession,
      filerCik: f.filer_cik,
      filerName: f.filer_name,
      periodEndIso: pIso,
      filedAtIso: f.filed_at.toISOString().slice(0, 10),
      submissionType: f.submission_type,
      isAmendment: f.is_amendment,
      amendmentType: (f.amendment_type as AmendmentType | null) ?? null,
      amendmentNo: f.amendment_no,
      isConfidentialOmitted: f.is_confidential_omitted,
      tableEntryTotal: f.table_entry_total,
      tableValueTotal: f.table_value_total,
      primaryDocUrl: f.primary_doc_url,
    });
    filingsByFp.set(fpKey, list);
  }

  const selectionByFp = new Map<string, ReturnType<typeof selectEffectiveFilings>>();
  const effectiveMetaByAcc = new Map<string, { order: number; filing: FilingHeaderInput }>();
  for (const [fpKey, list] of filingsByFp.entries()) {
    const sel = selectEffectiveFilings(list, asOf ? { asOf } : undefined);
    selectionByFp.set(fpKey, sel);
    sel.effectiveFilings.forEach((ef, idx) => {
      effectiveMetaByAcc.set(ef.accession, { order: idx, filing: ef });
    });
  }

  // 按 (period_end, filer_cik, cusip) 去重（同 CUSIP 落在基座与后续 NEW HOLDINGS 时取较晚序），再按 (period_end, filer_cik) 汇总
  const perCusip = new Map<
    string,
    {
      periodEnd: string;
      filerCik: string;
      shares: number;
      value: number;
      filedAtIso: string;
      isAmendment: boolean;
      primaryDocUrl: string | null;
      order: number;
    }
  >();
  for (const h of rawStockHoldings) {
    const pIso = h.period_end.toISOString().slice(0, 10);
    const fpKey = `${h.filer_cik}|${pIso}`;
    const hasSel = selectionByFp.has(fpKey);
    const eff = effectiveMetaByAcc.get(h.accession);
    if (hasSel && !eff) continue; // 已被 RESTATEMENT 替换作废的旧 accession，彻底剔除！

    const order = eff ? eff.order : 0;
    const key = `${pIso}|${h.filer_cik}|${h.cusip}`;
    const prev = perCusip.get(key);
    if (prev && prev.order > order) continue;
    perCusip.set(key, {
      periodEnd: pIso,
      filerCik: h.filer_cik,
      shares: h.shares,
      value: h.value,
      filedAtIso: eff ? eff.filing.filedAtIso : h.filed_at.toISOString().slice(0, 10),
      isAmendment: eff ? eff.filing.isAmendment : h.is_amendment,
      primaryDocUrl: eff?.filing.primaryDocUrl ?? null,
      order,
    });
  }

  type AggFilerPeriod = {
    periodEnd: string;
    filerCik: string;
    shares: number;
    value: number;
    filedAtIso: string;
    isAmendment: boolean;
    primaryDocUrl: string | null;
    maxOrder: number;
  };
  const aggByFp = new Map<string, AggFilerPeriod>();
  for (const row of perCusip.values()) {
    const fpKey = `${row.filerCik}|${row.periodEnd}`;
    const cur = aggByFp.get(fpKey);
    if (!cur) {
      aggByFp.set(fpKey, {
        periodEnd: row.periodEnd,
        filerCik: row.filerCik,
        shares: row.shares,
        value: row.value,
        filedAtIso: row.filedAtIso,
        isAmendment: row.isAmendment,
        primaryDocUrl: row.primaryDocUrl,
        maxOrder: row.order,
      });
    } else {
      cur.shares += row.shares;
      cur.value += row.value;
      if (row.filedAtIso > cur.filedAtIso) cur.filedAtIso = row.filedAtIso;
      if (row.isAmendment) cur.isAmendment = true;
      if (row.order >= cur.maxOrder && row.primaryDocUrl) {
        cur.primaryDocUrl = row.primaryDocUrl;
        cur.maxOrder = row.order;
      }
    }
  }

  // 当期生效期权持有家数（同样排除被 RESTATEMENT 作废的旧报期权）
  const optionFilerSet = new Set<string>();
  for (const o of rawOptionHoldings) {
    const fpKey = `${o.filer_cik}|${targetPeriod}`;
    if (selectionByFp.has(fpKey) && !effectiveMetaByAcc.has(o.accession)) continue;
    optionFilerSet.add(o.filer_cik);
  }

  // 4) 仅对当期或上期持股为 0 的潜在 sold / new 候选申报做 EXISTS 正持仓核验（仅约几十~数百份，~3ms）
  const curHoldCiks = new Set<string>();
  const prevHoldCiks = new Set<string>();
  for (const agg of aggByFp.values()) {
    if (agg.shares <= 0) continue;
    if (agg.periodEnd === targetPeriod) curHoldCiks.add(agg.filerCik);
    else if (prevPeriod && agg.periodEnd === prevPeriod) prevHoldCiks.add(agg.filerCik);
  }

  const probeAccSet = new Set<string>();
  for (const cik of compareCiks) {
    if (!curHoldCiks.has(cik)) {
      const sel = selectionByFp.get(`${cik}|${targetPeriod}`);
      if (sel) {
        for (const ef of sel.effectiveFilings) {
          if (holdingsLoadedByAcc.get(ef.accession)) probeAccSet.add(ef.accession);
        }
      }
    }
    if (prevPeriod && !prevHoldCiks.has(cik)) {
      const sel = selectionByFp.get(`${cik}|${prevPeriod}`);
      if (sel) {
        for (const ef of sel.effectiveFilings) {
          if (holdingsLoadedByAcc.get(ef.accession)) probeAccSet.add(ef.accession);
        }
      }
    }
  }

  const probeAccs = [...probeAccSet];
  const probePosRows = probeAccs.length
    ? await prisma.$queryRaw<{ accession: string }[]>`
        SELECT a.accession
        FROM unnest(${probeAccs}::text[]) AS a(accession)
        WHERE EXISTS (
          SELECT 1 FROM mds.institutional_holding h
          WHERE h.accession = a.accession AND (h.shares > 0 OR h.value > 0)
        )
      `
    : [];
  const probeHasPosSet = new Set<string>(probePosRows.map((r) => r.accession));

  const periodCloseMap = new Map<string, number>();
  for (const r of periodCloseRows) {
    if (r.close != null && Number.isFinite(r.close) && r.close > 0) {
      periodCloseMap.set(r.period_end.toISOString().slice(0, 10), r.close);
    }
  }

  // 若个别标的缺失某期 equity_daily_bar（如未同步日线或已退市），用同报告期跨机构隐含价中位数兜底（97%+ 机构按美元填报，中位数即精确季末价）
  const impliedPricesByPeriod = new Map<string, number[]>();
  for (const r of aggByFp.values()) {
    const p = r.periodEnd;
    if (periodCloseMap.has(p) || r.shares <= 0 || r.value <= 0) continue;
    const sf = splitFactorBetweenPeriods(splitList, p, "9999-12-31");
    const px = r.value / (r.shares * sf);
    if (Number.isFinite(px) && px >= 0.5) {
      const arr = impliedPricesByPeriod.get(p) ?? [];
      arr.push(px);
      impliedPricesByPeriod.set(p, arr);
    }
  }
  for (const [p, list] of impliedPricesByPeriod.entries()) {
    if (list.length === 0) continue;
    list.sort((a, b) => a - b);
    const mid = Math.floor(list.length / 2);
    const med = list.length % 2 === 1 ? list[mid]! : (list[mid - 1]! + list[mid]!) / 2;
    periodCloseMap.set(p, med);
  }

  // 汇总各历史季曲线（含读时 $1/$1000 兜底归一与每期 marketFilerCount 基数）
  const histGrouped = new Map<string, { sharesList: number[]; totalShares: number; totalValue: number }>();
  for (const r of aggByFp.values()) {
    const p = r.periodEnd;
    const sf = splitFactorBetweenPeriods(splitList, p, "9999-12-31");
    const adj = r.shares * sf;
    const norm = normalizeSingleStockHoldingValue(r.shares, r.value, periodCloseMap.get(p), sf);
    const g = histGrouped.get(p) ?? { sharesList: [], totalShares: 0, totalValue: 0 };
    if (adj > 0) {
      g.sharesList.push(adj);
      g.totalShares += adj;
    }
    g.totalValue += norm.value;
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
          marketFilerCount: marketFilers,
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
        marketFilerCount: marketFilers,
        coverageAdequate,
      };
    });

  // 5) 组装当期与上期明细 + 有效非空申报集合，送入纯函数 reconcileStockHoldersQoQ
  const managerByCik = new Map(managerRows.map((m) => [m.cik, m]));
  const sfPrevToCur = prevPeriod ? splitFactorBetweenPeriods(splitList, prevPeriod, targetPeriod) : 1;
  const sfCurToNow = splitFactorBetweenPeriods(splitList, targetPeriod, "9999-12-31");
  const sfPrevToNow = prevPeriod ? splitFactorBetweenPeriods(splitList, prevPeriod, "9999-12-31") : 1;

  const curHoldings: StockFilerHoldingInput[] = [];
  const prevHoldings: StockFilerHoldingInput[] = [];
  for (const r of aggByFp.values()) {
    const p = r.periodEnd;
    if (p !== targetPeriod && p !== prevPeriod) continue;
    const sfToNow = p === targetPeriod ? sfCurToNow : sfPrevToNow;
    const sel = selectionByFp.get(`${r.filerCik}|${p}`);
    const norm = normalizeSingleStockHoldingValue(
      r.shares,
      r.value,
      periodCloseMap.get(p),
      sfToNow,
      sel?.officialTotalValue ?? null,
    );
    const mgr = managerByCik.get(r.filerCik);
    const item: StockFilerHoldingInput = {
      filerCik: r.filerCik,
      canonicalName: mgr?.canonicalName ?? r.filerCik,
      displayNameZh: mgr?.displayNameZh ?? null,
      displayNameEn: mgr?.displayNameEn ?? null,
      managerType: mgr?.managerType ?? null,
      isCurated: Boolean(mgr?.isCurated),
      isFeatured: Boolean(mgr?.isFeatured),
      shares: r.shares,
      value: norm.value,
      tableValueTotal: norm.tableValueTotal,
      filedAtIso: r.filedAtIso,
      fromAmendment: r.isAmendment,
      primaryDocUrl: r.primaryDocUrl,
    };
    if (p === targetPeriod) curHoldings.push(item);
    else if (prevPeriod && p === prevPeriod) prevHoldings.push(item);
  }

  const curValidFilingsByCik = new Map<string, ValidFilerPeriodMeta>();
  const prevValidCiks = new Set<string>();
  for (const cik of compareCiks) {
    const curSel = selectionByFp.get(`${cik}|${targetPeriod}`);
    if (
      curHoldCiks.has(cik) ||
      (curSel && curSel.effectiveFilings.some((f) => probeHasPosSet.has(f.accession)))
    ) {
      const latestEf = curSel?.effectiveFilings[curSel.effectiveFilings.length - 1];
      curValidFilingsByCik.set(cik, {
        filerCik: cik,
        latestFiledAtIso: curSel?.latestFiledAtIso ?? targetPeriod,
        hasAmendment: Boolean(curSel?.effectiveFilings.some((f) => f.isAmendment)),
        primaryDocUrl: latestEf?.primaryDocUrl ?? null,
        officialTotalValue: curSel?.officialTotalValue ?? null,
      });
    }
    if (prevPeriod) {
      const prevSel = selectionByFp.get(`${cik}|${prevPeriod}`);
      if (
        prevHoldCiks.has(cik) ||
        (prevSel && prevSel.effectiveFilings.some((f) => probeHasPosSet.has(f.accession)))
      ) {
        prevValidCiks.add(cik);
      }
    }
  }

  const prevMarketFilers = prevPeriod ? (periodCoverage.get(prevPeriod) ?? 0) : 0;
  const curMarketFilers = periodCoverage.get(targetPeriod) ?? 0;
  const coverageAdequate = curMarketFilers >= MIN_FILER_COVERAGE;
  const bothAdequate = prevPeriod != null && curMarketFilers >= MIN_FILER_COVERAGE && prevMarketFilers >= MIN_FILER_COVERAGE;

  const reconciled = reconcileStockHoldersQoQ({
    prevPeriod,
    curHoldings,
    prevHoldings,
    curValidFilingsByCik,
    prevValidCiks,
    sfPrevToCur,
    sfCurToNow,
    sharesOutstanding,
    coverageAdequate,
    periodClosePrice: periodCloseMap.get(targetPeriod) ?? null,
  });

  const holders: StockHolderItem[] = reconciled.holders.map((h) => ({
    ...h,
    managerType: (h.managerType as ManagerType | null) ?? null,
  }));

  const curHist = history.find((h) => h.periodEnd === targetPeriod);
  const prevHist = prevPeriod ? history.find((h) => h.periodEnd === prevPeriod) : null;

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
      sharesBasis,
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
      matchedFilerCount: reconciled.matched.matchedFilerCount,
      matchedPrevShares: reconciled.matched.matchedPrevShares,
      matchedCurShares: reconciled.matched.matchedCurShares,
      matchedNetSharesDelta: reconciled.matched.matchedNetSharesDelta,
      matchedNetSharesDeltaPct: reconciled.matched.matchedNetSharesDeltaPct,
      unfiledPrevHolderCount: reconciled.matched.unfiledPrevHolderCount,
      reappearedHolderCount: reconciled.matched.reappearedHolderCount,
      hhi: curHist?.hhi ?? null,
      optionHolderCount: optionFilerSet.size,
      marketFilerCount: curMarketFilers,
      coverageAdequate,
      coverageNote: coverageAdequate
        ? null
        : `该报告期全市场已入库有效机构仅 ${curMarketFilers} 家（低于 ${MIN_FILER_COVERAGE} 完整门槛），全市场占比与集中度已暂停；请参考同机构匹配口径（matchedFilerCount=${reconciled.matched.matchedFilerCount}）观察无偏增减仓趋势，未同步机构已自动排除出减仓/清仓统计`,
    },
    activeSummary: reconciled.activeSummary,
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

  const snap = await stockHoldersCache.getOrCompute(cacheKey, () =>
    computeStockInstitutionsSnapshot(
      resolved.symbol,
      resolved.name,
      resolved.marketCap,
      opts?.periodEnd?.trim() || null,
      opts?.asOf?.trim() || null,
    ),
  );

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
      .sort((a, b) => (b.sharesDelta ?? 0) - (a.sharesDelta ?? 0) || b.value - a.value);
  } else if (view === "trims") {
    list = list
      .filter((h) => h.action === "trim" || h.action === "sold")
      .sort((a, b) => (a.sharesDelta ?? 0) - (b.sharesDelta ?? 0) || (b.prevSharesAdjusted ?? 0) - (a.prevSharesAdjusted ?? 0));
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
  return consensusCache.getOrCompute(cacheKey, async () => {
    const targetIdx = availablePeriods.indexOf(targetPeriod);
    const candidatePrev =
      targetIdx >= 0 && targetIdx + 1 < availablePeriods.length
        ? availablePeriods[targetIdx + 1]!
        : null;
    const prevPeriod =
      candidatePrev && isAdjacentQuarter(candidatePrev, targetPeriod) ? candidatePrev : null;

    const scopeFilter =
      scope === "featured"
        ? Prisma.sql`AND m.is_featured = true`
        : scope === "active"
          ? Prisma.sql`AND COALESCE(m.manager_type, 'other') <> 'passive'`
          : Prisma.empty;

    const comparePeriods = prevPeriod ? [targetPeriod, prevPeriod] : [targetPeriod];
    const comparePeriodDates = comparePeriods.map((p) => new Date(`${p}T00:00:00.000Z`));
    const targetDate = new Date(`${targetPeriod}T00:00:00.000Z`);
  const prevDate = prevPeriod ? new Date(`${prevPeriod}T00:00:00.000Z`) : null;

  // 第一步：仅扫轻量级 institutional_filing 表（~100ms），获取：
  // 1) 被 RESTATEMENT 替换作废的少数 superseded accessions（每季约百份）；
  // 2) 当期与上期在 scope 内的有效非空申报机构集合（同时判定 hasPrevQuarter，避免无意义双期全表扫描）。
  const [supersededRows, validFilerRows] = await Promise.all([
    prisma.$queryRaw<{ accession: string }[]>`
      WITH eligible_filings AS (
        SELECT
          f.accession, f.filer_cik, f.period_end, f.is_amendment, f.amendment_type,
          ROW_NUMBER() OVER (
            PARTITION BY f.filer_cik, f.period_end
            ORDER BY
              f.filed_at ASC,
              CASE WHEN NOT f.is_amendment AND UPPER(f.submission_type) = '13F-HR' THEN 0 ELSE 1 END ASC,
              COALESCE(f.amendment_no, 0) ASC,
              f.accession ASC
          ) AS seq_asc
        FROM mds.institutional_filing f
        WHERE UPPER(f.submission_type) IN ('13F-HR', '13F-HR/A')
          AND f.period_end = ANY(${comparePeriodDates}::date[])
      ),
      base_seq AS (
        SELECT filer_cik, period_end,
               MAX(seq_asc) FILTER (WHERE NOT (is_amendment AND amendment_type = 'NEW HOLDINGS')) AS base_pos
        FROM eligible_filings
        GROUP BY filer_cik, period_end
      )
      SELECT e.accession
      FROM eligible_filings e
      INNER JOIN base_seq b ON b.filer_cik = e.filer_cik AND b.period_end = e.period_end
      WHERE b.base_pos IS NOT NULL
        AND e.seq_asc <> b.base_pos
        AND NOT (e.seq_asc > b.base_pos AND e.is_amendment AND e.amendment_type = 'NEW HOLDINGS')
    `,
    prisma.$queryRaw<{ period_end: Date; filer_cik: string }[]>`
      WITH eligible_filings AS (
        SELECT
          f.accession, f.filer_cik, f.period_end, f.is_amendment, f.amendment_type,
          f.holdings_loaded, f.source, f.is_confidential_omitted,
          ROW_NUMBER() OVER (
            PARTITION BY f.filer_cik, f.period_end
            ORDER BY
              f.filed_at ASC,
              CASE WHEN NOT f.is_amendment AND UPPER(f.submission_type) = '13F-HR' THEN 0 ELSE 1 END ASC,
              COALESCE(f.amendment_no, 0) ASC,
              f.accession ASC
          ) AS seq_asc
        FROM mds.institutional_filing f
        INNER JOIN mds.institutional_manager m ON m.cik = f.filer_cik
        WHERE UPPER(f.submission_type) IN ('13F-HR', '13F-HR/A')
          AND f.period_end = ANY(${comparePeriodDates}::date[])
          ${scopeFilter}
      ),
      base_seq AS (
        SELECT filer_cik, period_end,
               MAX(seq_asc) FILTER (WHERE NOT (is_amendment AND amendment_type = 'NEW HOLDINGS')) AS base_pos
        FROM eligible_filings
        GROUP BY filer_cik, period_end
      ),
      effective_filings AS (
        SELECT e.accession, e.filer_cik, e.period_end, e.source, e.is_confidential_omitted
        FROM eligible_filings e
        INNER JOIN base_seq b ON b.filer_cik = e.filer_cik AND b.period_end = e.period_end
        WHERE e.holdings_loaded = true
          AND (b.base_pos IS NULL
           OR e.seq_asc = b.base_pos
           OR (e.seq_asc > b.base_pos AND e.is_amendment AND e.amendment_type = 'NEW HOLDINGS'))
      )
      SELECT DISTINCT ef.period_end, ef.filer_cik
      FROM effective_filings ef
      WHERE (ef.source <> 'sec-edgar-xml' AND ef.is_confidential_omitted = false)
         OR EXISTS (
           SELECT 1 FROM mds.institutional_holding h
           WHERE h.accession = ef.accession AND (h.shares > 0 OR h.value > 0)
         )
    `,
  ]);

  const supersededAccs = supersededRows.map((r) => r.accession);
  const validCurCiks: string[] = [];
  const validPrevCiks: string[] = [];
  for (const r of validFilerRows) {
    const p = r.period_end.toISOString().slice(0, 10);
    if (p === targetPeriod) validCurCiks.push(r.filer_cik);
    else if (prevPeriod && p === prevPeriod) validPrevCiks.push(r.filer_cik);
  }
  const filerCount = validCurCiks.length;
  const prevFilerCount = validPrevCiks.length;

  // 只有两期机构基数相近（避免全市场 10,000 家对比仅少数快轨期造成假暴增）才开放跨季增减榜
  const hasPrevQuarter =
    prevPeriod != null &&
    prevFilerCount > 0 &&
    (scope === "featured"
      ? prevFilerCount >= Math.min(5, filerCount)
      : prevFilerCount >= Math.min(MIN_FILER_COVERAGE, filerCount * 0.5));

  const excludeSupersededSql = supersededAccs.length
    ? Prisma.sql`AND NOT (h.accession = ANY(${supersededAccs}::text[]))`
    : Prisma.empty;

  // 第二步：单遍聚合（!hasPrevQuarter 时直接按 symbol 聚合省掉百万行中间表；hasPrevQuarter 时按 (symbol, filer_cik) 单遍 FILTER 聚合省掉 FULL OUTER JOIN）
  const stockAggRows = hasPrevQuarter && prevDate
    ? await prisma.$queryRaw<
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
        WITH paired AS (
          SELECT
            h.symbol,
            h.filer_cik,
            COALESCE(SUM(h.shares) FILTER (WHERE h.period_end = ${targetDate}::date), 0)::double precision AS cur_shares,
            COALESCE(SUM(h.shares) FILTER (WHERE h.period_end = ${prevDate}::date), 0)::double precision AS prev_shares,
            COALESCE(SUM(h.value) FILTER (WHERE h.period_end = ${targetDate}::date), 0)::double precision AS cur_val,
            COALESCE(SUM(h.value) FILTER (WHERE h.period_end = ${prevDate}::date), 0)::double precision AS prev_val
          FROM mds.institutional_holding h
          INNER JOIN mds.institutional_manager m ON m.cik = h.filer_cik
          WHERE h.period_end = ANY(${comparePeriodDates}::date[])
            AND h.symbol IS NOT NULL
            AND h.put_call = ''
            AND h.shares > 0
            ${excludeSupersededSql}
            ${scopeFilter}
          GROUP BY h.symbol, h.filer_cik
        ),
        splits AS (
          SELECT
            symbol,
            EXP(SUM(LN(ratio)))::double precision AS split_factor
          FROM mds.equity_split
          WHERE ex_date > ${prevDate}::date
            AND ex_date <= ${targetDate}::date
            AND ratio > 0
          GROUP BY symbol
        )
        SELECT
          pa.symbol,
          COALESCE(es.name, pa.symbol) AS name,
          es.gics_sector,
          COUNT(*) FILTER (WHERE pa.cur_shares > 0) AS cur_holders,
          COUNT(*) FILTER (WHERE pa.prev_shares > 0) AS prev_holders,
          COALESCE(SUM(pa.cur_val), 0)::double precision AS cur_val,
          COALESCE(SUM(pa.prev_val), 0)::double precision AS prev_val,
          COUNT(*) FILTER (WHERE pa.prev_shares = 0 AND pa.cur_shares > 0 AND pa.filer_cik = ANY(${validPrevCiks}::text[])) AS new_buyers,
          COUNT(*) FILTER (WHERE pa.prev_shares > 0 AND pa.cur_shares > pa.prev_shares * COALESCE(sp.split_factor, 1) * 1.001) AS add_buyers,
          COUNT(*) FILTER (WHERE pa.prev_shares > 0 AND pa.cur_shares > 0 AND pa.cur_shares < pa.prev_shares * COALESCE(sp.split_factor, 1) * 0.999) AS trim_sellers,
          COUNT(*) FILTER (WHERE pa.prev_shares > 0 AND pa.cur_shares = 0 AND pa.filer_cik = ANY(${validCurCiks}::text[])) AS exited_sellers
        FROM paired pa
        LEFT JOIN splits sp ON sp.symbol = pa.symbol
        LEFT JOIN mds.equity_security es ON es.symbol = pa.symbol
        GROUP BY pa.symbol, es.name, es.gics_sector
      `
    : await prisma.$queryRaw<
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
        SELECT
          h.symbol,
          COALESCE(es.name, h.symbol) AS name,
          es.gics_sector,
          COUNT(DISTINCT h.filer_cik) AS cur_holders,
          0::bigint AS prev_holders,
          COALESCE(SUM(h.value), 0)::double precision AS cur_val,
          0::double precision AS prev_val,
          0::bigint AS new_buyers,
          0::bigint AS add_buyers,
          0::bigint AS trim_sellers,
          0::bigint AS exited_sellers
        FROM mds.institutional_holding h
        INNER JOIN mds.institutional_manager m ON m.cik = h.filer_cik
        LEFT JOIN mds.equity_security es ON es.symbol = h.symbol
        WHERE h.period_end = ${targetDate}::date
          AND h.symbol IS NOT NULL
          AND h.put_call = ''
          AND h.shares > 0
          ${excludeSupersededSql}
          ${scopeFilter}
        GROUP BY h.symbol, es.name, es.gics_sector
      `;

  // 复用 stockAggRows 聚合 GICS 行业资金流向（零二次扫表）
  const sectorMap = new Map<string, { cur_val: number; prev_val: number }>();
  for (const r of stockAggRows) {
    if (!r.gics_sector) continue;
    const acc = sectorMap.get(r.gics_sector) ?? { cur_val: 0, prev_val: 0 };
    acc.cur_val += r.cur_val;
    acc.prev_val += r.prev_val;
    sectorMap.set(r.gics_sector, acc);
  }
  const sectorRows = [...sectorMap.entries()].map(([gics_sector, v]) => ({
    gics_sector,
    cur_val: v.cur_val,
    prev_val: v.prev_val,
  }));

  const items: ConsensusStockItem[] = stockAggRows
    .filter((r) => Number(r.cur_holders) >= 2 || Number(r.prev_holders) >= 2)
    .map((r) => {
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

  return {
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
  });
}
