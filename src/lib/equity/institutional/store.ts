/**
 * 13F 机构持仓底座共享写库层（慢轨季度 zip 与快轨 EDGAR XML 共用，零重复 SQL）。
 *
 * 写入顺序约定：
 *   1. institutional_manager（主档）
 *   2. institutional_filing（申报头，PK = accession）
 *   3. institutional_holding（明细，UK = accession, cusip, put_call）
 *   4. sec_cusip_security（新发现 CUSIP 补充）
 *   5. refreshManagerLatestSnapshots（基于生效申报刷新机构最新快照与 AUM Top 100 is_featured）
 */

import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  normalizeCik,
  type AmendmentType,
  type PutCall,
} from "@/lib/quant/thirteenF";
import { CURATED_MANAGERS } from "./featuredManagers";
import {
  selectEffectiveFilings,
  splitFactorBetweenPeriods,
  type FilingHeaderInput,
  type SplitEventInput,
} from "./effectivePortfolio";

const DEFAULT_CHUNK = Math.max(200, Number(process.env.FUNDING_INSERT_CHUNK) || 1500);

export type ManagerUpsertRow = {
  cik: string;
  canonicalName: string;
  city?: string | null;
  stateOrCountry?: string | null;
};

export type FilingUpsertRow = {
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
  holdingsLoaded: boolean;
  source: "sec-13f-dataset" | "sec-edgar-xml";
  primaryDocUrl: string | null;
};

export type HoldingUpsertRow = {
  cusip: string;
  putCall: PutCall;
  symbol: string | null;
  filerCik: string;
  filerName: string | null;
  periodEndIso: string;
  filedAtIso: string;
  submissionType: string;
  isAmendment: boolean;
  shares: number;
  value: number;
  accession: string;
};

export type CusipHintRow = {
  cusip: string;
  symbol: string | null;
  nameOfIssuer: string;
  titleOfClass: string | null;
  securityType: string;
  lastSeenIso: string | null;
};

/** 幂等播种精选明星机构主档（保留已有的 latest* 快照字段，仅刷新精选标签/中英文名/别名） */
export async function seedCuratedManagers(): Promise<number> {
  let count = 0;
  for (const m of CURATED_MANAGERS) {
    const metadata = {
      ...(m.leadManager ? { leadManager: m.leadManager } : {}),
      ...(m.groupKey ? { groupKey: m.groupKey } : {}),
      ...(m.groupLabelZh ? { groupLabelZh: m.groupLabelZh } : {}),
      ...(m.relatedCiks?.length ? { relatedCiks: [...m.relatedCiks] } : {}),
      ...(m.historicalOnly ? { historicalOnly: true } : {}),
    };
    await prisma.institutionalManager.upsert({
      where: { cik: m.cik },
      create: {
        cik: m.cik,
        canonicalName: m.canonicalName,
        displayNameZh: m.displayNameZh,
        displayNameEn: m.displayNameEn,
        aliases: [...m.aliases],
        managerType: m.managerType,
        isCurated: true,
        isFeatured: true,
        featuredRank: m.featuredRank,
        metadata,
      },
      update: {
        displayNameZh: m.displayNameZh,
        displayNameEn: m.displayNameEn,
        aliases: [...m.aliases],
        managerType: m.managerType,
        isCurated: true,
        isFeatured: true,
        featuredRank: m.featuredRank,
        metadata,
      },
    });
    count++;
  }
  return count;
}

/** 批量幂等写入机构主档（不覆盖精选机构的人工中文名/别名/分类） */
export async function upsertManagersBulk(rows: readonly ManagerUpsertRow[]): Promise<number> {
  const dedup = new Map<string, ManagerUpsertRow>();
  for (const r of rows) {
    const cik = normalizeCik(r.cik);
    if (!cik) continue;
    dedup.set(cik, {
      cik,
      canonicalName: (r.canonicalName || cik).slice(0, 256),
      city: r.city?.slice(0, 128) ?? null,
      stateOrCountry: r.stateOrCountry?.slice(0, 64) ?? null,
    });
  }
  const list = [...dedup.values()];
  let written = 0;
  for (let i = 0; i < list.length; i += 500) {
    const chunk = list.slice(i, i + 500);
    const values = chunk.map(
      (r) => Prisma.sql`(${r.cik}, ${r.canonicalName}, ${r.city ?? null}, ${r.stateOrCountry ?? null}, CURRENT_TIMESTAMP)`,
    );
    written += await prisma.$executeRaw`
      INSERT INTO "mds"."institutional_manager"
        ("cik","canonical_name","city","state_or_country","updated_at")
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("cik") DO UPDATE SET
        "canonical_name" = CASE
          WHEN EXCLUDED."canonical_name" <> EXCLUDED."cik" THEN EXCLUDED."canonical_name"
          ELSE "mds"."institutional_manager"."canonical_name"
        END,
        "city" = COALESCE(EXCLUDED."city", "mds"."institutional_manager"."city"),
        "state_or_country" = COALESCE(EXCLUDED."state_or_country", "mds"."institutional_manager"."state_or_country"),
        "updated_at" = CURRENT_TIMESTAMP
    `;
  }
  return written;
}

