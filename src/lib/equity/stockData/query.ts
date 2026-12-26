/**
 * 「股票数据」服务端取数：每个来源一次批量读取，再交给 resolve.ts 的纯函数逐格计算。
 * 结果不落库，进程内缓存 10 分钟。
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCuratedEtf } from "@/lib/equity/etfCatalog";
import { getQuarterlyFundamentalsBatch, type QuarterSnapshotRow } from "@/lib/equity/equityFundamentalsStore";
import { ensureDailyBars, getLatestRawDailyBarsDbOnly, getRawDailyBarWindowsDbOnly } from "@/lib/equity/equityPriceStore";
import { loadNasdaqSymbolDirectory } from "@/lib/equity/nasdaqSymbolDirectory";
import { createBoundedCache, estimateJsonBytes } from "@/lib/observability/boundedCache";
import type { RawDailyBar, SplitEvent } from "@/lib/equity/priceAdjustment";
import { loadAdequatePeriods, loadFundingPeriods } from "@/lib/quant/fundingData";
import { MIN_FILER_COVERAGE, type PeriodAgg } from "@/lib/quant/fundingFactors";
import type { InsiderMonthAgg } from "@/lib/quant/insiderFactors";
import { loadInsiderMonths } from "@/lib/quant/insiderFactorsData";
import {
  buildPitRowsFromBases,
  loadClosesAsOfBatch,
  loadPitSymbolBases,
  type PitDateRequest,
  type PitEquityRow,
  type PitSymbolBase,
} from "@/lib/quant/pitCrossSection";
import { getIndicator, normalizeParams } from "./indicatorRegistry";
import {
  LATEST_PIT_KEY,
  barWindowFor,
  benchmarkReturns,
  createMarketResolver,
  mergeWindows,
  resolveAsOfDate,
  resolveRangeDates,
  shiftMonths,
} from "./marketResolve";
import { earliestYearNeeded, resolveRow, type SymbolInput } from "./resolve";
import type { ColumnSpec, StockDataResponse, StockDataRow } from "./types";

/** 股票数据页取数时远端回补日线的软预算（毫秒） */
const ENSURE_BARS_BUDGET_MS = 8_000;
/** MCP 查到滞后冷门标的时按需增量回补尾部的短预算（毫秒） */
const MCP_REFRESH_BARS_BUDGET_MS = 2_500;
const ENSURE_BARS_CONCURRENCY = 4;

/** Beta 的基准：标普 500 指数基金，与月度因子快照一致 */
const BENCHMARK_SYMBOL = "SPY";
/**
 * 估值用的市值下限。截面因子按指数成分股取 1 亿美元；本页覆盖更小的公司，
 * 只拦明显的股本口径错（如把几千股当成总股本）。
 */
const MIN_MARKET_CAP = 1e6;

const adequate13fCache = createBoundedCache<Set<string>>({
  name: "equity:stock-data-adequate-13f",
  maxEntries: 4,
  ttlMs: 10 * 60_000,
});

/** 快速读取达到全市场覆盖门槛的 13F 报告期集合：优先走轻量级 institutional_filing 表（<5ms）并缓存 10 分钟，空表时回退扫 institutional_holding */
async function loadAdequate13fPeriodsFast(db: Prisma.TransactionClient): Promise<Set<string>> {
  const cached = adequate13fCache.get("default");
  if (cached) return cached;
  const rows = await db.$queryRaw<{ period_end: Date; n: bigint }[]>`
    SELECT period_end, COUNT(DISTINCT filer_cik) AS n
    FROM mds.institutional_filing
    WHERE submission_type IN ('13F-HR', '13F-HR/A') AND holdings_loaded = true
    GROUP BY period_end
  `;
  if (rows.length > 0) {
    const adequate = new Set<string>();
    for (const r of rows) {
      if (Number(r.n) >= MIN_FILER_COVERAGE) adequate.add(r.period_end.toISOString().slice(0, 10));
    }
    adequate13fCache.set("default", adequate);
    return adequate;
  }
  const fallback = await loadAdequatePeriods(MIN_FILER_COVERAGE, db);
  adequate13fCache.set("default", fallback);
  return fallback;
}

