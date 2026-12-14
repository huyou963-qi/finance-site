/**
 * 13F 机构持仓底层数据验收脚本（Phase 1）。
 *
 * 核验项：
 * A. 四表结构与样本覆盖（institutional_manager / institutional_filing / institutional_holding / sec_cusip_security）
 * B. 精选机构完整组合与真实权重 sanity（例如 Berkshire Hathaway 权重之和 ∈ [0.85, 1.05]，无权重爆炸）
 * C. 修正报与拆股归一跨季对比（验证 resolveEffectivePortfolio + diffPortfoliosQoQ 可无错运行）
 * D. 既有量化链路兼容性（put_call='' 过滤正常、与 fundingData.ts 零冲突）
 *
 * Usage:
 *   npm run equity:verify-13f
 */
import { prisma } from "../../src/lib/prisma";
import {
  diffPortfoliosQoQ,
  resolveEffectivePortfolio,
  type FilingHeaderInput,
  type HoldingItemInput,
} from "../../src/lib/equity/institutional/effectivePortfolio";
import type { AmendmentType, PutCall } from "../../src/lib/quant/thirteenF";

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = "") {
  if (ok) {
    pass++;
    console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ""}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function main() {
  console.log("=== 13F 底层数据质量验收 ===");

  const [mgrCount, curatedCount, featuredCount, filingCount, holdingCount, optionCount, cusipCount, mappedCusipCount] =
    await Promise.all([
      prisma.institutionalManager.count(),
      prisma.institutionalManager.count({ where: { isCurated: true } }),
      prisma.institutionalManager.count({ where: { isFeatured: true } }),
      prisma.institutionalFiling.count(),
      prisma.institutionalHolding.count(),
      prisma.institutionalHolding.count({ where: { putCall: { not: "" } } }),
      prisma.secCusipSecurity.count(),
      prisma.secCusipSecurity.count({ where: { symbol: { not: null } } }),
    ]);

  check("institutional_manager 已播种精选机构", curatedCount >= 60, `总 ${mgrCount} / 精选 ${curatedCount} / 重点池 ${featuredCount}`);
  check("institutional_filing 有申报头记录", filingCount > 0, `${filingCount} 份`);
  check("institutional_holding 有持仓明细", holdingCount > 0, `${holdingCount} 行（其中期权 ${optionCount} 行）`);
  check("sec_cusip_security 主字典已落库", cusipCount > 0, `总 ${cusipCount} 条 / 已映射 symbol ${mappedCusipCount} 条`);

  // 核验 Berkshire Hathaway (0001067983) 最新两期生效组合 + 跨季调仓
  const brkCik = "0001067983";
  const brkFilings = await prisma.institutionalFiling.findMany({
    where: { filerCik: brkCik, submissionType: { in: ["13F-HR", "13F-HR/A"] }, holdingsLoaded: true },
    orderBy: [{ periodEnd: "desc" }, { filedAt: "desc" }],
  });
  const brkPeriods = [...new Set(brkFilings.map((f) => f.periodEnd.toISOString().slice(0, 10)))];
  check("伯克希尔（0001067983）至少有 1 个完整报告期", brkPeriods.length >= 1, `${brkPeriods.length} 期（最新 ${brkPeriods[0] ?? "—"}）`);

  if (brkPeriods.length >= 1) {
    const p0 = brkPeriods[0]!;
    const p1 = brkPeriods[1] ?? null;
    const targetPeriods = p1 ? [p0, p1] : [p0];
    const targetFilings = brkFilings.filter((f) => targetPeriods.includes(f.periodEnd.toISOString().slice(0, 10)));
    const targetAccessions = targetFilings.map((f) => f.accession);
    const rawHoldings = await prisma.institutionalHolding.findMany({
      where: { accession: { in: targetAccessions } },
    });

    const toHeader = (f: (typeof targetFilings)[number]): FilingHeaderInput => ({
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
    });
    const toHolding = (h: (typeof rawHoldings)[number]): HoldingItemInput => ({
      accession: h.accession,
      cusip: h.cusip,
      putCall: (h.putCall as PutCall) || "",
      symbol: h.symbol,
      shares: h.shares,
      value: h.value,
      filedAtIso: h.filedAt.toISOString().slice(0, 10),
    });

    const curPort = resolveEffectivePortfolio(
      brkCik,
      p0,
      targetFilings.filter((f) => f.periodEnd.toISOString().slice(0, 10) === p0).map(toHeader),
      rawHoldings.map(toHolding),
    );
    const weightSum = curPort.holdings.reduce((s, r) => s + (r.weight ?? 0), 0);
    check(
      "伯克希尔最新期使用官方总市值分母且覆盖率合理",
      curPort.totalValueBasis === "official_summary" && weightSum >= 0.85 && weightSum <= 1.05,
      `total=$${(curPort.totalValue / 1e9).toFixed(2)}B, holdings=${curPort.holdings.length}, weightSum=${(weightSum * 100).toFixed(1)}%`,
    );

    if (p1) {
      const prevPort = resolveEffectivePortfolio(
        brkCik,
        p1,
        targetFilings.filter((f) => f.periodEnd.toISOString().slice(0, 10) === p1).map(toHeader),
        rawHoldings.map(toHolding),
      );
      const syms = [...new Set([...curPort.holdings, ...prevPort.holdings].map((h) => h.symbol).filter(Boolean) as string[])];
      const splits = await prisma.equitySplit.findMany({
        where: { symbol: { in: syms } },
        orderBy: [{ symbol: "asc" }, { exDate: "asc" }],
      });
      const splitMap = new Map<string, { exIso: string; ratio: number }[]>();
      for (const s of splits) {
        const arr = splitMap.get(s.symbol) ?? [];
        arr.push({ exIso: s.exDate.toISOString().slice(0, 10), ratio: s.ratio });
        splitMap.set(s.symbol, arr);
      }
      const diff = diffPortfoliosQoQ(curPort, prevPort, splitMap);
      check(
        `伯克希尔跨季调仓对比（${p1} → ${p0}）`,
        diff.rows.length > 0,
        `new=${diff.counts.newCount}, add=${diff.counts.addCount}, unchanged=${diff.counts.unchangedCount}, trim=${diff.counts.trimCount}, sold=${diff.counts.soldCount}`,
      );
    }
  }

  // 检查 CIK 格式一致性（全表均为 10 位数字）
  const badCiks = await prisma.$queryRaw<{ c: bigint }[]>`
    SELECT COUNT(*) AS c FROM mds.institutional_filing WHERE filer_cik !~ '^[0-9]{10}$'
  `;
  check("institutional_filing.filer_cik 全部符合 10 位补零规范", Number(badCiks[0]!.c) === 0, `异常 ${Number(badCiks[0]!.c)} 行`);

  // 检查空解析/全表保密占位申报是否已隔离（holdings_loaded=true 但无任何正持仓）
  const emptyLoaded = await prisma.$queryRaw<{ c: bigint }[]>`
    SELECT COUNT(*) AS c
    FROM mds.institutional_filing f
    WHERE UPPER(f.submission_type) IN ('13F-HR', '13F-HR/A')
      AND f.holdings_loaded = true
      AND f.table_value_total > 0
      AND NOT EXISTS (
        SELECT 1 FROM mds.institutional_holding h
        WHERE h.accession = f.accession AND (h.shares > 0 OR h.value > 0)
      )
  `;
  check(
    "无未隔离的空解析/全表保密占位申报（holdings_loaded=true 但无有效持仓）",
    Number(emptyLoaded[0]!.c) === 0,
    `异常 ${Number(emptyLoaded[0]!.c)} 份`,
  );

  // 检查最新完整报告期是否存在未归一的 $1/$1,000 千倍单位偏差申报
  const latestFullPeriod = await prisma.$queryRaw<{ period_end: Date }[]>`
    SELECT period_end
    FROM mds.institutional_filing
    WHERE UPPER(submission_type) IN ('13F-HR', '13F-HR/A') AND holdings_loaded = true
    GROUP BY period_end
    HAVING COUNT(DISTINCT filer_cik) >= 2000
    ORDER BY period_end DESC
    LIMIT 1
  `;
  if (latestFullPeriod.length > 0) {
    const pEnd = latestFullPeriod[0]!.period_end;
    const scaleBad = await prisma.$queryRaw<{ c: bigint }[]>`
      WITH px AS (
        SELECT DISTINCT ON (b.symbol) b.symbol, b.close
        FROM mds.equity_daily_bar b
        WHERE b.date <= ${pEnd}::date AND b.date >= ${pEnd}::date - INTERVAL '10 days' AND b.close >= 0.5
        ORDER BY b.symbol, b.date DESC
      ),
      sf AS (
        SELECT symbol, EXP(SUM(LN(ratio)))::double precision AS factor
        FROM mds.equity_split
        WHERE ex_date > ${pEnd}::date AND ratio > 0
        GROUP BY symbol
      ),
      agg AS (
        SELECT
          h.accession,
          COUNT(*) AS n,
          PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY (h.value / (h.shares * COALESCE(sf.factor, 1.0))) / px.close) AS med
        FROM mds.institutional_holding h
        INNER JOIN px ON px.symbol = h.symbol
        LEFT JOIN sf ON sf.symbol = h.symbol
        WHERE h.period_end = ${pEnd}::date AND h.put_call = '' AND h.shares > 0 AND h.value > 0
        GROUP BY h.accession
        HAVING COUNT(*) >= 3
      )
      SELECT COUNT(*) AS c FROM agg WHERE med BETWEEN 0.0005 AND 0.002 OR med BETWEEN 500 AND 2000
    `;
    const nBad = Number(scaleBad[0]!.c);
    check(
      `最新完整期（${pEnd.toISOString().slice(0, 10)}）无未归一的千倍市值单位偏差申报`,
      nBad === 0,
      nBad === 0 ? "0 份" : `${nBad} 份（可运行 npm run equity:fix-13f-quality -- --apply 修复）`,
    );
  }

  console.log(`\n结果：PASS ${pass} / FAIL ${fail}`);
  if (fail > 0) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