/** 批量幂等写入 13F 申报头（PK = accession） */
export async function upsertFilingsBulk(rows: readonly FilingUpsertRow[]): Promise<number> {
  let written = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const values = chunk.map(
      (r) =>
        Prisma.sql`(${r.accession}, ${normalizeCik(r.filerCik)}, ${r.filerName.slice(0, 256)}, ${new Date(`${r.periodEndIso}T00:00:00.000Z`)}::date, ${new Date(`${r.filedAtIso}T00:00:00.000Z`)}::date, ${r.submissionType}, ${r.isAmendment}, ${r.amendmentType}, ${r.amendmentNo}, ${r.isConfidentialOmitted}, ${r.tableEntryTotal}, ${r.tableValueTotal}, ${r.holdingsLoaded}, ${r.source}, ${r.primaryDocUrl}, CURRENT_TIMESTAMP)`,
    );
    written += await prisma.$executeRaw`
      INSERT INTO "mds"."institutional_filing"
        ("accession","filer_cik","filer_name","period_end","filed_at","submission_type","is_amendment","amendment_type","amendment_no","is_confidential_omitted","table_entry_total","table_value_total","holdings_loaded","source","primary_doc_url","updated_at")
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("accession") DO UPDATE SET
        "filer_name" = EXCLUDED."filer_name",
        "period_end" = EXCLUDED."period_end",
        "filed_at" = EXCLUDED."filed_at",
        "submission_type" = EXCLUDED."submission_type",
        "is_amendment" = EXCLUDED."is_amendment",
        "amendment_type" = COALESCE(EXCLUDED."amendment_type", "mds"."institutional_filing"."amendment_type"),
        "amendment_no" = COALESCE(EXCLUDED."amendment_no", "mds"."institutional_filing"."amendment_no"),
        "is_confidential_omitted" = EXCLUDED."is_confidential_omitted" OR "mds"."institutional_filing"."is_confidential_omitted",
        "table_entry_total" = COALESCE(EXCLUDED."table_entry_total", "mds"."institutional_filing"."table_entry_total"),
        "table_value_total" = COALESCE(EXCLUDED."table_value_total", "mds"."institutional_filing"."table_value_total"),
        "holdings_loaded" = EXCLUDED."holdings_loaded" OR "mds"."institutional_filing"."holdings_loaded",
        "source" = CASE
          WHEN EXCLUDED."source" = 'sec-13f-dataset' THEN 'sec-13f-dataset'
          ELSE "mds"."institutional_filing"."source"
        END,
        "primary_doc_url" = COALESCE(EXCLUDED."primary_doc_url", "mds"."institutional_filing"."primary_doc_url"),
        "updated_at" = CURRENT_TIMESTAMP
    `;
  }
  return written;
}

/** 批量幂等写入 13F 持仓明细（UK = accession, cusip, put_call） */
export async function upsertHoldingsBulk(rows: readonly HoldingUpsertRow[]): Promise<number> {
  let written = 0;
  for (let i = 0; i < rows.length; i += DEFAULT_CHUNK) {
    const chunk = rows.slice(i, i + DEFAULT_CHUNK);
    const values = chunk.map(
      (r) =>
        Prisma.sql`(${randomUUID()}::uuid, ${r.cusip}, ${r.putCall}, ${r.symbol}, ${normalizeCik(r.filerCik)}, ${r.filerName?.slice(0, 256) ?? null}, ${new Date(`${r.periodEndIso}T00:00:00.000Z`)}::date, ${new Date(`${r.filedAtIso}T00:00:00.000Z`)}::date, ${r.submissionType}, ${r.isAmendment}, ${r.shares}, ${r.value}, ${r.accession}, CURRENT_TIMESTAMP)`,
    );
    written += await prisma.$executeRaw`
      INSERT INTO "mds"."institutional_holding"
        ("id","cusip","put_call","symbol","filer_cik","filer_name","period_end","filed_at","submission_type","is_amendment","shares","value","accession","updated_at")
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("accession","cusip","put_call") DO UPDATE SET
        "symbol" = COALESCE(EXCLUDED."symbol", "mds"."institutional_holding"."symbol"),
        "filer_name" = COALESCE(EXCLUDED."filer_name", "mds"."institutional_holding"."filer_name"),
        "shares" = EXCLUDED."shares",
        "value" = EXCLUDED."value",
        "filed_at" = EXCLUDED."filed_at",
        "period_end" = EXCLUDED."period_end",
        "updated_at" = CURRENT_TIMESTAMP
    `;
  }
  return written;
}

