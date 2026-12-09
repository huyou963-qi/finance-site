/**
 * 回填/增量同步美股日线与拆股事件到 mds.equity_daily_bar / mds.equity_split。
 * 数据源：Yahoo Finance v8 chart（免密钥）。首次按 range=max 拉全量历史，之后增量拉尾部。
 *
 * Usage:
 *   npm run equity:sync-prices                           # 市值前 100 成分 + 11 Sector ETF + SPY + 大类资产代理
 *   npm run equity:sync-prices:daily                     # 每日盘后增量：SPY + 11 Sector ETF + 大类资产 + 最新 S&P500 全成分 + 活跃中大盘股
 *   npm run equity:sync-prices -- --limit=500            # 市值前 500
 *   npm run equity:sync-prices -- --symbols=AAPL,GME     # 任意美股代码（不限 S&P500）
 *   npm run equity:sync-prices -- --index-date=2026-08-31 # 指定 S&P500 宇宙快照
 *   npm run equity:sync-prices -- --full                 # 强制重拉全量历史（含拆股事件）
 */
import { prisma } from "../../src/lib/prisma";
import { syncSymbolFromRemote } from "../../src/lib/equity/equityPriceStore";
import { BENCHMARK_ETF, SECTOR_ETF_SYMBOLS } from "../../src/lib/equity/gicsCatalog";
import { CURATED_ETF_SYMBOLS } from "../../src/lib/equity/etfCatalog";
import { MACRO_ASSET_SYMBOLS } from "../../src/lib/equity/macroAssetClasses";
import { SP500_INDEX_CODE } from "../../src/lib/equity/equitySecurities";
import { easternParts, equitySession } from "../../src/lib/equity/disclosureTiming";

function argValue(name: string): string | undefined {
  const eq = process.argv.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const i = process.argv.indexOf(name);
  if (i < 0) return undefined;
  return process.argv[i + 1];
}

