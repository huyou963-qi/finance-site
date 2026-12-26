/**
 * 批量回填美股公司基本信息档案（FMP / Yahoo Finance + SEC EDGAR + 东方财富美股 F10 + 兜底翻译），
 * 写入 mds.equity_security.metadata.companyProfile 并同步回写 website / irUrl / cusip / marketCap。
 *
 * Usage:
 *   npm run equity:sync-profiles                                                     # 默认 40 家
 *   npm run equity:sync-profiles -- --with-data --all --skip-fresh                   # 全部已有数据的公司（可断点续跑）
 *   npm run equity:sync-profiles -- --with-data --missing-en --all --skip-fmp --skip-sec --skip-eastmoney --skip-translate --concurrency=3
 *   npm run equity:sync-profiles -- --only-missing --limit=100
 *   npm run equity:sync-profiles -- --symbols=IBKR,AAPL,MSFT
 */
import { Prisma } from "@prisma/client";
import { prisma } from "../../src/lib/prisma";
import {
  isProfileFresh,
  readCachedCompanyProfile,
  refreshAndPersistCompanyProfile,
  type ProfileRefreshDiagnostics,
} from "../../src/lib/equity/stockOverview";

function argValue(name: string): string | undefined {
  const prefix = `${name}=`;
  const eqArg = process.argv.find((a) => a.startsWith(prefix));
  if (eqArg) return eqArg.slice(prefix.length);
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

type CandidateRow = {
  symbol: string;
  cik: string | null;
  metadata: unknown;
  gicsSector: string | null;
};

async function loadWithDataCandidates(limit: number | null): Promise<CandidateRow[]> {
  // 覆盖所有已在站内有数据的公司：S&P 500 分类、财报快照、日线行情、SEC 公告、内部人交易、经营简报
  const limitClause = limit != null ? Prisma.sql`LIMIT ${limit}` : Prisma.empty;
  const rows = await prisma.$queryRaw<
    { symbol: string; cik: string | null; metadata: unknown; gics_sector: string | null }[]
  >(Prisma.sql`
    SELECT s.symbol, s.cik, s.metadata, s.gics_sector
    FROM mds.equity_security s
    WHERE s.gics_sector IS NOT NULL
       OR EXISTS (SELECT 1 FROM mds.equity_fundamental_snapshot f WHERE f.symbol = s.symbol)
       OR EXISTS (SELECT 1 FROM mds.equity_daily_bar b WHERE b.symbol = s.symbol)
       OR EXISTS (SELECT 1 FROM mds.sec_filing sf WHERE sf.symbol = s.symbol)
       OR EXISTS (SELECT 1 FROM mds.insider_transaction it WHERE it.symbol = s.symbol)
       OR EXISTS (SELECT 1 FROM public.company_operating_brief cb WHERE cb.symbol = s.symbol)
    ORDER BY
      (CASE WHEN s.gics_sector IS NOT NULL THEN 0 ELSE 1 END) ASC,
      s.market_cap DESC NULLS LAST,
      s.symbol ASC
    ${limitClause}
  `);
  return rows.map((r) => ({
    symbol: r.symbol,
    cik: r.cik,
    metadata: r.metadata,
    gicsSector: r.gics_sector,
  }));
}

async function main() {
  const runAll = hasFlag("--all");
  const withData = hasFlag("--with-data");
  const onlyMissing = hasFlag("--only-missing");
  const missingEn = hasFlag("--missing-en");
  const skipFresh = hasFlag("--skip-fresh");
  const skipFmpFlag = hasFlag("--skip-fmp");
  const skipYahooFlag = hasFlag("--skip-yahoo");
  const skipSecFlag = hasFlag("--skip-sec");
  const skipEastmoneyFlag = hasFlag("--skip-eastmoney");
  const skipTranslateFlag = hasFlag("--skip-translate");
  const symbolsArg = argValue("--symbols");
  const limitRaw = argValue("--limit");
  const limit = runAll ? null : Math.max(1, Number(limitRaw ?? 40) || 40);
  const delayMs = Math.max(0, Number(argValue("--delay-ms") ?? (withData ? 150 : 350)) || 0);
  const concurrency = Math.max(1, Math.min(4, Number(argValue("--concurrency") ?? 1) || 1));

  let candidates: CandidateRow[];
  if (symbolsArg) {
    const syms = symbolsArg
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    candidates = await prisma.equitySecurity.findMany({
      where: { symbol: { in: syms } },
      select: { symbol: true, cik: true, metadata: true, gicsSector: true },
    });
  } else if (withData) {
    candidates = await loadWithDataCandidates(null);
  } else {
    const where = onlyMissing
      ? { OR: [{ marketCap: null }, { cik: null }, { website: null }] }
      : {};
    candidates = await prisma.equitySecurity.findMany({
      where,
      orderBy: [{ marketCapAsOf: "asc" }, { updatedAt: "asc" }, { symbol: "asc" }],
      take: limit ?? undefined,
      select: { symbol: true, cik: true, metadata: true, gicsSector: true },
    });
  }

  const totalMatched = candidates.length;
  if (missingEn) {
    candidates = candidates.filter((row) => {
      const cached = readCachedCompanyProfile(row.metadata);
      return !cached?.descriptionEn;
    });
  } else if (skipFresh) {
    candidates = candidates.filter((row) => !isProfileFresh(readCachedCompanyProfile(row.metadata)));
  }
  const skipped = totalMatched - candidates.length;
  if (withData && limit != null && candidates.length > limit) {
    candidates = candidates.slice(0, limit);
  }

  console.log(
    JSON.stringify({
      mode: symbolsArg
        ? "symbols"
        : missingEn
          ? "with-data:missing-en"
          : withData
            ? "with-data"
            : onlyMissing
              ? "only-missing"
              : "default",
      totalMatched,
      skipped,
      toProcess: candidates.length,
      concurrency,
      delayMs,
      skipFmp: skipFmpFlag,
      skipYahoo: skipYahooFlag,
      skipSec: skipSecFlag,
      skipEastmoney: skipEastmoneyFlag,
      skipTranslate: skipTranslateFlag,
    }),
  );

  let ok = 0;
  let fail = 0;
  let fmpOk = 0;
  let yahooOk = 0;
  let yahooDescOk = 0;
  let secOk = 0;
  let emOk = 0;
  let translatedOk = 0;
  let fmpCircuitOpen = skipFmpFlag;
  let consecutiveFmpQuotaErrors = 0;
  let consecutiveYahooRateLimits = 0;
  let done = 0;
  let cursor = 0;
  const startedAt = Date.now();

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= candidates.length) break;
      const row = candidates[idx]!;
      try {
        let diag: ProfileRefreshDiagnostics | null = null;
        const profile = await refreshAndPersistCompanyProfile(row.symbol, {
          existingCik: row.cik,
          existingMetadata: row.metadata,
          existingSector: row.gicsSector,
          force: true,
          skipFmp: fmpCircuitOpen,
          skipYahoo: skipYahooFlag,
          skipSec: skipSecFlag,
          skipEastmoney: skipEastmoneyFlag,
          skipTranslate: skipTranslateFlag,
          onDiagnostics: (d) => {
            diag = d;
          },
        });
        if (diag) {
          const d = diag as ProfileRefreshDiagnostics;
          if (d.fmpOk) {
            fmpOk += 1;
            consecutiveFmpQuotaErrors = 0;
          } else if (d.fmpError && /HTTP (402|429)\b/.test(d.fmpError)) {
            consecutiveFmpQuotaErrors += 1;
            if (!fmpCircuitOpen && consecutiveFmpQuotaErrors >= 5) {
              fmpCircuitOpen = true;
              console.warn(
                `[sync-profiles] FMP 连续触发限流/配额(${d.fmpError})，自动熔断 FMP 并改用 Yahoo Finance + SEC EDGAR + 东方财富继续回填`,
              );
            }
          }
          if (d.yahooOk) {
            yahooOk += 1;
            consecutiveYahooRateLimits = 0;
          } else if (d.yahooError && /429/.test(d.yahooError)) {
            consecutiveYahooRateLimits += 1;
            if (consecutiveYahooRateLimits >= 3) {
              console.warn(`[sync-profiles] Yahoo 触发 429，短暂退避 15 秒...`);
              await sleep(15_000);
              consecutiveYahooRateLimits = 0;
            }
          }
          if (d.secOk) secOk += 1;
          if (d.eastmoneyOk) emOk += 1;
          if (d.translatedOk) translatedOk += 1;
        }
        if (profile?.descriptionEn) yahooDescOk += 1;
        if (!profile) {
          fail += 1;
        } else {
          ok += 1;
        }
      } catch (e) {
        fail += 1;
        console.warn(`fail ${row.symbol}:`, e instanceof Error ? e.message : e);
      }

      done += 1;
      if (done % 50 === 0 || done === candidates.length) {
        const elapsedMin = Math.max(0.01, (Date.now() - startedAt) / 60_000);
        const ratePerMin = done / elapsedMin;
        const etaMin = ratePerMin > 0 ? (candidates.length - done) / ratePerMin : 0;
        console.log(
          `[${done}/${candidates.length}] ok=${ok} fail=${fail} descEn=${yahooDescOk} fmp=${fmpOk} yahoo=${yahooOk} sec=${secOk} em=${emOk} tr=${translatedOk} rate=${ratePerMin.toFixed(1)}/min eta=${etaMin.toFixed(1)}m`,
        );
      }
      if (delayMs > 0) await sleep(delayMs);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  console.log(
    JSON.stringify(
      {
        attempted: candidates.length,
        ok,
        fail,
        descEnFilled: yahooDescOk,
        fmpOk,
        yahooOk,
        secOk,
        emOk,
        translatedOk,
        fmpCircuitOpen,
        elapsedSec: Math.round((Date.now() - startedAt) / 1000),
      },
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
