/**
 * 13F 重点机构 EDGAR XML 快轨直抓（披露日当天直出，与慢轨同表幂等去重）。
 *
 * 复用 `src/lib/equity/secEdgar.ts` 的限速、重试与 submissions 发现能力：
 * 1. 默认同步库内所有 `is_featured=true`（明星名单 ∪ AUM Top 100）且非 historicalOnly 的活跃机构；
 * 2. 跳过库中 `holdings_loaded=true` 的已有 accession（除非传 `--force`）；
 * 3. 拉取原始 `primary_doc.xml` 与 `infotable.xml`，保留该机构 100% 全部持仓（含期权 CALL/PUT 与未映射 CUSIP），
 *    写入同一套 `institutional_manager` / `institutional_filing` / `institutional_holding` / `sec_cusip_security`；
 * 4. 季度末 SEC 官方 13F Data Set zip 发布后，慢轨以同一 accession 幂等覆盖校准，零重复数据。
 *
 * Usage:
 *   npm run equity:sync-13f-featured -- --latest                     # 每日巡检（近 180 天、每家最多 2 份新报）
 *   npm run equity:sync-13f-featured -- --since=2024-01-01 --curated-only --max-filings=8
 *   npm run equity:sync-13f-featured -- --ciks=0001067983,0001759760 --since=2024-01-01
 */
import { prisma } from "../../src/lib/prisma";
import { discoverSecFilings, fetchSecJson, fetchSecText } from "../../src/lib/equity/secEdgar";
import {
  classifySecurityType,
  isValidCusip,
  normalizeCik,
  sec13fFilingIndexUrl,
} from "../../src/lib/quant/thirteenF";
import {
  find13fInfoTableXmlName,
  parseInfoTableXml,
  parsePrimaryDocXml,
  type SecDirectoryItem,
} from "../../src/lib/equity/institutional/parse13fXml";
import { detectAccessionValueScale } from "../../src/lib/equity/institutional/valueScale";
import {
  loadCusipToSymbolMap,
  loadPeriodValueScaleRefs,
  refreshManagerLatestSnapshots,
  seedCuratedManagers,
  upsertFilingsBulk,
  upsertHoldingsBulk,
  upsertManagersBulk,
  upsertMissingCusipHints,
  type CusipHintRow,
  type HoldingUpsertRow,
} from "../../src/lib/equity/institutional/store";

const HOLDINGS_FORMS = new Set(["13F-HR", "13F-HR/A"]);

function argValue(name: string): string | undefined {
  const kv = process.argv.find((a) => a.startsWith(`${name}=`));
  return kv ? kv.slice(name.length + 1) : undefined;
}
function argFlag(name: string): boolean {
  return process.argv.includes(name);
}

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function rawPrimaryXmlName(
  items: readonly SecDirectoryItem[],
  primaryDocument: string | null,
): string | null {
  const base = primaryDocument ? primaryDocument.split("/").pop()?.toLowerCase() ?? "" : "";
  const exact = items.find((it) => it.name.toLowerCase() === base && !it.name.includes("/"));
  if (exact) return exact.name;
  const fallback = items.find((it) => it.name.toLowerCase() === "primary_doc.xml");
  return fallback?.name ?? null;
}

type PeriodScaleRefMap = Map<
  string,
  { closeBySymbol: Map<string, number>; splitFactorBySymbol: Map<string, number> }
>;

