/**
 * 13F 机构持仓慢轨全市场摄入（Phase 5 WS2 升级版）。
 *
 * 对每个 SEC Form 13F Data Set 季度 zip：
 * 1. 解析 SUBMISSION / COVERPAGE / SUMMARYPAGE → 全量写入 `mds.institutional_manager` 与 `mds.institutional_filing`；
 * 2. 流式扫描 INFOTABLE.tsv（直接从 zip 管道读取，不落 350MB 临时文件），按 `(accession, cusip, put_call)` 聚合：
 *    - 保留正股（put_call=''）与期权（CALL / PUT），过滤债券 PRN；
 *    - value 按 filedAt < 2023-01-03 规则归一到美元；
 *    - 默认 `--scope=tiered` 分层保留策略（适配 2–3.4GB 生产机）：
 *        * 精选重点机构（is_featured=true，含明星名单 ∪ AUM Top 100）：全历史 100% 全部持仓（含 symbol=null）；
 *        * 近 N 季窗口（默认 `--full-window-quarters=12`，3 年）：全美股宇宙（7.7k）+ 精选 ETF 全部已映射持仓；
 *        * 更早历史：SP500 历史宇宙持仓（100% 兼容既有量化回测因子）；
 *    - 支持 `--scope=sp500` 或 `--scope=all` 覆盖默认策略；
 * 3. 刷新 `mds.institutional_manager` 最新生效快照与 AUM Top 100 的 `is_featured` 标记。
 *
 * Usage:
 *   npm run quant:sync-13f -- --datasets=2              # 最近 2 个季度（周度追新）
 *   npm run quant:sync-13f -- --from=2023-01            # 摄入窗口结束日 ≥ 2023-01 的所有季度
 *   npm run quant:sync-13f -- --zip=/path/a.zip         # 本地缓存 zip
 *   npm run quant:sync-13f -- --from=2013-01 --to=2015-12 --scope=tiered
 */
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Prisma } from "@prisma/client";
import { prisma } from "../../src/lib/prisma";
import { SP500_INDEX_CODE } from "../../src/lib/equity/equitySecurities";
import {
  classifySecurityType,
  headerIndex,
  isValidCusip,
  parseInfoTableRow,
  scaleValueToUsd,
  sec13fFilingIndexUrl,
  splitTsv,
  type PutCall,
} from "../../src/lib/quant/thirteenF";
import { detectAccessionValueScale } from "../../src/lib/equity/institutional/valueScale";
import {
  loadCusipToSymbolMap,
  loadFeaturedCikSet,
  loadPeriodValueScaleRefs,
  refreshManagerLatestSnapshots,
  seedCuratedManagers,
  upsertFilingsBulk,
  upsertHoldingsBulk,
  upsertManagersBulk,
  upsertMissingCusipHints,
  type CusipHintRow,
  type FilingUpsertRow,
  type HoldingUpsertRow,
  type ManagerUpsertRow,
} from "../../src/lib/equity/institutional/store";
import {
  downloadZip,
  extractEntry,
  listDatasets,
  parseCoverpages,
  parseSubmissions,
  parseSummaryPages,
  streamZipEntry,
  type Dataset,
  type SummaryPageMeta,
} from "./lib13f";

const CACHE_DIR = process.env.FUNDING_CACHE_DIR || join(tmpdir(), "funding-13f");
const QUARTER_PAUSE_MS = Math.max(0, Number(process.env.FUNDING_QUARTER_PAUSE_MS) || 0);
const HOLDINGS_TYPES = new Set(["13F-HR", "13F-HR/A"]);

type SyncScope = "tiered" | "sp500" | "all";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function argValue(name: string): string | undefined {
  const kv = process.argv.find((a) => a.startsWith(`${name}=`));
  return kv ? kv.slice(name.length + 1) : undefined;
}
function argValues(name: string): string[] {
  return process.argv.filter((a) => a.startsWith(`${name}=`)).map((a) => a.slice(name.length + 1));
}
function argFlag(name: string): boolean {
  return process.argv.includes(name);
}

