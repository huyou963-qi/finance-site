/**
 * 13F 存量数据质量巡检与幂等修复脚本（低内存、按季度分批执行）。
 *
 * 修复两类历史存量脏数据：
 * 1. 空解析 / 全表保密占位申报隔离：
 *    - 清除 shares <= 0 且 value <= 0 的占位明细行（如 NBIM 2026Q3 的 cusip=000000000）；
 *    - 将 holdings_loaded=true 但实际上无任何有效正持仓明细的申报重置为 holdings_loaded=false；
 * 2. 市值单位（$1 vs $1,000）千倍偏差归一化：
 *    - 按报告期对照 mds.equity_daily_bar.close（已按拆股回溯调整，结合 equity_split 同步到现刻度）
 *      计算每份申报正股的 median((value / (shares * sf)) / close)；
 *    - 中位数落入 [0.0005, 0.002] 且多数行在同量级带 → ×1,000；
 *    - 中位数落入 [500, 2000] 且多数行在同量级带 → ÷1,000；
 *    - 同步依据 holdings_sum 与 table_value_total 量级关系修正 institutional_filing.table_value_total；
 * 3. 若执行了 `--apply`，最后刷新 institutional_manager 最新快照与 Top 100 标星。
 *
 * Usage:
 *   npm run equity:fix-13f-quality                   # 默认 --dry-run 预览（不改库）
 *   npm run equity:fix-13f-quality -- --apply        # 正式落库修复（幂等）
 *   npm run equity:fix-13f-quality -- --from=2023-01-01 --apply
 */
import { Prisma } from "@prisma/client";
import { prisma } from "../../src/lib/prisma";
import { refreshManagerLatestSnapshots } from "../../src/lib/equity/institutional/store";
import {
  resolveSummaryValueScale,
  SCALE_OVER_MAX,
  SCALE_OVER_MIN,
  SCALE_THOUSANDS_MAX,
  SCALE_THOUSANDS_MIN,
} from "../../src/lib/equity/institutional/valueScale";

function argFlag(name: string): boolean {
  return process.argv.includes(name);
}

function argValue(name: string): string | undefined {
  const kv = process.argv.find((a) => a.startsWith(`${name}=`));
  return kv ? kv.slice(name.length + 1) : undefined;
}

type ScaleCandidateRow = {
  accession: string;
  filer_cik: string;
  filer_name: string;
  n_syms: bigint;
  med_ratio: number;
  in_thou_cnt: bigint;
  in_over_cnt: bigint;
  raw_holdings_sum: number;
  table_value_total: number | null;
};