function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function shiftIsoDay(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** 最近一个已收盘的美股交易日 YYYY-MM-DD（用于 --skip-fresh 幂等跳过已更新标的） */
function latestCompletedTradingDay(): string {
  const now = easternParts(new Date());
  const todaySession = equitySession(now.date);
  const closeMinute = todaySession?.closeMinute ?? 16 * 60;
  let cursor =
    todaySession?.open && now.hour * 60 + now.minute >= closeMinute + 15
      ? now.date
      : shiftIsoDay(now.date, -1);
  for (let i = 0; i < 10; i++) {
    const s = equitySession(cursor);
    if (s?.open) return cursor;
    cursor = shiftIsoDay(cursor, -1);
  }
  return cursor;
}

async function resolveDailySymbols(limit: number): Promise<string[]> {
  const latestIndex = await prisma.indexConstituent.findFirst({
    where: { indexCode: SP500_INDEX_CODE },
    orderBy: { asOfDate: "desc" },
    select: { asOfDate: true },
  });
  const [sp500Rows, coveredRows, topCapRows] = await Promise.all([
    latestIndex
      ? prisma.indexConstituent.findMany({
          where: { indexCode: SP500_INDEX_CODE, asOfDate: latestIndex.asOfDate },
          orderBy: { symbol: "asc" },
          select: { symbol: true },
        })
      : Promise.resolve([] as { symbol: string }[]),
    prisma.equityPriceCoverage.findMany({
      where: { notFound: false },
      orderBy: [{ lastDate: "desc" }, { symbol: "asc" }],
      take: limit,
      select: { symbol: true },
    }),
    prisma.equitySecurity.findMany({
      orderBy: [{ marketCap: { sort: "desc", nulls: "last" } }, { symbol: "asc" }],
      take: limit,
      select: { symbol: true },
    }),
  ]);

  const ordered: string[] = [];
  const seen = new Set<string>();
  const add = (sym: string) => {
    const key = sym.trim().toUpperCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    ordered.push(key);
  };

  // ① 核心基准、11 只 Sector ETF、精选行业主题 ETF 与大类资产代理（始终优先同步）
  add(BENCHMARK_ETF);
  for (const s of SECTOR_ETF_SYMBOLS) add(s);
  for (const s of CURATED_ETF_SYMBOLS) add(s);
  for (const s of MACRO_ASSET_SYMBOLS) add(s);
  // ② 最新 S&P 500 全部成分股
  for (const r of sp500Rows) add(r.symbol);
  // ③ 市值排名靠前的证券（NULLS LAST，修复旧版 NULL 顶掉大盘股的缺陷）
  for (const r of topCapRows) {
    if (ordered.length >= limit) break;
    add(r.symbol);
  }
  // ④ 库内已有日线覆盖的活跃标的（如非标普中大盘股 TOL / RKT）
  for (const r of coveredRows) {
    if (ordered.length >= limit) break;
    add(r.symbol);
  }
  return ordered;
}

async function main() {
  const symbolsArg = argValue("--symbols");
  const indexDate = argValue("--index-date");
  const daily = hasFlag("--daily");
  const full = hasFlag("--full");
  const skipFresh = !full && (hasFlag("--skip-fresh") || daily);
  const limit = Math.max(1, Number(argValue("--limit") ?? (daily ? 1500 : 100)) || (daily ? 1500 : 100));
  const delayMs = Math.max(80, Number(argValue("--delay-ms") ?? 150) || 150);
  const concurrency = Math.max(1, Math.min(8, Number(argValue("--concurrency") ?? (daily ? 4 : 1)) || 1));

  let symbols: string[];
  if (symbolsArg) {
    symbols = symbolsArg
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
  } else if (indexDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(indexDate)) throw new Error(`非法 --index-date: ${indexDate}`);
    const members = await prisma.indexConstituent.findMany({
      where: {
        indexCode: SP500_INDEX_CODE,
        asOfDate: new Date(`${indexDate}T00:00:00.000Z`),
      },
      orderBy: { symbol: "asc" },
      select: { symbol: true },
    });
    symbols = members.map((row) => row.symbol);
  } else if (daily) {
    symbols = await resolveDailySymbols(limit);
  } else {
    const rows = await prisma.equitySecurity.findMany({
      orderBy: [{ marketCap: { sort: "desc", nulls: "last" } }, { symbol: "asc" }],
      take: limit,
      select: { symbol: true },
    });
    symbols = [
      ...new Set([
        ...rows.map((r) => r.symbol),
        ...SECTOR_ETF_SYMBOLS,
        ...CURATED_ETF_SYMBOLS,
        BENCHMARK_ETF,
        // 历史阶段卡的大类资产行同样走 equity_daily_bar，随价格同步一起保鲜
        ...MACRO_ASSET_SYMBOLS,
      ]),
    ];
  }

  if (!symbols.length) {
    console.error("无标的可同步：请先 equity:seed-sp500 或使用 --symbols=");
    process.exitCode = 1;
    return;
  }

  const coverageRows = await prisma.equityPriceCoverage.findMany({
    where: { symbol: { in: symbols } },
    select: { symbol: true, lastDate: true, fullHistory: true },
  });
  const coverageMap = new Map(coverageRows.map((c) => [c.symbol, c]));
  const targetDay = latestCompletedTradingDay();

  const queue: { symbol: string; sinceSec?: number }[] = [];
  let skippedFresh = 0;
  for (const symbol of symbols) {
    const cov = coverageMap.get(symbol);
    const lastIso = cov?.lastDate ? cov.lastDate.toISOString().slice(0, 10) : null;
    if (skipFresh && cov?.fullHistory && lastIso && lastIso >= targetDay) {
      skippedFresh += 1;
      continue;
    }
    const sinceSec =
      !full && cov?.fullHistory && cov.lastDate
        ? Math.floor(cov.lastDate.getTime() / 1000)
        : undefined;
    queue.push({ symbol, sinceSec });
  }

  console.log(
    `syncing ${queue.length}/${symbols.length} symbols (skippedFresh=${skippedFresh}, targetDay=${targetDay}, concurrency=${concurrency}${full ? ", full" : ""})…`,
  );

  let ok = 0;
  let notFound = 0;
  let fail = 0;
  let cursor = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      const job = queue[idx];
      if (!job) return;
      try {
        const res = await syncSymbolFromRemote(job.symbol, { full, sinceSec: job.sinceSec });
        if (res) {
          ok += 1;
          console.log(
            `ok ${job.symbol} bars=${res.barCount} splits=${res.splitCount} source=${res.source}`,
          );
        } else {
          notFound += 1;
          console.warn(`not-found ${job.symbol}`);
        }
      } catch (e) {
        fail += 1;
        console.warn(`fail ${job.symbol}:`, e instanceof Error ? e.message : e);
      }
      await sleep(delayMs);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, queue.length)) }, () => worker()));

  console.log(
    JSON.stringify(
      { attempted: queue.length, total: symbols.length, skippedFresh, targetDay, ok, notFound, fail },
      null,
      2,
    ),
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