/** 计算距今最近 N 个季度的截止日期 ISO（用于 tiered 分层窗口判断） */
function recentWindowCutoffIso(quarters: number): string {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - quarters * 3);
  return d.toISOString().slice(0, 10);
}

async function ingestZip(
  zipPath: string,
  ctx: {
    cusipToSymbol: ReadonlyMap<string, string>;
    sp500Cusips: ReadonlySet<string>;
    featuredCiks: ReadonlySet<string>;
    scope: SyncScope;
    inRecentWindow: boolean;
  },
): Promise<{ filings: number; holdings: number }> {
  const subPath = await extractEntry(zipPath, "SUBMISSION.tsv", CACHE_DIR);
  const covPath = await extractEntry(zipPath, "COVERPAGE.tsv", CACHE_DIR);
  let sumPath: string | null = null;
  let summaries = new Map<string, SummaryPageMeta>();
  try {
    sumPath = await extractEntry(zipPath, "SUMMARYPAGE.tsv", CACHE_DIR);
    summaries = await parseSummaryPages(sumPath);
  } catch {
    console.warn("    ⚠ 未找到 SUMMARYPAGE.tsv，跳过官方汇总市值提取");
  }

  const submissions = await parseSubmissions(subPath);
  const coverpages = await parseCoverpages(covPath);
  console.log(
    `    SUBMISSION ${submissions.size} / COVERPAGE ${coverpages.size} / SUMMARYPAGE ${summaries.size}（scope=${ctx.scope}, recent=${ctx.inRecentWindow}）`,
  );

  // 1) 全量落机构主档与申报头（轻量：每季约 7,500 行）
  const managerRows: ManagerUpsertRow[] = [];
  const filingRows: FilingUpsertRow[] = [];
  for (const meta of submissions.values()) {
    const cov = coverpages.get(meta.accession);
    const sum = summaries.get(meta.accession);
    const filerName = cov?.filerName || meta.cik;
    managerRows.push({
      cik: meta.cik,
      canonicalName: filerName,
      city: cov?.city ?? null,
      stateOrCountry: cov?.stateOrCountry ?? null,
    });
    const isAmendment = cov?.isAmendment ?? meta.submissionType.endsWith("/A");
    const tableValueTotal =
      sum?.rawTableValueTotal != null
        ? scaleValueToUsd(sum.rawTableValueTotal, meta.filedIso)
        : null;
    filingRows.push({
      accession: meta.accession,
      filerCik: meta.cik,
      filerName,
      periodEndIso: meta.periodIso,
      filedAtIso: meta.filedIso,
      submissionType: meta.submissionType,
      isAmendment,
      amendmentType: isAmendment ? (cov?.amendmentType ?? null) : null,
      amendmentNo: isAmendment ? (cov?.amendmentNo ?? null) : null,
      isConfidentialOmitted: Boolean(cov?.isConfidentialOmitted || sum?.isConfidentialOmitted),
      tableEntryTotal: sum?.tableEntryTotal ?? null,
      tableValueTotal,
      holdingsLoaded: false,
      source: "sec-13f-dataset",
      primaryDocUrl: sec13fFilingIndexUrl(meta.cik, meta.accession),
    });
  }

  await upsertManagersBulk(managerRows);
  const filingsWritten = await upsertFilingsBulk(filingRows);

  // 1.5) 预载该 zip 覆盖的所有报告期收盘价与拆股因子，用于按申报检测并修正 $1 vs $1,000 千倍单位偏差
  const distinctPeriods = [...new Set([...submissions.values()].map((m) => m.periodIso))];
  const scaleRefsByPeriod = await loadPeriodValueScaleRefs(distinctPeriods);
  const filingTotalByAcc = new Map<string, number | null>(
    filingRows.map((f) => [f.accession, f.tableValueTotal]),
  );
  const summaryScaleUpdates: { accession: string; scale: number }[] = [];
  let scaledAccessions = 0;

  // 2) 流式扫 INFOTABLE.tsv：按 accession 边界聚合 (cusip, putCall) 并分批写库
  console.log(`    直接从 zip 流式读 INFOTABLE（不落临时文件）…`);
  const FLUSH_ROWS = 20_000;
  let idx: Map<string, number> | null = null;
  let scanned = 0;
  let kept = 0;
  let written = 0;
  let curAcc: string | null = null;
  let accMap = new Map<string, { cusip: string; putCall: PutCall; shares: number; value: number }>();
  let pending: HoldingUpsertRow[] = [];
  const loadedAccessions = new Set<string>();
  const cusipHints = new Map<string, CusipHintRow>();
  const finalizedAcc = new Set<string>();
  let outOfOrderWarned = false;

  const shouldKeepHolding = (cik: string, cusip: string): boolean => {
    if (ctx.scope === "all") return true;
    if (ctx.featuredCiks.has(cik)) return true; // 精选机构（明星 ∪ Top 100）全历史 100% 全持仓
    if (ctx.scope === "sp500") return ctx.sp500Cusips.has(cusip);
    // tiered：近 12 季保留全美股+ETF 已映射行；更早历史保留 SP500 宇宙行
    return ctx.inRecentWindow ? ctx.cusipToSymbol.has(cusip) : ctx.sp500Cusips.has(cusip);
  };

  const finalizeCurrentAcc = () => {
    if (!curAcc || accMap.size === 0) {
      accMap = new Map();
      return;
    }
    const meta = submissions.get(curAcc);
    if (meta) {
      const cov = coverpages.get(curAcc);
      const positiveEntries = [...accMap.values()]
        .map((e) => ({
          ...e,
          symbol: ctx.cusipToSymbol.get(e.cusip) ?? null,
          valueUsd: scaleValueToUsd(e.value, meta.filedIso),
        }))
        .filter((e) => e.shares > 0 || e.valueUsd > 0);

      if (positiveEntries.length > 0) {
        const ref = scaleRefsByPeriod.get(meta.periodIso);
        const det = ref
          ? detectAccessionValueScale(
              positiveEntries.map((e) => ({
                symbol: e.symbol,
                putCall: e.putCall,
                shares: e.shares,
                value: e.valueUsd,
              })),
              ref.closeBySymbol,
              {
                tableValueTotal: filingTotalByAcc.get(curAcc) ?? null,
                splitFactorBySymbol: ref.splitFactorBySymbol,
              },
            )
          : { holdingScale: 1 as const, summaryScale: 1 as const, matchedCount: 0, medianRatio: null };

        if (det.holdingScale !== 1) {
          scaledAccessions++;
          if (det.summaryScale !== 1) {
            summaryScaleUpdates.push({ accession: curAcc, scale: det.summaryScale });
          }
        }

        loadedAccessions.add(curAcc);
        for (const e of positiveEntries) {
          pending.push({
            cusip: e.cusip,
            putCall: e.putCall,
            symbol: e.symbol,
            filerCik: meta.cik,
            filerName: cov?.filerName ?? null,
            periodEndIso: meta.periodIso,
            filedAtIso: meta.filedIso,
            submissionType: meta.submissionType,
            isAmendment: cov?.isAmendment ?? meta.submissionType.endsWith("/A"),
            shares: e.shares,
            value: e.valueUsd * det.holdingScale,
            accession: curAcc,
          });
        }
      }
    }
    finalizedAcc.add(curAcc);
    accMap = new Map();
  };

  await streamZipEntry(zipPath, "INFOTABLE.tsv", async (line, n) => {
    if (n === 0) {
      idx = headerIndex(line);
      return;
    }
    scanned++;
    if (scanned % 1_000_000 === 0) {
      console.log(`      …已扫 ${(scanned / 1e6).toFixed(0)}M 行，留存 ${kept}，已写 ${written}`);
    }
    const row = parseInfoTableRow(splitTsv(line), idx!, { includeOptions: true });
    if (!row) return;
    const meta = submissions.get(row.accession);
    if (!meta || !HOLDINGS_TYPES.has(meta.submissionType)) return;
    if (!shouldKeepHolding(meta.cik, row.cusip)) return;

    if (row.accession !== curAcc) {
      finalizeCurrentAcc();
      if (pending.length >= FLUSH_ROWS) {
        written += await upsertHoldingsBulk(pending);
        pending = [];
      }
      if (finalizedAcc.has(row.accession) && !outOfOrderWarned) {
        console.warn(`      ⚠ INFOTABLE 非按 accession 连续排列（${row.accession} 重现）`);
        outOfOrderWarned = true;
      }
      curAcc = row.accession;
    }

    kept++;
    const key = `${row.cusip}|${row.putCall}`;
    const e = accMap.get(key);
    if (!e) {
      accMap.set(key, { cusip: row.cusip, putCall: row.putCall, shares: row.shares, value: row.value });
    } else {
      e.shares += row.shares;
      e.value += row.value;
    }

    if (!ctx.cusipToSymbol.has(row.cusip) && isValidCusip(row.cusip) && !cusipHints.has(row.cusip)) {
      cusipHints.set(row.cusip, {
        cusip: row.cusip,
        symbol: null,
        nameOfIssuer: row.nameOfIssuer || row.cusip,
        titleOfClass: row.titleOfClass || null,
        securityType: classifySecurityType(row.titleOfClass, false),
        lastSeenIso: meta.periodIso,
      });
    }
  });

  finalizeCurrentAcc();
  if (pending.length) written += await upsertHoldingsBulk(pending);

  // 3) 补充精选机构持有的未映射 CUSIP 名称 + 标记 holdings_loaded=true
  if (cusipHints.size) {
    await upsertMissingCusipHints([...cusipHints.values()]);
  }
  const loadedList = [...loadedAccessions];
  for (let i = 0; i < loadedList.length; i += 1000) {
    const batch = loadedList.slice(i, i + 1000);
    await prisma.institutionalFiling.updateMany({
      where: { accession: { in: batch } },
      data: { holdingsLoaded: true },
    });
  }

  if (summaryScaleUpdates.length) {
    for (let i = 0; i < summaryScaleUpdates.length; i += 500) {
      const batch = summaryScaleUpdates.slice(i, i + 500);
      const vals = batch.map((u) => Prisma.sql`(${u.accession}, ${u.scale}::double precision)`);
      await prisma.$executeRaw`
        UPDATE "mds"."institutional_filing" AS f
        SET "table_value_total" = f."table_value_total" * v.scale, "updated_at" = CURRENT_TIMESTAMP
        FROM (VALUES ${Prisma.join(vals)}) AS v(accession, scale)
        WHERE f."accession" = v.accession AND f."table_value_total" IS NOT NULL
      `;
    }
  }

  console.log(
    `    INFOTABLE 扫 ${scanned} 行，留存 ${kept}，写持仓 ${written} 行，申报头 ${filingsWritten} 份（已载入明细 ${loadedList.length} 份，自动修正单位偏差 ${scaledAccessions} 份）`,
  );

  for (const p of [subPath, covPath, ...(sumPath ? [sumPath] : [])]) {
    try {
      rmSync(p);
    } catch {
      /* ignore */
    }
  }
  return { filings: filingsWritten, holdings: written };
}