async function main() {
  const t0 = Date.now();
  const apply = argFlag("--apply");
  const fromIso = argValue("--from") ?? "2013-01-01";
  console.log(`=== 13F 存量数据质量巡检与修复（mode=${apply ? "APPLY" : "DRY-RUN"}, from=${fromIso}） ===`);

  // 1) 空占位行 & 空解析申报检测
  const [zeroRowsCnt, emptyLoadedRows] = await Promise.all([
    prisma.$queryRaw<{ c: bigint }[]>`
      SELECT COUNT(*) AS c
      FROM mds.institutional_holding
      WHERE shares <= 0 AND value <= 0
    `,
    prisma.$queryRaw<
      { accession: string; period_end: Date; filer_cik: string; filer_name: string; table_value_total: number | null; is_confidential_omitted: boolean }[]
    >`
      SELECT f.accession, f.period_end, f.filer_cik, f.filer_name, f.table_value_total, f.is_confidential_omitted
      FROM mds.institutional_filing f
      WHERE UPPER(f.submission_type) IN ('13F-HR', '13F-HR/A')
        AND f.holdings_loaded = true
        AND NOT EXISTS (
          SELECT 1 FROM mds.institutional_holding h
          WHERE h.accession = f.accession AND (h.shares > 0 OR h.value > 0)
        )
      ORDER BY f.period_end DESC, f.table_value_total DESC NULLS LAST
    `,
  ]);

  const nZeroRows = Number(zeroRowsCnt[0]?.c ?? 0);
  console.log(`\n[1] 空占位明细行（shares<=0 & value<=0）：${nZeroRows} 行`);
  console.log(`[1] 空解析已标 holdings_loaded=true 申报：${emptyLoadedRows.length} 份`);
  for (const r of emptyLoadedRows.slice(0, 15)) {
    console.log(
      `    ${r.period_end.toISOString().slice(0, 10)} ${r.filer_cik} ${r.filer_name.slice(0, 32).padEnd(32)} ${r.accession} conf=${r.is_confidential_omitted} valTot=$${((r.table_value_total ?? 0) / 1e9).toFixed(2)}B`,
    );
  }

  if (apply) {
    if (nZeroRows > 0) {
      const del = await prisma.$executeRaw`
        DELETE FROM mds.institutional_holding WHERE shares <= 0 AND value <= 0
      `;
      console.log(`    ✓ 已清理空占位明细行 ${del} 行`);
    }
    if (emptyLoadedRows.length > 0) {
      const accs = emptyLoadedRows.map((r) => r.accession);
      const upd = await prisma.institutionalFiling.updateMany({
        where: { accession: { in: accs } },
        data: { holdingsLoaded: false },
      });
      console.log(`    ✓ 已隔离空解析申报（holdings_loaded=false）：${upd.count} 份`);
    }
  }

  // 2) 按报告期扫描并修复 $1 vs $1,000 千倍单位偏差
  const periods = await prisma.$queryRaw<{ period_end: Date }[]>`
    SELECT DISTINCT period_end
    FROM mds.institutional_holding
    WHERE period_end >= ${new Date(`${fromIso}T00:00:00.000Z`)}::date
    ORDER BY period_end DESC
  `;

  console.log(`\n[2] 按报告期扫描市值单位偏差（共 ${periods.length} 期）…`);
  let totalFixedAccessions = 0;
  let totalFixedHoldings = 0;
  let totalFixedFilings = 0;
  const topFixes: {
    period: string;
    cik: string;
    name: string;
    accession: string;
    holdingScale: 1000 | 0.001;
    summaryScale: 1 | 1000 | 0.001;
    medRatio: number;
    adjustedVal: number;
  }[] = [];

  for (const { period_end } of periods) {
    const pIso = period_end.toISOString().slice(0, 10);
    const candidates = await prisma.$queryRaw<ScaleCandidateRow[]>`
      WITH px AS (
        SELECT DISTINCT ON (b.symbol) b.symbol, b.close
        FROM mds.equity_daily_bar b
        WHERE b.date <= ${period_end}::date
          AND b.date >= ${period_end}::date - INTERVAL '10 days'
          AND b.close >= 0.5
        ORDER BY b.symbol, b.date DESC
      ),
      sf AS (
        SELECT symbol, EXP(SUM(LN(ratio)))::double precision AS factor
        FROM mds.equity_split
        WHERE ex_date > ${period_end}::date AND ratio > 0
        GROUP BY symbol
      ),
      ratios AS (
        SELECT
          h.accession,
          (h.value / (h.shares * COALESCE(sf.factor, 1.0))) / px.close AS ratio
        FROM mds.institutional_holding h
        INNER JOIN px ON px.symbol = h.symbol
        LEFT JOIN sf ON sf.symbol = h.symbol
        WHERE h.period_end = ${period_end}::date
          AND h.put_call = ''
          AND h.shares > 0
          AND h.value > 0
      ),
      agg AS (
        SELECT
          accession,
          COUNT(*) AS n_syms,
          PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY ratio) AS med_ratio,
          COUNT(*) FILTER (WHERE ratio BETWEEN 0.0003 AND 0.003) AS in_thou_cnt,
          COUNT(*) FILTER (WHERE ratio BETWEEN 300 AND 3000) AS in_over_cnt
        FROM ratios
        GROUP BY accession
      ),
      flagged AS (
        SELECT * FROM agg
        WHERE (med_ratio BETWEEN ${SCALE_THOUSANDS_MIN} AND ${SCALE_THOUSANDS_MAX})
           OR (med_ratio BETWEEN ${SCALE_OVER_MIN} AND ${SCALE_OVER_MAX})
      ),
      hsum AS (
        SELECT h.accession, COALESCE(SUM(h.value), 0)::double precision AS raw_holdings_sum
        FROM mds.institutional_holding h
        INNER JOIN flagged fl ON fl.accession = h.accession
        WHERE h.value > 0
        GROUP BY h.accession
      )
      SELECT
        fl.accession,
        f.filer_cik,
        f.filer_name,
        fl.n_syms,
        fl.med_ratio,
        fl.in_thou_cnt,
        fl.in_over_cnt,
        COALESCE(hs.raw_holdings_sum, 0)::double precision AS raw_holdings_sum,
        f.table_value_total
      FROM flagged fl
      INNER JOIN mds.institutional_filing f ON f.accession = fl.accession
      LEFT JOIN hsum hs ON hs.accession = fl.accession
    `;

    const periodActions: { accession: string; holdingScale: 1000 | 0.001; summaryScale: 1 | 1000 | 0.001 }[] = [];
    for (const c of candidates) {
      const n = Number(c.n_syms);
      const required = n <= 2 ? n : Math.ceil(n * 0.6);
      let holdingScale: 1000 | 0.001 | null = null;
      if (
        c.med_ratio >= SCALE_THOUSANDS_MIN &&
        c.med_ratio <= SCALE_THOUSANDS_MAX &&
        Number(c.in_thou_cnt) >= required
      ) {
        holdingScale = 1000;
      } else if (
        c.med_ratio >= SCALE_OVER_MIN &&
        c.med_ratio <= SCALE_OVER_MAX &&
        Number(c.in_over_cnt) >= required
      ) {
        holdingScale = 0.001;
      }
      if (!holdingScale) continue;

      const summaryScale = resolveSummaryValueScale(c.raw_holdings_sum, c.table_value_total, holdingScale);
      periodActions.push({ accession: c.accession, holdingScale, summaryScale });
      topFixes.push({
        period: pIso,
        cik: c.filer_cik,
        name: c.filer_name,
        accession: c.accession,
        holdingScale,
        summaryScale,
        medRatio: c.med_ratio,
        adjustedVal: (c.table_value_total ?? c.raw_holdings_sum) * summaryScale,
      });
    }

    if (periodActions.length === 0) continue;
    totalFixedAccessions += periodActions.length;
    console.log(`    ${pIso}: 检出 ${periodActions.length} 份千倍单位偏差申报`);

    if (apply) {
      for (let i = 0; i < periodActions.length; i += 200) {
        const batch = periodActions.slice(i, i + 200);
        const hVals = batch.map((a) => Prisma.sql`(${a.accession}, ${a.holdingScale}::double precision)`);
        totalFixedHoldings += await prisma.$executeRaw`
          UPDATE "mds"."institutional_holding" AS h
          SET "value" = h."value" * v.scale, "updated_at" = CURRENT_TIMESTAMP
          FROM (VALUES ${Prisma.join(hVals)}) AS v(accession, scale)
          WHERE h."accession" = v.accession
        `;

        const fBatch = batch.filter((a) => a.summaryScale !== 1);
        if (fBatch.length) {
          const fVals = fBatch.map((a) => Prisma.sql`(${a.accession}, ${a.summaryScale}::double precision)`);
          totalFixedFilings += await prisma.$executeRaw`
            UPDATE "mds"."institutional_filing" AS f
            SET "table_value_total" = f."table_value_total" * v.scale, "updated_at" = CURRENT_TIMESTAMP
            FROM (VALUES ${Prisma.join(fVals)}) AS v(accession, scale)
            WHERE f."accession" = v.accession AND f."table_value_total" IS NOT NULL
          `;
        }
      }
    }
  }

  topFixes.sort((a, b) => b.adjustedVal - a.adjustedVal);
  if (topFixes.length > 0) {
    console.log(`\n    受影响规模前 20 份申报：`);
    for (const f of topFixes.slice(0, 20)) {
      console.log(
        `      ${f.period} ${f.cik} ${f.name.slice(0, 32).padEnd(32)} ×${f.holdingScale} (sum×${f.summaryScale}) med=${f.medRatio.toFixed(6)} adjAum=$${(f.adjustedVal / 1e9).toFixed(2)}B`,
      );
    }
  }

  if (apply && (totalFixedAccessions > 0 || emptyLoadedRows.length > 0)) {
    console.log("\n[3] 刷新 institutional_manager 最新快照与 Top 100 标星…");
    const refreshed = await refreshManagerLatestSnapshots({ refreshTop100Featured: true });
    console.log(`    ✓ 刷新机构 ${refreshed.updatedManagers} 家，Top100 标星 ${refreshed.top100Marked} 家`);
  }

  console.log(
    `\n完成（${apply ? "已落库" : "DRY-RUN 未改库"}）：单位偏差申报 ${totalFixedAccessions} 份` +
      (apply ? `（更新持仓 ${totalFixedHoldings} 行 / 申报头 ${totalFixedFilings} 份）` : "") +
      `，耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`,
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