async function syncOneManager(
  cik: string,
  opts: {
    since: string;
    maxFilings: number;
    force: boolean;
    cusipToSymbol: ReadonlyMap<string, string>;
    scaleRefCache: PeriodScaleRefMap;
  },
): Promise<{ checked: number; ingested: number; holdings: number }> {
  const rows = await discoverSecFilings(cik, opts.since, false);
  const candidates = rows
    .filter((r) => HOLDINGS_FORMS.has(r.form.toUpperCase()))
    .sort((a, b) => b.filedAt.localeCompare(a.filedAt) || b.accession.localeCompare(a.accession))
    .slice(0, opts.maxFilings);

  if (!candidates.length) return { checked: 0, ingested: 0, holdings: 0 };

  const existing = opts.force
    ? new Set<string>()
    : new Set(
        (
          await prisma.institutionalFiling.findMany({
            where: {
              accession: { in: candidates.map((c) => c.accession) },
              holdingsLoaded: true,
            },
            select: { accession: true },
          })
        ).map((r) => r.accession),
      );

  const todo = candidates.filter((c) => !existing.has(c.accession));
  if (!todo.length) return { checked: candidates.length, ingested: 0, holdings: 0 };

  const numCik = Number(cik);
  let ingested = 0;
  let totalHoldings = 0;

  for (const f of todo) {
    const accNoDash = f.accession.replace(/-/g, "");
    const baseDirUrl = `https://www.sec.gov/Archives/edgar/data/${numCik}/${accNoDash}`;
    const indexJson = await fetchSecJson<{ directory?: { item?: SecDirectoryItem[] } }>(
      `${baseDirUrl}/index.json`,
      30_000,
    );
    const items = indexJson.directory?.item ?? [];
    const primaryXmlFile = rawPrimaryXmlName(items, f.primaryDocument);
    const infoTableXmlFile = find13fInfoTableXmlName(items, f.primaryDocument);
    if (!infoTableXmlFile) {
      console.warn(`    ⚠ ${cik} ${f.accession} 未找到 infotable XML，跳过`);
      continue;
    }

    let primaryMeta = {
      submissionType: f.form.toUpperCase(),
      filerCik: cik,
      filerName: cik,
      periodEndIso: f.reportDate ?? null,
      isAmendment: f.form.toUpperCase().endsWith("/A"),
      amendmentType: null as "RESTATEMENT" | "NEW HOLDINGS" | null,
      amendmentNo: null as number | null,
      isConfidentialOmitted: false,
      city: null as string | null,
      stateOrCountry: null as string | null,
      tableEntryTotal: null as number | null,
      tableValueTotalUsd: null as number | null,
    };

    if (primaryXmlFile) {
      const primaryXml = await fetchSecText(`${baseDirUrl}/${primaryXmlFile}`, 30_000);
      primaryMeta = parsePrimaryDocXml(primaryXml, {
        filerCik: cik,
        filedAtIso: f.filedAt,
        submissionType: f.form.toUpperCase(),
        periodEndIso: f.reportDate ?? null,
      });
    }

    if (!primaryMeta.periodEndIso) {
      console.warn(`    ⚠ ${cik} ${f.accession} 缺少报告期末日期，跳过`);
      continue;
    }

    const infoXml = await fetchSecText(`${baseDirUrl}/${infoTableXmlFile}`, 60_000);
    const parsedHoldings = parseInfoTableXml(infoXml, f.filedAt, { includeOptions: true });
    const positiveHoldings = parsedHoldings.filter((h) => h.shares > 0 || h.valueUsd > 0);
    const hasOfficialPositive =
      (primaryMeta.tableValueTotalUsd != null && primaryMeta.tableValueTotalUsd > 0) ||
      (primaryMeta.tableEntryTotal != null && primaryMeta.tableEntryTotal > 0);
    const isEmptyPlaceholder = positiveHoldings.length === 0 && hasOfficialPositive;

    if (isEmptyPlaceholder) {
      console.warn(
        `    ⚠ ${cik} ${f.accession} (${primaryMeta.periodEndIso}) 官方汇总>0 但无有效正持仓（${
          primaryMeta.isConfidentialOmitted ? "SEC 全表保密占位" : "空解析异常"
        }），标记 holdingsLoaded=false 隔离`,
      );
    }

    // 市值单位（$1 vs $1,000）一致性校验与自动归一
    let scaleRef = opts.scaleRefCache.get(primaryMeta.periodEndIso);
    if (!scaleRef && positiveHoldings.length > 0) {
      const loaded = await loadPeriodValueScaleRefs([primaryMeta.periodEndIso]);
      scaleRef = loaded.get(primaryMeta.periodEndIso);
      if (scaleRef) opts.scaleRefCache.set(primaryMeta.periodEndIso, scaleRef);
    }

    const scaleInput = positiveHoldings.map((h) => ({
      symbol: opts.cusipToSymbol.get(h.cusip) ?? null,
      putCall: h.putCall,
      shares: h.shares,
      value: h.valueUsd,
    }));
    const scaleDet = scaleRef
      ? detectAccessionValueScale(scaleInput, scaleRef.closeBySymbol, {
          tableValueTotal: primaryMeta.tableValueTotalUsd,
          splitFactorBySymbol: scaleRef.splitFactorBySymbol,
        })
      : { holdingScale: 1 as const, summaryScale: 1 as const, matchedCount: 0, medianRatio: null };

    if (scaleDet.holdingScale !== 1) {
      console.warn(
        `    ↻ ${cik} ${f.accession} (${primaryMeta.periodEndIso}) 检测到市值单位偏差 (matched=${scaleDet.matchedCount}, median=${scaleDet.medianRatio?.toFixed(6)})，自动 ×${scaleDet.holdingScale}（summary ×${scaleDet.summaryScale}）`,
      );
    }

    const normalizedTableTotal =
      primaryMeta.tableValueTotalUsd != null
        ? primaryMeta.tableValueTotalUsd * scaleDet.summaryScale
        : null;

    await upsertManagersBulk([
      {
        cik,
        canonicalName: primaryMeta.filerName,
        city: primaryMeta.city,
        stateOrCountry: primaryMeta.stateOrCountry,
      },
    ]);

    await upsertFilingsBulk([
      {
        accession: f.accession,
        filerCik: cik,
        filerName: primaryMeta.filerName,
        periodEndIso: primaryMeta.periodEndIso,
        filedAtIso: f.filedAt,
        submissionType: primaryMeta.submissionType,
        isAmendment: primaryMeta.isAmendment,
        amendmentType: primaryMeta.amendmentType,
        amendmentNo: primaryMeta.amendmentNo,
        isConfidentialOmitted: primaryMeta.isConfidentialOmitted,
        tableEntryTotal: primaryMeta.tableEntryTotal ?? positiveHoldings.length,
        tableValueTotal: normalizedTableTotal,
        holdingsLoaded: positiveHoldings.length > 0,
        source: "sec-edgar-xml",
        primaryDocUrl: sec13fFilingIndexUrl(cik, f.accession),
      },
    ]);

    const holdingRows: HoldingUpsertRow[] = [];
    const hints: CusipHintRow[] = [];
    for (const h of positiveHoldings) {
      const symbol = opts.cusipToSymbol.get(h.cusip) ?? null;
      holdingRows.push({
        cusip: h.cusip,
        putCall: h.putCall,
        symbol,
        filerCik: cik,
        filerName: primaryMeta.filerName,
        periodEndIso: primaryMeta.periodEndIso,
        filedAtIso: f.filedAt,
        submissionType: primaryMeta.submissionType,
        isAmendment: primaryMeta.isAmendment,
        shares: h.shares,
        value: h.valueUsd * scaleDet.holdingScale,
        accession: f.accession,
      });
      if (isValidCusip(h.cusip)) {
        hints.push({
          cusip: h.cusip,
          symbol,
          nameOfIssuer: h.nameOfIssuer || h.cusip,
          titleOfClass: h.titleOfClass || null,
          securityType: classifySecurityType(h.titleOfClass, false),
          lastSeenIso: primaryMeta.periodEndIso,
        });
      }
    }

    const written = holdingRows.length ? await upsertHoldingsBulk(holdingRows) : 0;
    if (hints.length) await upsertMissingCusipHints(hints);
    ingested++;
    totalHoldings += written;
  }

  return { checked: candidates.length, ingested, holdings: totalHoldings };
}