/** 仅补充尚未在 mds.sec_cusip_security 中登记的 CUSIP 原名（不覆盖已有高精度桥接记录） */
export async function upsertMissingCusipHints(rows: readonly CusipHintRow[]): Promise<number> {
  const dedup = new Map<string, CusipHintRow>();
  for (const r of rows) {
    const c = r.cusip.trim().toUpperCase();
    if (!c) continue;
    if (!dedup.has(c)) dedup.set(c, { ...r, cusip: c });
  }
  const list = [...dedup.values()];
  let written = 0;
  for (let i = 0; i < list.length; i += 500) {
    const chunk = list.slice(i, i + 500);
    const values = chunk.map(
      (r) =>
        Prisma.sql`(${r.cusip}, ${r.symbol}, ${(r.nameOfIssuer || r.cusip).slice(0, 256)}, ${r.titleOfClass?.slice(0, 128) ?? null}, ${r.securityType}, ${r.symbol ? "bridge" : "unmatched"}, ${r.lastSeenIso ? Prisma.sql`${new Date(`${r.lastSeenIso}T00:00:00.000Z`)}::date` : Prisma.sql`NULL`}, CURRENT_TIMESTAMP)`,
    );
    written += await prisma.$executeRaw`
      INSERT INTO "mds"."sec_cusip_security"
        ("cusip","symbol","name_of_issuer","title_of_class","security_type","match_method","last_seen_period","updated_at")
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("cusip") DO UPDATE SET
        "symbol" = COALESCE("mds"."sec_cusip_security"."symbol", EXCLUDED."symbol"),
        "last_seen_period" = GREATEST("mds"."sec_cusip_security"."last_seen_period", EXCLUDED."last_seen_period"),
        "updated_at" = CURRENT_TIMESTAMP
    `;
  }
  return written;
}

/**
 * 批量读取指定报告期末日的全市场收盘价（mds.equity_daily_bar.close，现拆股刻度）
 * 与对应 periodEnd → 当前的拆股乘数，供 13F 快/慢轨入库与历史修库脚本做 $1 vs $1,000 单位归一。
 */
export async function loadPeriodValueScaleRefs(
  periodEndIsos: readonly string[],
): Promise<Map<string, { closeBySymbol: Map<string, number>; splitFactorBySymbol: Map<string, number> }>> {
  const uniq = [...new Set(periodEndIsos.map((p) => p.trim()).filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p)))].sort();
  const out = new Map<string, { closeBySymbol: Map<string, number>; splitFactorBySymbol: Map<string, number> }>();
  if (!uniq.length) return out;

  const minPeriod = uniq[0]!;
  const periodDates = uniq.map((p) => new Date(`${p}T00:00:00.000Z`));

  const [barRows, splitRows] = await Promise.all([
    prisma.$queryRaw<{ period_end: Date; symbol: string; close: number }[]>`
      WITH p_list AS (SELECT unnest(${periodDates}::date[]) AS period_end)
      SELECT DISTINCT ON (p.period_end, b.symbol)
        p.period_end, b.symbol, b.close
      FROM p_list p
      INNER JOIN mds.equity_daily_bar b
        ON b.date <= p.period_end
       AND b.date >= p.period_end - INTERVAL '10 days'
       AND b.close >= 0.5
      ORDER BY p.period_end, b.symbol, b.date DESC
    `,
    prisma.equitySplit.findMany({
      where: { exDate: { gt: new Date(`${minPeriod}T00:00:00.000Z`) } },
      orderBy: [{ symbol: "asc" }, { exDate: "asc" }],
      select: { symbol: true, exDate: true, ratio: true },
    }),
  ]);

  const splitsBySymbol = new Map<string, SplitEventInput[]>();
  for (const s of splitRows) {
    const up = s.symbol.toUpperCase();
    const arr = splitsBySymbol.get(up) ?? [];
    arr.push({ exIso: s.exDate.toISOString().slice(0, 10), ratio: s.ratio });
    splitsBySymbol.set(up, arr);
  }

  for (const p of uniq) {
    const splitFactorBySymbol = new Map<string, number>();
    for (const [sym, list] of splitsBySymbol.entries()) {
      const sf = splitFactorBetweenPeriods(list, p, "9999-12-31");
      if (sf !== 1) splitFactorBySymbol.set(sym, sf);
    }
    out.set(p, { closeBySymbol: new Map(), splitFactorBySymbol });
  }

  for (const r of barRows) {
    const p = r.period_end.toISOString().slice(0, 10);
    const ref = out.get(p);
    if (ref && Number.isFinite(r.close) && r.close >= 0.5) {
      ref.closeBySymbol.set(r.symbol.toUpperCase(), r.close);
    }
  }

  return out;
}