type MarketPlan = {
  windows: { from: string; to: string }[];
  /** 需要截止日可见基本面（估值、换手率）的显式日期 */
  pitDates: string[];
  /** 是否需要按「每标的最新有效收盘日」装配 PIT 行（asOf="latest" / 预设区间换手率） */
  needsLatestPit: boolean;
  /** 是否需要读取每标的最新单根日线与基准最新交易日（防 asOf="latest" 滞后超过回看窗） */
  needsLatestBars: boolean;
  needsBenchmark: boolean;
  /** 是否需要读日线（含技术指标） */
  needsBars: boolean;
  /** 内部人指标的截止日 */
  insiderDates: string[];
  /** 13F 机构持仓指标的截止日 */
  institutionalDates: string[];
};

/** 行情、估值、趋势、技术、内部人、机构持仓列要读哪些日线窗口、哪些日期的可见基本面 */
export function planMarketData(columns: readonly ColumnSpec[], today: string): MarketPlan | null {
  const windows: { from: string; to: string }[] = [];
  const pitDates = new Set<string>();
  const insiderDates = new Set<string>();
  const institutionalDates = new Set<string>();
  let needsLatestPit = false;
  let needsLatestBars = false;
  let needsBenchmark = false;
  let needsBars = false;
  for (const col of columns) {
    const def = getIndicator(col.indicatorId);
    const src = def?.source;
    if (!def || !src) continue;
    if (src.kind === "insider") {
      const params = normalizeParams(def, col.params);
      insiderDates.add(resolveAsOfDate(params.asOf, today));
      continue;
    }
    if (src.kind === "institutional") {
      const params = normalizeParams(def, col.params);
      const isLatest = !params.asOf || params.asOf.kind === "latest";
      institutionalDates.add(resolveAsOfDate(params.asOf, today));
      if (src.field === "ownershipPct") {
        if (isLatest) needsLatestPit = true;
        else pitDates.add(resolveAsOfDate(params.asOf, today));
      }
      continue;
    }
    if (src.kind !== "price" && src.kind !== "trend" && src.kind !== "valuation" && src.kind !== "technical") continue;
    const params = normalizeParams(def, col.params);
    const isLatest = !params.asOf || params.asOf.kind === "latest";
    if (src.kind === "valuation") {
      if (isLatest) { needsLatestPit = true; needsLatestBars = true; }
      else pitDates.add(resolveAsOfDate(params.asOf, today));
      needsBars = true;
      continue;
    }
    if (src.kind === "trend") {
      needsBenchmark = true;
      needsBars = true;
      if (isLatest) needsLatestBars = true;
      windows.push(barWindowFor("trend", params, today));
      continue;
    }
    if (src.kind === "technical") {
      needsBars = true;
      if (isLatest) needsLatestBars = true;
      windows.push(barWindowFor("technical", params, today));
      continue;
    }
    needsBars = true;
    if (src.field === "close") {
      if (isLatest) needsLatestBars = true;
      windows.push(barWindowFor("close", params, today));
    } else {
      const isPresetRange = !params.range || params.range.kind === "preset";
      if (isPresetRange) needsLatestBars = true;
      windows.push(barWindowFor("range", params, today));
      if (src.field === "rangeTurnover") {
        if (isPresetRange) needsLatestPit = true;
        else pitDates.add(resolveRangeDates(params.range, today).to);
      }
    }
  }
  if (!windows.length && !pitDates.size && !needsLatestPit && !insiderDates.size && !institutionalDates.size) return null;
  return {
    windows: mergeWindows(windows),
    pitDates: [...pitDates],
    needsLatestPit,
    needsLatestBars,
    needsBenchmark,
    needsBars: needsBars || windows.length > 0 || pitDates.size > 0 || needsLatestPit,
    insiderDates: [...insiderDates],
    institutionalDates: [...institutionalDates],
  };
}