async function main() {
  const t0 = Date.now();
  const localZips = argValues("--zip");
  const from = argValue("--from");
  const to = argValue("--to");
  const nDatasets = argValue("--datasets") ? Number(argValue("--datasets")) : undefined;
  const keepZip = argFlag("--keep-zip");
  const rawScope = (argValue("--scope") ?? "tiered").toLowerCase();
  const scope: SyncScope = rawScope === "all" || rawScope === "sp500" ? rawScope : "tiered";
  const fullWindowQuarters = Math.max(1, Number(argValue("--full-window-quarters") ?? 12) || 12);
  const cutoffIso = recentWindowCutoffIso(fullWindowQuarters);

  // 1) 确保精选机构主档已播种
  const curatedSeeded = await seedCuratedManagers();
  const [cusipToSymbol, featuredCiks, sp500Rows] = await Promise.all([
    loadCusipToSymbolMap(),
    loadFeaturedCikSet(),
    prisma.$queryRawUnsafe<{ symbol: string }[]>(
      `SELECT DISTINCT symbol FROM mds.index_constituent WHERE index_code = '${SP500_INDEX_CODE}'`,
    ),
  ]);
  const sp500SymSet = new Set(sp500Rows.map((r) => r.symbol.toUpperCase()));
  const sp500Cusips = new Set<string>();
  for (const [cusip, sym] of cusipToSymbol) {
    if (sp500SymSet.has(sym.toUpperCase())) sp500Cusips.add(cusip);
  }

  console.log(
    `精选机构 ${curatedSeeded}（重点池 ${featuredCiks.size}），桥接 CUSIP ${cusipToSymbol.size}（其中 SP500 ${sp500Cusips.size}），scope=${scope}，近窗起点=${cutoffIso}`,
  );
  if (!cusipToSymbol.size && scope !== "all") {
    throw new Error("无 CUSIP 桥，请先运行 npm run quant:build-cusip-bridge");
  }

  let totalFilings = 0;
  let totalHoldings = 0;
  let failed = 0;

  if (localZips.length) {
    for (const zp of localZips) {
      console.log(`  摄入 ${zp} …`);
      try {
        const res = await ingestZip(zp, {
          cusipToSymbol,
          sp500Cusips,
          featuredCiks,
          scope,
          inRecentWindow: true,
        });
        totalFilings += res.filings;
        totalHoldings += res.holdings;
      } catch (e) {
        failed++;
        console.warn(`  ✗ 跳过 ${zp}：`, e instanceof Error ? e.message : e);
      }
    }
  } else {
    const all = await listDatasets();
    let picked: Dataset[] = all;
    if (from) picked = picked.filter((d) => d.endIso.slice(0, 7) >= from);
    if (to) picked = picked.filter((d) => d.endIso.slice(0, 7) <= to);
    if (nDatasets) picked = picked.slice(-nDatasets);
    if (!picked.length) throw new Error("无匹配数据集（检查 --from/--to/--datasets）");
    console.log(`目标 ${picked.length} 个季度：${picked[0]!.name} … ${picked[picked.length - 1]!.name}`);

    for (const ds of picked) {
      let zp: string | null = null;
      try {
        console.log(`  下载/缓存 ${ds.name}（止 ${ds.endIso}）…`);
        zp = await downloadZip(ds, CACHE_DIR);
        console.log(`  摄入 ${ds.name} …`);
        const res = await ingestZip(zp, {
          cusipToSymbol,
          sp500Cusips,
          featuredCiks,
          scope,
          inRecentWindow: ds.endIso >= cutoffIso,
        });
        totalFilings += res.filings;
        totalHoldings += res.holdings;
      } catch (e) {
        failed++;
        console.warn(`  ✗ 跳过 ${ds.name}：`, e instanceof Error ? e.message : e);
      } finally {
        if (zp && !keepZip) {
          try {
            rmSync(zp);
          } catch {
            /* ignore */
          }
        }
      }
      const rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
      console.log(
        `    [${ds.name} 完成] RSS ${rssMb}MB，累计申报头 ${totalFilings} / 持仓 ${totalHoldings}`,
      );
      if (QUARTER_PAUSE_MS > 0) await sleep(QUARTER_PAUSE_MS);
    }
  }

  // 3) 刷新机构最新生效报告期快照 + 自动叠加全市场 AUM Top 100 为 is_featured
  const refreshed = await refreshManagerLatestSnapshots({ refreshTop100Featured: true });
  console.log(
    `\n完成：申报头 ${totalFilings}，持仓 ${totalHoldings}，刷新机构快照 ${refreshed.updatedManagers}（Top100 标星 ${refreshed.top100Marked}），失败 ${failed} 季，耗时 ${((Date.now() - t0) / 1000).toFixed(0)}s`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