/** 读取全库 CUSIP→symbol 映射（主读 sec_cusip_security，辅以 equity_security.cusip 兜底） */
export async function loadCusipToSymbolMap(): Promise<Map<string, string>> {
  const [dictRows, secRows] = await Promise.all([
    prisma.secCusipSecurity.findMany({
      where: { symbol: { not: null } },
      select: { cusip: true, symbol: true },
    }),
    prisma.equitySecurity.findMany({
      where: { cusip: { not: null } },
      select: { cusip: true, symbol: true },
    }),
  ]);
  const map = new Map<string, string>();
  for (const s of secRows) {
    if (s.cusip) map.set(s.cusip.toUpperCase(), s.symbol);
  }
  for (const d of dictRows) {
    if (d.symbol) map.set(d.cusip.toUpperCase(), d.symbol);
  }
  return map;
}

/** 读取当前全库重点机构 CIK 集合（isCurated=true ∪ isFeatured=true） */
export async function loadFeaturedCikSet(): Promise<Set<string>> {
  const rows = await prisma.institutionalManager.findMany({
    where: { OR: [{ isCurated: true }, { isFeatured: true }] },
    select: { cik: true },
  });
  return new Set(rows.map((r) => r.cik));
}

/**
 * 刷新机构的最新生效报告期快照（latestPeriodEnd / latestFiledAt / latestTotalValue / latestHoldingsCount），
 * 并按「isCurated ∪ 最新规模 Top 100」自动更新 isFeatured 标记（绝不清除 isCurated）。
 */