type MarketData = {
  bars: Map<string, RawDailyBar[]>;
  splits: Map<string, SplitEvent[]>;
  pit: Map<string, Map<string, PitEquityRow>>;
  benchmark: Map<number, number> | null;
  benchmarkLatestDate: string | null;
  insider: Map<string, InsiderMonthAgg[]>;
  institutional: Map<string, PeriodAgg[]>;
  adequate13fPeriods?: Set<string>;
};

/** 进程内并发去重器：相同 key 的在飞异步任务只执行一次，结束后自动清理（含异常场景）。 */
export function createSingleFlight<T>() {
  const inFlight = new Map<string, Promise<T>>();
  return {
    run(key: string, loader: () => Promise<T>): Promise<T> {
      const existing = inFlight.get(key);
      if (existing) return existing;
      const promise = loader().finally(() => {
        if (inFlight.get(key) === promise) inFlight.delete(key);
      });
      inFlight.set(key, promise);
      return promise;
    },
    size: () => inFlight.size,
  };
}

async function runReadOnlyTx<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$executeRaw`SET LOCAL statement_timeout = '8000'`;
      return fn(tx);
    },
    { maxWait: 2000, timeout: 15000 },
  );
}

function withDb<T>(dbOnly: boolean, fn: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return dbOnly ? runReadOnlyTx(fn) : fn(prisma);
}

type SecurityDbRow = {
  symbol: string;
  name: string | null;
  gicsSector: string | null;
  gicsIndustryGroup: string | null;
  gicsIndustry: string | null;
  gicsSubIndustry: string | null;
  marketCap: number | null;
  website: string | null;
};

const SECURITY_CACHE_TTL_MS = 10 * 60_000;
const securityCache = createBoundedCache<{ row: SecurityDbRow | null }>({
  name: "equity:stock-data-security",
  maxEntries: 2_000,
  ttlMs: SECURITY_CACHE_TTL_MS,
  maxBytes: 4 * 1024 * 1024,
  sizeOf: estimateJsonBytes,
});
const securitySingleFlight = createSingleFlight<Map<string, SecurityDbRow | null>>();

async function loadSecuritiesCached(lookup: readonly string[], dbOnly: boolean): Promise<SecurityDbRow[]> {
  const out: SecurityDbRow[] = [];
  const missing: string[] = [];
  for (const sym of lookup) {
    const hit = securityCache.get(sym);
    if (hit !== undefined) {
      if (hit.row) out.push(hit.row);
    } else {
      missing.push(sym);
    }
  }
  if (missing.length > 0) {
    const key = `${dbOnly ? "ro" : "rw"}:${[...missing].sort().join(",")}`;
    const loaded = await securitySingleFlight.run(key, () =>
      withDb(dbOnly, async (db) => {
        const rows = await db.equitySecurity.findMany({
          where: { symbol: { in: missing } },
          select: {
            symbol: true, name: true, gicsSector: true, gicsIndustryGroup: true, gicsIndustry: true,
            gicsSubIndustry: true, marketCap: true, website: true,
          },
        });
        const bySymbol = new Map<string, SecurityDbRow | null>(missing.map((s) => [s, null]));
        for (const r of rows) bySymbol.set(r.symbol, r);
        return bySymbol;
      }),
    );
    for (const sym of missing) {
      const row = loaded.get(sym) ?? null;
      securityCache.set(sym, { row });
      if (row) out.push(row);
    }
  }
  return out;
}

const QUARTERLY_CACHE_TTL_MS = 5 * 60_000;
const quarterlyCache = createBoundedCache<QuarterSnapshotRow[]>({
  name: "equity:stock-data-quarterly",
  maxEntries: 600,
  ttlMs: QUARTERLY_CACHE_TTL_MS,
  maxBytes: 32 * 1024 * 1024,
  sizeOf: estimateJsonBytes,
});
const quarterlySingleFlight = createSingleFlight<Map<string, QuarterSnapshotRow[]>>();

