import { prisma } from "@/lib/prisma";
import { GICS_SECTOR_DEFS, type GicsSector } from "@/lib/equity/gicsCatalog";
import { GICS_SUB_INDUSTRIES, getIndustryByCode, lookupSubIndustry } from "@/lib/equity/gicsIndustryCatalog";
import {
  VALUATION_ARCHETYPES,
  buildStockDataValuationHref,
  cleanGicsNameEn,
  getIndustryNameZh,
  getSubIndustryNameZh,
  listStaticIndustryValuationNodes,
  resolveIndustryValuation,
  resolveSubIndustryValuation,
  type ResolvedValuationGuide,
  type ValuationArchetype,
} from "@/lib/equity/industryValuationCatalog";
import { getIndicator, normalizeParams } from "@/lib/equity/stockData/indicatorRegistry";
import { queryStockData } from "@/lib/equity/stockData/query";
import { systemTemplates } from "@/lib/equity/stockData/templates";
import { MAX_SYMBOLS, type ColumnSpec } from "@/lib/equity/stockData/types";
import { createBoundedCache } from "@/lib/observability/boundedCache";

export type ValuationCompanySummary = {
  symbol: string;
  name: string;
  marketCap: number | null;
  subIndustryCode: string | null;
};

export type SubIndustryValuationNode = {
  code: string;
  nameEn: string;
  nameZh: string;
  poolId: string;
  stockDataHref: string;
  valuation: ResolvedValuationGuide;
  companies: ValuationCompanySummary[];
};

export type IndustryValuationNode = {
  code: string;
  nameEn: string;
  nameZh: string;
  sector: GicsSector;
  sectorNameZh: string;
  etf: string;
  industryGroup: string;
  style: "cyclical" | "defensive" | "both";
  poolId: string;
  stockDataHref: string;
  valuation: ResolvedValuationGuide;
  constituentCount: number;
  subIndustries: SubIndustryValuationNode[];
  /** 未能匹配到规范 8 位子行业码的少量成分兜底保留在三级行业下，不丢公司 */
  unclassifiedCompanies: ValuationCompanySummary[];
};

export type SectorValuationGroup = {
  sector: GicsSector;
  nameZh: string;
  etf: string;
  industryCount: number;
  constituentCount: number;
  industries: IndustryValuationNode[];
};

export type IndustryValuationOverviewResponse = {
  archetypes: readonly ValuationArchetype[];
  sectors: SectorValuationGroup[];
  totalClassifiedCompanies: number;
  generatedAt: string;
};

export type IndustryCompanySnapshotsResponse = {
  industryCode: string;
  /** symbol → { indicatorId → 数值 | null } */
  metricsBySymbol: Record<string, Record<string, number | null>>;
  generatedAt: string;
};

const overviewCache = createBoundedCache<IndustryValuationOverviewResponse>({
  name: "equity:industry-valuation-overview",
  maxEntries: 2,
  ttlMs: 5 * 60_000,
});

const snapshotCache = createBoundedCache<IndustryCompanySnapshotsResponse>({
  name: "equity:industry-valuation-snapshots",
  maxEntries: 80,
  ttlMs: 5 * 60_000,
});