async function main() {
  const t0 = Date.now();
  const latest = argFlag("--latest");
  const force = argFlag("--force");
  const curatedOnly = argFlag("--curated-only");
  const rawCiks = argValue("--ciks");
  const since = argValue("--since") ?? (latest ? isoDaysAgo(180) : isoDaysAgo(365 * 2));
  const maxFilings = Math.max(
    1,
    Number(argValue("--max-filings") ?? (latest ? 2 : 8)) || (latest ? 2 : 8),
  );

  await seedCuratedManagers();
  const cusipToSymbol = await loadCusipToSymbolMap();

  let targetCiks: string[];
  if (rawCiks) {
    targetCiks = [...new Set(rawCiks.split(",").map(normalizeCik).filter(Boolean))];
  } else {
    const managers = await prisma.institutionalManager.findMany({
      where: curatedOnly ? { isCurated: true } : { isFeatured: true },
      orderBy: [{ featuredRank: { sort: "asc", nulls: "last" } }, { latestTotalValue: { sort: "desc", nulls: "last" } }],
      select: { cik: true, metadata: true },
    });
    targetCiks = managers
      .filter((m) => !(m.metadata as { historicalOnly?: boolean } | null)?.historicalOnly)
      .map((m) => m.cik);
  }

  console.log(
    `[sync-13f-featured] 目标机构 ${targetCiks.length} 家，since=${since}，maxFilings=${maxFilings}，force=${force}，CUSIP桥=${cusipToSymbol.size}`,
  );

  const scaleRefCache: PeriodScaleRefMap = new Map();
  let ingestedFilings = 0;
  let totalHoldings = 0;
  let failed = 0;
  const touchedCiks: string[] = [];

  for (let i = 0; i < targetCiks.length; i++) {
    const cik = targetCiks[i]!;
    try {
      const res = await syncOneManager(cik, { since, maxFilings, force, cusipToSymbol, scaleRefCache });
      if (res.ingested > 0) {
        touchedCiks.push(cik);
        ingestedFilings += res.ingested;
        totalHoldings += res.holdings;
        console.log(`  [${i + 1}/${targetCiks.length}] ${cik} 新入库 ${res.ingested} 份申报 / ${res.holdings} 行持仓`);
      }
    } catch (e) {
      failed++;
      console.warn(`  ✗ [${i + 1}/${targetCiks.length}] ${cik} 失败：${e instanceof Error ? e.message : e}`);
    }
  }

  if (touchedCiks.length) {
    const refreshed = await refreshManagerLatestSnapshots({ ciks: touchedCiks });
    console.log(`  刷新机构最新快照：${refreshed.updatedManagers} 家`);
  }

  console.log(
    `\n完成：新增申报 ${ingestedFilings} 份，持仓 ${totalHoldings} 行，失败 ${failed} 家，耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`,
  );
  if (failed > 0 && ingestedFilings === 0) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