async function loadQuarterlyCached(
  lookup: readonly string[],
  since: string,
  dbOnly: boolean,
): Promise<Map<string, QuarterSnapshotRow[]>> {
  const bySymbol = new Map<string, QuarterSnapshotRow[]>();
  const missing: string[] = [];
  for (const sym of lookup) {
    const hit = quarterlyCache.get(sym);
    if (hit !== undefined) bySymbol.set(sym, hit);
    else missing.push(sym);
  }
  if (missing.length > 0) {
    const key = `${dbOnly ? "ro" : "rw"}:${[...missing].sort().join(",")}`;
    const loaded = await quarterlySingleFlight.run(key, () =>
      withDb(dbOnly, (db) => getQuarterlyFundamentalsBatch(missing, {}, db)),
    );
    for (const sym of missing) {
      const rows = loaded.get(sym) ?? [];
      quarterlyCache.set(sym, rows);
      bySymbol.set(sym, rows);
    }
  }
  const filtered = new Map<string, QuarterSnapshotRow[]>();
  for (const [sym, rows] of bySymbol) {
    const kept = rows.filter((r) => r.fiscalDate >= since);
    if (kept.length) filtered.set(sym, kept);
  }
  return filtered;
}

const PIT_BASE_CACHE_TTL_MS = 5 * 60_000;
const PIT_BASE_CACHE_MAX = 600;
const PIT_BASE_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const pitBaseCache = createBoundedCache<PitSymbolBase>({
  name: "equity:stock-data-pit-base",
  maxEntries: PIT_BASE_CACHE_MAX,
  ttlMs: PIT_BASE_CACHE_TTL_MS,
  maxBytes: PIT_BASE_CACHE_MAX_BYTES,
  sizeOf: estimateJsonBytes,
});
const pitBaseSingleFlight = createSingleFlight<Map<string, PitSymbolBase>>();

async function loadPitBasesCached(
  lookup: readonly string[],
  dbOnly: boolean,
): Promise<Map<string, PitSymbolBase>> {
  const bases = new Map<string, PitSymbolBase>();
  const missing: string[] = [];
  for (const sym of lookup) {
    const hit = pitBaseCache.get(sym);
    if (hit !== undefined) bases.set(sym, hit);
    else missing.push(sym);
  }
  if (missing.length > 0) {
    const key = `${dbOnly ? "ro" : "rw"}:${[...missing].sort().join(",")}`;
    const loaded = await pitBaseSingleFlight.run(key, () =>
      withDb(dbOnly, (db) => loadPitSymbolBases(missing, db)),
    );
    for (const sym of missing) {
      const base = loaded.get(sym) ?? { quarters: [], lateSplitFactor: 1 };
      pitBaseCache.set(sym, base);
      bases.set(sym, base);
    }
  }
  return bases;
}

type SymbolClosesRecord = Record<string, { close: number; date: string }>;
const PIT_CLOSES_CACHE_TTL_MS = 2 * 60_000;
const pitClosesCache = createBoundedCache<SymbolClosesRecord>({
  name: "equity:stock-data-pit-closes",
  maxEntries: 600,
  ttlMs: PIT_CLOSES_CACHE_TTL_MS,
  maxBytes: 12 * 1024 * 1024,
  sizeOf: estimateJsonBytes,
});
const pitClosesSingleFlight = createSingleFlight<Map<string, Map<string, { close: number; date: string }>>>();