export async function loadIndustryValuationOverview(): Promise<IndustryValuationOverviewResponse> {
  const cached = overviewCache.get("sp500");
  if (cached) return cached;

  const securities = await prisma.equitySecurity.findMany({
    where: { gicsSector: { not: null }, gicsIndustryCode: { not: null } },
    orderBy: [{ marketCap: { sort: "desc", nulls: "last" } }, { symbol: "asc" }],
    select: {
      symbol: true,
      name: true,
      marketCap: true,
      gicsSector: true,
      gicsIndustryCode: true,
      gicsSubIndustry: true,
    },
  });

  const byIndustry = new Map<string, ValuationCompanySummary[]>();
  for (const row of securities) {
    if (!row.gicsIndustryCode) continue;
    const subCode = row.gicsSubIndustry ? lookupSubIndustry(row.gicsSubIndustry) : null;
    const item: ValuationCompanySummary = {
      symbol: row.symbol.replace(".", "-"),
      name: row.name,
      marketCap: row.marketCap,
      subIndustryCode: subCode,
    };
    const list = byIndustry.get(row.gicsIndustryCode) ?? [];
    list.push(item);
    byIndustry.set(row.gicsIndustryCode, list);
  }

  const staticNodes = listStaticIndustryValuationNodes();
  const nodesBySector = new Map<GicsSector, IndustryValuationNode[]>();

  for (const st of staticNodes) {
    const members = byIndustry.get(st.code) ?? [];
    const validSubCodes = new Set(st.subIndustries.map((s) => s.code));
    const subBuckets = new Map<string, ValuationCompanySummary[]>();
    const unclassified: ValuationCompanySummary[] = [];

    for (const m of members) {
      if (m.subIndustryCode && validSubCodes.has(m.subIndustryCode)) {
        const arr = subBuckets.get(m.subIndustryCode) ?? [];
        arr.push(m);
        subBuckets.set(m.subIndustryCode, arr);
      } else {
        unclassified.push(m);
      }
    }

    const node: IndustryValuationNode = {
      ...st,
      constituentCount: members.length,
      subIndustries: st.subIndustries.map((sub) => ({
        ...sub,
        companies: subBuckets.get(sub.code) ?? [],
      })),
      unclassifiedCompanies: unclassified,
    };

    const sList = nodesBySector.get(st.sector) ?? [];
    sList.push(node);
    nodesBySector.set(st.sector, sList);
  }

  let totalClassifiedCompanies = 0;
  const sectors: SectorValuationGroup[] = GICS_SECTOR_DEFS.map((sDef) => {
    const industries = nodesBySector.get(sDef.sector) ?? [];
    const constituentCount = industries.reduce((acc, ind) => acc + ind.constituentCount, 0);
    totalClassifiedCompanies += constituentCount;
    return {
      sector: sDef.sector,
      nameZh: sDef.nameZh,
      etf: sDef.etf,
      industryCount: industries.length,
      constituentCount,
      industries,
    };
  });

  const response: IndustryValuationOverviewResponse = {
    archetypes: VALUATION_ARCHETYPES,
    sectors,
    totalClassifiedCompanies,
    generatedAt: new Date().toISOString(),
  };
  overviewCache.set("sp500", response);
  return response;
}

/**
 * 读取单个三级行业下全部成分股的专属估值快照值（只读数据库，完全复用 queryStockData 口径）。
 * 若某三级行业内包含子行业估值覆盖，则取主原型与子行业覆盖原型所需指标的并集一次性计算。
 */