export async function refreshManagerLatestSnapshots(opts?: {
  ciks?: readonly string[];
  refreshTop100Featured?: boolean;
}): Promise<{ updatedManagers: number; top100Marked: number }> {
  const cikFilter = opts?.ciks?.length ? opts.ciks.map(normalizeCik).filter(Boolean) : null;

  // 1) 为目标机构找到各自最新有效报告期（优先 holdings_loaded=true，若尚无则回退任意 13F-HR / 13F-HR/A）
  const latestPeriods = cikFilter
    ? await prisma.$queryRaw<{ filer_cik: string; max_period: Date }[]>`
        SELECT
          filer_cik,
          COALESCE(MAX(period_end) FILTER (WHERE holdings_loaded = true), MAX(period_end)) AS max_period
        FROM mds.institutional_filing
        WHERE submission_type IN ('13F-HR', '13F-HR/A')
          AND filer_cik = ANY(${cikFilter}::text[])
        GROUP BY filer_cik
      `
    : await prisma.$queryRaw<{ filer_cik: string; max_period: Date }[]>`
        SELECT
          filer_cik,
          COALESCE(MAX(period_end) FILTER (WHERE holdings_loaded = true), MAX(period_end)) AS max_period
        FROM mds.institutional_filing
        WHERE submission_type IN ('13F-HR', '13F-HR/A')
        GROUP BY filer_cik
      `;

  if (!latestPeriods.length) return { updatedManagers: 0, top100Marked: 0 };

  const maxPeriodByCik = new Map(
    latestPeriods.map((r) => [r.filer_cik, r.max_period.toISOString().slice(0, 10)]),
  );
  const targetCiks = [...maxPeriodByCik.keys()];
  let updatedManagers = 0;

  // 2) 分批拉取这些机构各自最新报告期的全部申报头，调用 selectEffectiveFilings 准确计算生效总市值
  for (let i = 0; i < targetCiks.length; i += 400) {
    const batchCiks = targetCiks.slice(i, i + 400);
    const filings = await prisma.institutionalFiling.findMany({
      where: {
        filerCik: { in: batchCiks },
        submissionType: { in: ["13F-HR", "13F-HR/A"] },
      },
      select: {
        accession: true,
        filerCik: true,
        filerName: true,
        periodEnd: true,
        filedAt: true,
        submissionType: true,
        isAmendment: true,
        amendmentType: true,
        amendmentNo: true,
        isConfidentialOmitted: true,
        tableEntryTotal: true,
        tableValueTotal: true,
      },
    });

    const grouped = new Map<string, FilingHeaderInput[]>();
    for (const f of filings) {
      const pIso = f.periodEnd.toISOString().slice(0, 10);
      if (maxPeriodByCik.get(f.filerCik) !== pIso) continue;
      const list = grouped.get(f.filerCik) ?? [];
      list.push({
        accession: f.accession,
        filerCik: f.filerCik,
        filerName: f.filerName,
        periodEndIso: pIso,
        filedAtIso: f.filedAt.toISOString().slice(0, 10),
        submissionType: f.submissionType,
        isAmendment: f.isAmendment,
        amendmentType: (f.amendmentType as AmendmentType | null) ?? null,
        amendmentNo: f.amendmentNo,
        isConfidentialOmitted: f.isConfidentialOmitted,
        tableEntryTotal: f.tableEntryTotal,
        tableValueTotal: f.tableValueTotal,
      });
      grouped.set(f.filerCik, list);
    }

    const updates: {
      cik: string;
      periodIso: string;
      filedIso: string;
      totalVal: number | null;
      entryTotal: number | null;
    }[] = [];

    for (const [cik, list] of grouped) {
      const sel = selectEffectiveFilings(list);
      if (!sel.effectiveFilings.length || !sel.latestFiledAtIso) continue;
      updates.push({
        cik,
        periodIso: maxPeriodByCik.get(cik)!,
        filedIso: sel.latestFiledAtIso,
        totalVal: sel.officialTotalValue,
        entryTotal: sel.officialEntryTotal,
      });
    }

    if (updates.length) {
      const values = updates.map(
        (u) =>
          Prisma.sql`(${u.cik}, ${new Date(`${u.periodIso}T00:00:00.000Z`)}::date, ${new Date(`${u.filedIso}T00:00:00.000Z`)}::date, ${u.totalVal}::double precision, ${u.entryTotal}::integer)`,
      );
      updatedManagers += await prisma.$executeRaw`
        UPDATE "mds"."institutional_manager" AS m
        SET
          "latest_period_end" = v.period_end,
          "latest_filed_at" = v.filed_at,
          "latest_total_value" = COALESCE(v.total_val, m."latest_total_value"),
          "latest_holdings_count" = COALESCE(v.entry_total, m."latest_holdings_count"),
          "updated_at" = CURRENT_TIMESTAMP
        FROM (VALUES ${Prisma.join(values)}) AS v(cik, period_end, filed_at, total_val, entry_total)
        WHERE m."cik" = v.cik
      `;
    }
  }

  let top100Marked = 0;
  if (opts?.refreshTop100Featured) {
    // 仅在近期活跃申报机构（距全库最新报告期 ≤ 1 年）中取 AUM Top 100 叠加 is_featured
    const topRows = await prisma.$queryRaw<{ cik: string }[]>`
      WITH latest AS (
        SELECT MAX(latest_period_end) AS max_p FROM mds.institutional_manager
      )
      SELECT m.cik
      FROM mds.institutional_manager m, latest
      WHERE m.latest_total_value IS NOT NULL
        AND m.latest_total_value > 0
        AND (latest.max_p IS NULL OR m.latest_period_end >= latest.max_p - INTERVAL '370 days')
      ORDER BY m.latest_total_value DESC
      LIMIT 100
    `;
    const topCiks = topRows.map((r) => r.cik);
    // 非 curated 且跌出 Top 100 的机构取消 is_featured；curated 永久保持 is_featured=true
    await prisma.$executeRaw`
      UPDATE "mds"."institutional_manager"
      SET "is_featured" = "is_curated", "updated_at" = CURRENT_TIMESTAMP
      WHERE "is_featured" = true AND "is_curated" = false
    `;
    if (topCiks.length) {
      top100Marked = await prisma.$executeRaw`
        UPDATE "mds"."institutional_manager"
        SET "is_featured" = true, "updated_at" = CURRENT_TIMESTAMP
        WHERE "cik" = ANY(${topCiks}::text[])
      `;
    }
  }

  return { updatedManagers, top100Marked };
}