async function loadPitClosesCached(
  lookup: readonly string[],
  dates: readonly string[],
  dbOnly: boolean,
): Promise<Map<string, Map<string, { close: number; date: string }>>> {
  const uniqueDates = [...new Set(dates)].sort();
  const byDate = new Map<string, Map<string, { close: number; date: string }>>();
  if (!lookup.length || !uniqueDates.length) return byDate;
  const datesKey = uniqueDates.join(",");
  const missing: string[] = [];
  for (const sym of lookup) {
    const hit = pitClosesCache.get(`${sym}\0${datesKey}`);
    if (hit !== undefined) {
      for (const [d, entry] of Object.entries(hit)) {
        let inner = byDate.get(d);
        if (!inner) {
          inner = new Map();
          byDate.set(d, inner);
        }
        inner.set(sym, entry);
      }
    } else {
      missing.push(sym);
    }
  }
  if (missing.length > 0) {
    const key = `${dbOnly ? "ro" : "rw"}:${[...missing].sort().join(",")}\0${datesKey}`;
    const loaded = await pitClosesSingleFlight.run(key, () =>
      withDb(dbOnly, (db) => loadClosesAsOfBatch(missing, uniqueDates, db)),
    );
    const perSymbol = new Map<string, SymbolClosesRecord>(missing.map((s) => [s, {}]));
    for (const [d, inner] of loaded) {
      let target = byDate.get(d);
      if (!target) {
        target = new Map();
        byDate.set(d, target);
      }
      for (const [sym, entry] of inner) {
        target.set(sym, entry);
        const rec = perSymbol.get(sym);
        if (rec) rec[d] = entry;
      }
    }
    for (const [sym, rec] of perSymbol) {
      pitClosesCache.set(`${sym}\0${datesKey}`, rec);
    }
  }
  return byDate;
}

async function loadMarketData(
  plan: MarketPlan,
  lookup: string[],
  today: string,
  dbOnly: boolean,
): Promise<MarketData> {
  const barSymbols = plan.needsBenchmark ? [...new Set([...lookup, BENCHMARK_SYMBOL])] : lookup;
  // 估值/行情/技术列：网页端尽量补齐日线缺口（MCP 按需回补已在事务外完成），再只读库
  if (plan.needsBars && !dbOnly) {
    await ensureDailyBars(barSymbols, {
      concurrency: ENSURE_BARS_CONCURRENCY,
      budgetMs: ENSURE_BARS_BUDGET_MS,
    }).catch(() => ({ missing: [] as string[] }));
  }
  const insiderMinMonth = plan.insiderDates.length
    ? shiftMonths([...plan.insiderDates].sort()[0]!, -8).slice(0, 7) + "-01"
    : null;
  const instMinPeriod = plan.institutionalDates.length
    ? shiftMonths([...plan.institutionalDates].sort()[0]!, -18)
    : null;
  const latestQuerySymbols = plan.needsLatestBars ? [...new Set([...barSymbols, BENCHMARK_SYMBOL])] : [];
  const pitRequests: PitDateRequest[] = [
    ...plan.pitDates.map((d) => ({ key: d, date: d })),
    ...(plan.needsLatestPit
      ? [{ key: LATEST_PIT_KEY, date: today, staleDays: Number.POSITIVE_INFINITY }]
      : []),
  ];
  const needsExtraDb =
    plan.windows.length > 0 ||
    latestQuerySymbols.length > 0 ||
    plan.insiderDates.length > 0 ||
    plan.institutionalDates.length > 0;

  const [pitResult, extra] = await Promise.all([
    pitRequests.length
      ? Promise.all([
          loadPitBasesCached(lookup, dbOnly),
          loadPitClosesCached(lookup, pitRequests.map((r) => r.date), dbOnly),
        ]).then(([bases, closesByDate]) =>
          buildPitRowsFromBases(lookup, pitRequests, bases, closesByDate, { minPlausibleMarketCap: MIN_MARKET_CAP }),
        )
      : Promise.resolve(new Map<string, Map<string, PitEquityRow>>()),
    needsExtraDb
      ? withDb(dbOnly, async (db) => {
          const [barSets, latestBars, insiderMap, institutionalMap, adequate13fPeriods] = await Promise.all([
            plan.windows.length
              ? Promise.all(plan.windows.map((w) => getRawDailyBarWindowsDbOnly({
                  symbols: barSymbols, from: new Date(`${w.from}T00:00:00.000Z`), to: new Date(`${w.to}T00:00:00.000Z`),
                }, db)))
              : Promise.resolve([] as Awaited<ReturnType<typeof getRawDailyBarWindowsDbOnly>>[]),
            latestQuerySymbols.length
              ? getLatestRawDailyBarsDbOnly(latestQuerySymbols, db)
              : Promise.resolve(new Map<string, RawDailyBar>()),
            plan.insiderDates.length
              ? loadInsiderMonths(lookup, insiderMinMonth ?? undefined, db)
              : Promise.resolve(new Map<string, InsiderMonthAgg[]>()),
            plan.institutionalDates.length
              ? loadFundingPeriods(lookup, instMinPeriod ?? undefined, db)
              : Promise.resolve(new Map<string, PeriodAgg[]>()),
            plan.institutionalDates.length
              ? loadAdequate13fPeriodsFast(db)
              : Promise.resolve<Set<string> | undefined>(undefined),
          ]);
          return { barSets, latestBars, insiderMap, institutionalMap, adequate13fPeriods };
        })
      : Promise.resolve({
          barSets: [] as Awaited<ReturnType<typeof getRawDailyBarWindowsDbOnly>>[],
          latestBars: new Map<string, RawDailyBar>(),
          insiderMap: new Map<string, InsiderMonthAgg[]>(),
          institutionalMap: new Map<string, PeriodAgg[]>(),
          adequate13fPeriods: undefined as Set<string> | undefined,
        }),
  ]);
  const { barSets, latestBars, insiderMap, institutionalMap, adequate13fPeriods } = extra;
  const bars = new Map<string, RawDailyBar[]>();
  let splits = new Map<string, SplitEvent[]>();
  for (const set of barSets) {
    splits = set.splits;
    for (const [sym, list] of set.bars) bars.set(sym, [...(bars.get(sym) ?? []), ...list]);
  }
  // 将滞后标的库内最新单根补入 bars，确保 asOf="latest" 即使超过 14 天也能回退到实际最新交易日
  for (const [sym, latestBar] of latestBars) {
    if (sym === BENCHMARK_SYMBOL && !barSymbols.includes(BENCHMARK_SYMBOL)) continue;
    const list = bars.get(sym) ?? [];
    if (!list.some((b) => b.time === latestBar.time)) {
      list.push(latestBar);
      bars.set(sym, list);
    }
  }
  // 各窗口互不重叠，按时间拼接后仍是升序
  for (const list of bars.values()) list.sort((a, b) => a.time - b.time);
  const spyLatest = latestBars.get(BENCHMARK_SYMBOL) ?? bars.get(BENCHMARK_SYMBOL)?.at(-1) ?? null;
  const benchmarkLatestDate = spyLatest ? new Date(spyLatest.time * 1000).toISOString().slice(0, 10) : null;
  return {
    bars,
    splits,
    pit: pitResult,
    benchmark: plan.needsBenchmark ? benchmarkReturns(bars.get(BENCHMARK_SYMBOL)) : null,
    benchmarkLatestDate,
    insider: insiderMap,
    institutional: institutionalMap,
    adequate13fPeriods,
  };
}