export async function loadIndustryCompanySnapshots(
  industryCode: string,
): Promise<IndustryCompanySnapshotsResponse | null> {
  const ind = getIndustryByCode(industryCode);
  if (!ind) return null;

  const cached = snapshotCache.get(ind.code);
  if (cached) return cached;

  const rows = await prisma.equitySecurity.findMany({
    where: { gicsIndustryCode: ind.code },
    orderBy: [{ marketCap: { sort: "desc", nulls: "last" } }, { symbol: "asc" }],
    select: { symbol: true },
  });
  const symbols = rows.map((r) => r.symbol.replace(".", "-"));
  if (!symbols.length) {
    const empty: IndustryCompanySnapshotsResponse = {
      industryCode: ind.code,
      metricsBySymbol: {},
      generatedAt: new Date().toISOString(),
    };
    snapshotCache.set(ind.code, empty);
    return empty;
  }

  // 收集该三级行业及其所有四级子行业快照指标 ID 的并集
  const indicatorIds = new Set<string>();
  const baseVal = resolveIndustryValuation(ind.code);
  for (const m of baseVal.archetype.snapshotMetrics) indicatorIds.add(m.indicatorId);
  for (const sub of GICS_SUB_INDUSTRIES) {
    if (sub.industryCode !== ind.code) continue;
    const subVal = resolveSubIndustryValuation(ind.code, sub.subIndustryCode);
    for (const m of subVal.archetype.snapshotMetrics) indicatorIds.add(m.indicatorId);
  }

  const columns: ColumnSpec[] = [...indicatorIds].flatMap((id, idx) => {
    const def = getIndicator(id);
    if (!def) return [];
    const baseParams = def.params.includes("period") ? { period: { kind: "latestQ" as const } } : {};
    return [{ key: `m${idx}`, indicatorId: id, params: normalizeParams(def, baseParams) }];
  });

  const metricsBySymbol: Record<string, Record<string, number | null>> = {};
  for (let offset = 0; offset < symbols.length; offset += MAX_SYMBOLS) {
    const chunk = symbols.slice(offset, offset + MAX_SYMBOLS);
    const data = await queryStockData(chunk, columns, [], { dbOnly: true });
    for (const r of data.rows) {
      const entry: Record<string, number | null> = {};
      for (const col of columns) {
        const cell = r.cells[col.key];
        entry[col.indicatorId] = cell?.s === "ok" && typeof cell.v === "number" && Number.isFinite(cell.v) ? cell.v : null;
      }
      metricsBySymbol[r.symbol] = entry;
    }
  }

  const res: IndustryCompanySnapshotsResponse = {
    industryCode: ind.code,
    metricsBySymbol,
    generatedAt: new Date().toISOString(),
  };
  snapshotCache.set(ind.code, res);
  return res;
}

/** 供 Research MCP get_industry_valuation_guide 按 symbol / subIndustryCode / industryCode / sector 查询估值指南与可直接调用的 query_stock_data 列配置 */
export async function queryIndustryValuationGuideForMcp(input: {
  symbol?: string;
  industryCode?: string;
  subIndustryCode?: string;
  sector?: GicsSector;
}) {
  let seq = 0;
  const templates = new Map(systemTemplates(() => `c${++seq}`).map((t) => [t.id, t]));

  const formatTemplateColumns = (templateId: string) => {
    const tpl = templates.get(templateId);
    if (!tpl) return [];
    return tpl.columns.map((c) => ({
      indicatorId: c.indicatorId,
      label: getIndicator(c.indicatorId)?.label ?? c.indicatorId,
      params: c.params,
    }));
  };

  if (input.symbol) {
    const normalized = input.symbol.trim().toUpperCase();
    const alt = normalized.includes("-") ? normalized.replace("-", ".") : normalized;
    const sec = await prisma.equitySecurity.findFirst({
      where: { symbol: { in: [normalized, alt] } },
      select: {
        symbol: true,
        name: true,
        marketCap: true,
        gicsSector: true,
        gicsIndustryGroup: true,
        gicsIndustry: true,
        gicsIndustryCode: true,
        gicsSubIndustry: true,
      },
    });
    if (!sec || !sec.gicsIndustryCode) {
      return {
        found: false as const,
        symbol: normalized,
        reason: sec
          ? "该标的当前无 GICS 四级行业标签（一期仅覆盖标普 500 成分股），可改传 industryCode 或 subIndustryCode 查询行业估值框架。"
          : "未在证券主档中找到该标的。",
      };
    }
    const ind = getIndustryByCode(sec.gicsIndustryCode);
    const subCode = sec.gicsSubIndustry ? lookupSubIndustry(sec.gicsSubIndustry) : null;
    const sub = subCode ? GICS_SUB_INDUSTRIES.find((s) => s.subIndustryCode === subCode) ?? null : null;
    const guide = resolveSubIndustryValuation(sec.gicsIndustryCode, subCode);
    const poolId = subCode ? `subindustry:${subCode}` : `industry:${sec.gicsIndustryCode}`;
    const peerRows = await prisma.equitySecurity.findMany({
      where: { gicsIndustryCode: sec.gicsIndustryCode },
      orderBy: [{ marketCap: { sort: "desc", nulls: "last" } }, { symbol: "asc" }],
      select: { symbol: true, name: true, marketCap: true, gicsSubIndustry: true },
      take: 30,
    });
    const peers = (subCode
      ? peerRows.filter((r) => r.gicsSubIndustry && lookupSubIndustry(r.gicsSubIndustry) === subCode)
      : peerRows
    ).slice(0, 15);

    return {
      found: true as const,
      target: {
        symbol: sec.symbol.replace(".", "-"),
        name: sec.name,
        sector: sec.gicsSector,
        industryCode: sec.gicsIndustryCode,
        industryNameEn: ind ? cleanGicsNameEn(ind.nameEn) : sec.gicsIndustry,
        industryNameZh: ind ? getIndustryNameZh(ind.code, ind.nameEn) : sec.gicsIndustry,
        subIndustryCode: subCode,
        subIndustryNameEn: sub ? cleanGicsNameEn(sub.subIndustry) : sec.gicsSubIndustry,
        subIndustryNameZh: sub ? getSubIndustryNameZh(sub.subIndustryCode, sub.subIndustry) : sec.gicsSubIndustry,
      },
      valuation: {
        archetypeId: guide.archetype.id,
        archetypeName: guide.archetype.name,
        isSubIndustryOverride: guide.isOverridden,
        primaryMethod: guide.archetype.primaryMethod,
        secondaryMethod: guide.archetype.secondaryMethod,
        rationale: guide.archetype.rationale,
        pitfalls: guide.archetype.pitfalls,
        industryNote: guide.customNote,
        keyDrivers: guide.archetype.keyDrivers,
      },
      stockDataTemplate: {
        templateId: guide.archetype.templateId,
        templateName: guide.archetype.templateName,
        poolId,
        stockDataPath: buildStockDataValuationHref(poolId, guide.archetype.templateId),
        recommendedQueryColumns: formatTemplateColumns(guide.archetype.templateId),
      },
      peers: peers.map((p) => ({
        symbol: p.symbol.replace(".", "-"),
        name: p.name,
        marketCap: p.marketCap,
      })),
    };
  }

  if (input.subIndustryCode) {
    const sub = GICS_SUB_INDUSTRIES.find((s) => s.subIndustryCode === input.subIndustryCode);
    if (!sub) return { found: false as const, reason: `未知 GICS 8 位四级子行业代码: ${input.subIndustryCode}` };
    const guide = resolveSubIndustryValuation(sub.industryCode, sub.subIndustryCode);
    const poolId = `subindustry:${sub.subIndustryCode}`;
    const rows = await prisma.equitySecurity.findMany({
      where: { gicsIndustryCode: sub.industryCode },
      orderBy: [{ marketCap: { sort: "desc", nulls: "last" } }, { symbol: "asc" }],
      select: { symbol: true, name: true, marketCap: true, gicsSubIndustry: true },
    });
    const peers = rows
      .filter((r) => r.gicsSubIndustry && lookupSubIndustry(r.gicsSubIndustry) === sub.subIndustryCode)
      .slice(0, 20);
    return {
      found: true as const,
      subIndustry: {
        sector: sub.sector,
        industryCode: sub.industryCode,
        industryNameEn: cleanGicsNameEn(sub.industry),
        industryNameZh: getIndustryNameZh(sub.industryCode, sub.industry),
        subIndustryCode: sub.subIndustryCode,
        subIndustryNameEn: cleanGicsNameEn(sub.subIndustry),
        subIndustryNameZh: getSubIndustryNameZh(sub.subIndustryCode, sub.subIndustry),
      },
      valuation: {
        archetypeId: guide.archetype.id,
        archetypeName: guide.archetype.name,
        isSubIndustryOverride: guide.isOverridden,
        primaryMethod: guide.archetype.primaryMethod,
        secondaryMethod: guide.archetype.secondaryMethod,
        rationale: guide.archetype.rationale,
        pitfalls: guide.archetype.pitfalls,
        industryNote: guide.customNote,
        keyDrivers: guide.archetype.keyDrivers,
      },
      stockDataTemplate: {
        templateId: guide.archetype.templateId,
        templateName: guide.archetype.templateName,
        poolId,
        stockDataPath: buildStockDataValuationHref(poolId, guide.archetype.templateId),
        recommendedQueryColumns: formatTemplateColumns(guide.archetype.templateId),
      },
      constituents: peers.map((p) => ({
        symbol: p.symbol.replace(".", "-"),
        name: p.name,
        marketCap: p.marketCap,
      })),
    };
  }

  if (input.industryCode) {
    const ind = getIndustryByCode(input.industryCode);
    if (!ind) return { found: false as const, reason: `未知 GICS 6 位三级行业代码: ${input.industryCode}` };
    const node = listStaticIndustryValuationNodes(ind.sector).find((n) => n.code === ind.code)!;
    const rows = await prisma.equitySecurity.findMany({
      where: { gicsIndustryCode: ind.code },
      orderBy: [{ marketCap: { sort: "desc", nulls: "last" } }, { symbol: "asc" }],
      select: { symbol: true, name: true, marketCap: true, gicsSubIndustry: true },
      take: 30,
    });
    return {
      found: true as const,
      industry: {
        sector: node.sector,
        sectorNameZh: node.sectorNameZh,
        etf: node.etf,
        industryCode: node.code,
        industryNameEn: node.nameEn,
        industryNameZh: node.nameZh,
        style: node.style,
      },
      valuation: {
        archetypeId: node.valuation.archetype.id,
        archetypeName: node.valuation.archetype.name,
        primaryMethod: node.valuation.archetype.primaryMethod,
        secondaryMethod: node.valuation.archetype.secondaryMethod,
        rationale: node.valuation.archetype.rationale,
        pitfalls: node.valuation.archetype.pitfalls,
        industryNote: node.valuation.customNote,
        keyDrivers: node.valuation.archetype.keyDrivers,
      },
      stockDataTemplate: {
        templateId: node.valuation.archetype.templateId,
        templateName: node.valuation.archetype.templateName,
        poolId: node.poolId,
        stockDataPath: node.stockDataHref,
        recommendedQueryColumns: formatTemplateColumns(node.valuation.archetype.templateId),
      },
      subIndustries: node.subIndustries.map((s) => ({
        subIndustryCode: s.code,
        nameEn: s.nameEn,
        nameZh: s.nameZh,
        archetypeId: s.valuation.archetype.id,
        primaryMethod: s.valuation.archetype.primaryMethod,
        isOverridden: s.valuation.isOverridden,
        overrideNote: s.valuation.isOverridden ? s.valuation.customNote : null,
        stockDataPath: s.stockDataHref,
      })),
      constituents: rows.map((p) => ({
        symbol: p.symbol.replace(".", "-"),
        name: p.name,
        marketCap: p.marketCap,
        subIndustry: p.gicsSubIndustry,
      })),
    };
  }

  // 按 sector 或返回全市场 11 大行业 → 74 三级行业估值目录摘要
  const nodes = listStaticIndustryValuationNodes(input.sector);
  return {
    found: true as const,
    scope: input.sector ?? "all",
    industries: nodes.map((n) => ({
      sector: n.sector,
      sectorNameZh: n.sectorNameZh,
      etf: n.etf,
      industryCode: n.code,
      nameEn: n.nameEn,
      nameZh: n.nameZh,
      archetypeId: n.valuation.archetype.id,
      badge: n.valuation.archetype.badge,
      primaryMethod: n.valuation.archetype.primaryMethod,
      templateId: n.valuation.archetype.templateId,
      stockDataPath: n.stockDataHref,
      subIndustryOverrides: n.subIndustries
        .filter((s) => s.valuation.isOverridden)
        .map((s) => ({
          subIndustryCode: s.code,
          nameEn: s.nameEn,
          nameZh: s.nameZh,
          archetypeId: s.valuation.archetype.id,
          primaryMethod: s.valuation.archetype.primaryMethod,
          templateId: s.valuation.archetype.templateId,
        })),
    })),
  };
}