type CachedSymbolResult =
  | { kind: "row"; row: StockDataRow; generatedAt: string }
  | { kind: "ignored"; generatedAt: string };

const CACHE_TTL_MS = 10 * 60_000;
const SYMBOL_CACHE_MAX = 4_000;
const SYMBOL_CACHE_MAX_BYTES = 24 * 1024 * 1024;
const symbolRowCache = createBoundedCache<CachedSymbolResult>({
  name: "equity:stock-data-symbol-row",
  maxEntries: SYMBOL_CACHE_MAX,
  ttlMs: CACHE_TTL_MS,
  maxBytes: SYMBOL_CACHE_MAX_BYTES,
  sizeOf: estimateJsonBytes,
});

/**
 * 上市目录首次下载要几秒（之后进程内缓存 24 小时）。最多等 1.5 秒，没等到就先不用它，
 * 下载照常在后台完成供下次使用；此时不认识的代码保留下来，而不是被误判成非美股。
 */
const DIRECTORY_WAIT_MS = 1500;
async function directoryWithin(ms: number) {
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), ms));
  return Promise.race([loadNasdaqSymbolDirectory().catch(() => null), timeout]);
}

/** 同一只证券在不同目录里可能写成 BRK.B 或 BRK-B */
const variants = (s: string) => [s, s.replace("-", ".")];

export async function queryStockData(
  symbols: readonly string[],
  columns: readonly ColumnSpec[],
  preIgnored: readonly string[] = [],
  options: { dbOnly?: boolean; refreshStaleBars?: boolean; refreshBudgetMs?: number } = {},
): Promise<StockDataResponse> {
  const dbOnly = options.dbOnly === true;
  const today = new Date().toISOString().slice(0, 10);
  const colKey = JSON.stringify([dbOnly, today, columns]);

  const hits = new Map<string, CachedSymbolResult>();
  const missing: string[] = [];
  const missingSeen = new Set<string>();
  for (const sym of symbols) {
    const entry = symbolRowCache.get(`${sym}\0${colKey}`);
    if (entry) {
      hits.set(sym, entry);
    } else if (!missingSeen.has(sym)) {
      missingSeen.add(sym);
      missing.push(sym);
    }
  }

  if (missing.length === 0) {
    const rows: StockDataRow[] = [];
    const ignored: string[] = [...preIgnored];
    let generatedAt = new Date().toISOString();
    for (const sym of symbols) {
      const hit = hits.get(sym)!;
      generatedAt = hit.generatedAt;
      if (hit.kind === "row") rows.push(hit.row);
      else ignored.push(sym);
    }
    return { rows, ignored, generatedAt };
  }

  // MCP 方案 A：仅对未命中缓存的滞后标的在开启只读事务前做短超时（默认 2.5s）尾部增量回补，超时自动降级读库
  if (dbOnly && options.refreshStaleBars && process.env.NODE_ENV !== "test") {
    const plan = planMarketData(columns, today);
    if (plan?.needsBars) {
      const refreshSymbols = [
        ...new Set([
          ...missing.flatMap(variants),
          ...(plan.needsBenchmark || plan.needsLatestBars ? [BENCHMARK_SYMBOL] : []),
        ]),
      ];
      await ensureDailyBars(refreshSymbols, {
        concurrency: ENSURE_BARS_CONCURRENCY,
        budgetMs: options.refreshBudgetMs ?? MCP_REFRESH_BARS_BUDGET_MS,
      }).catch(() => ({ missing: [] as string[] }));
    }
  }

  const { value, cacheable } = await readStockData(missing, columns, dbOnly, today);

  const freshRows = new Map(value.rows.map((r) => [r.symbol, r]));
  const freshIgnored = new Set(value.ignored);
  if (cacheable) {
    for (const sym of missing) {
      const row = freshRows.get(sym);
      if (row) {
        symbolRowCache.set(`${sym}\0${colKey}`, { kind: "row", row, generatedAt: value.generatedAt });
      } else if (freshIgnored.has(sym)) {
        symbolRowCache.set(`${sym}\0${colKey}`, { kind: "ignored", generatedAt: value.generatedAt });
      }
    }
  }

  const rows: StockDataRow[] = [];
  const ignored: string[] = [...preIgnored];
  for (const sym of symbols) {
    const hit = hits.get(sym);
    if (hit) {
      if (hit.kind === "row") rows.push(hit.row);
      else ignored.push(sym);
    } else {
      const row = freshRows.get(sym);
      if (row) rows.push(row);
      else if (freshIgnored.has(sym)) ignored.push(sym);
    }
  }
  return { rows, ignored, generatedAt: value.generatedAt };
}

async function readStockData(
  symbols: readonly string[],
  columns: readonly ColumnSpec[],
  dbOnly: boolean,
  today: string,
) {
  const lookup = [...new Set(symbols.flatMap(variants))];
  const since = `${earliestYearNeeded(columns, new Date().getUTCFullYear())}-01-01`;
  const needsFundamentals = columns.some((c) => {
    const src = getIndicator(c.indicatorId)?.source;
    if (!src) return false;
    if (src.kind === "security") return src.field === "statementProfile" || src.field.startsWith("latest");
    return src.kind === "statement" || src.kind === "ratio" || src.kind === "growth";
  });
  const plan = planMarketData(columns, today);
  const [securities, directory, fundamentalsRaw, market] = await Promise.all([
    loadSecuritiesCached(lookup, dbOnly),
    dbOnly ? Promise.resolve(null) : directoryWithin(DIRECTORY_WAIT_MS),
    needsFundamentals ? loadQuarterlyCached(lookup, since, dbOnly) : Promise.resolve(new Map<string, QuarterSnapshotRow[]>()),
    plan ? loadMarketData(plan, lookup, today, dbOnly) : Promise.resolve(null),
  ]);
  const norm = (s: string) => s.toUpperCase().replace(".", "-");
  const secBy = new Map(securities.map((s) => [norm(s.symbol), s]));
  const fundamentals = new Map([...fundamentalsRaw].map(([k, v]) => [norm(k), v]));
  const wanted = new Set(symbols);
  const dirBy = new Map((directory ?? []).filter((d) => wanted.has(d.symbol)).map((d) => [d.symbol, d]));
  const directoryReady = !!directory?.length;
  /** 同一证券两种写法（BRK-B / BRK.B）里取有数据的那个 */
  const pick = <T,>(m: Map<string, T> | undefined, symbol: string, has: (v: T) => boolean): T | undefined => {
    if (!m) return undefined;
    for (const v of variants(symbol)) {
      const hit = m.get(v);
      if (hit !== undefined && has(hit)) return hit;
    }
    return m.get(symbol);
  };

  const ignored: string[] = [];
  const rows = [];
  for (const symbol of symbols) {
    const sec = secBy.get(symbol);
    const dir = dirBy.get(symbol);
    const curatedEtf = getCuratedEtf(symbol);
    const quarters = fundamentals.get(symbol) ?? [];
    const bars = pick(market?.bars, symbol, (b) => b.length > 0) ?? [];
    const pitByDate = pick(market?.pit, symbol, (m) => [...m.values()].some((r) => r.quarters.length > 0)) ?? new Map();
    const hasPitQuarters = [...pitByDate.values()].some((r) => r.quarters.length > 0);
    // 美股判定：在证券主表、精选 ETF 目录、上市目录、基本面库或行情库任一处出现（目录没加载到时不据此剔除）
    if (!sec && !dir && !curatedEtf && !quarters.length && !bars.length && !hasPitQuarters && (directoryReady || dbOnly)) { ignored.push(symbol); continue; }
    const isFund = (dir?.type === "ETF" || Boolean(curatedEtf)) && !quarters.length && !hasPitQuarters;
    const insiderMonths = pick(market?.insider, symbol, (x) => x.length > 0) ?? [];
    const institutionalPeriods = pick(market?.institutional, symbol, (x) => x.length > 0) ?? [];
    const resolver = market
      ? createMarketResolver(
          {
            bars,
            splits: pick(market.splits, symbol, (x) => x.length > 0) ?? [],
            pitByDate,
            isFund,
            insiderMonths,
            institutionalPeriods,
          },
          {
            today,
            benchmark: market.benchmark,
            benchmarkLatestDate: market.benchmarkLatestDate,
            adequate13fPeriods: market.adequate13fPeriods,
          },
        )
      : undefined;
    const input: SymbolInput = {
      symbol,
      isFund,
      security: {
        name: sec?.name ?? curatedEtf?.name ?? dir?.name ?? null,
        exchange: dir?.exchange ?? curatedEtf?.exchange ?? null,
        gicsSector: sec?.gicsSector ?? curatedEtf?.gicsSector ?? null,
        gicsIndustryGroup: sec?.gicsIndustryGroup ?? null,
        gicsIndustry: sec?.gicsIndustry ?? curatedEtf?.gicsIndustry ?? null,
        gicsSubIndustry: sec?.gicsSubIndustry ?? curatedEtf?.gicsSubIndustry ?? null,
        marketCap: sec?.marketCap ?? null,
        website: sec?.website ?? null,
      },
      quarters,
    };
    rows.push(resolveRow(input, columns, resolver));
  }

  const value: StockDataResponse = { rows, ignored, generatedAt: new Date().toISOString() };
  // 目录没加载到时交易所、ETF 判定不完整，不缓存，下次重算
  return { value, cacheable: directoryReady || dbOnly };
}
