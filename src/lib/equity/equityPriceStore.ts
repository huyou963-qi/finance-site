/**
 * 美股日线价格持久层：db-first + 缺口增量拼接。
 *
 * - 覆盖任意美股代码（不限 S&P500 成分），首次访问按 range=max 全量回填。
 * - 表：mds.equity_daily_bar（Yahoo quote 口径）、mds.equity_split（精确拆股）、
 *       mds.equity_price_coverage（每标的回填状态，取代进程内 TTL）。
 * - 三种复权由 priceAdjustment.ts 精确计算；库内只存原始口径，不存派生值。
 *
 * 设计依据：docs/research/US_EQUITY_STOCK_DRILLDOWN_DESIGN.md
 */

import { validEquityQuote } from "./dailyPriceUniverse";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  adjustDailyBars,
  sharesAtDate,
  sanitizeRawDailyBars,
  type AdjustedBar,
  type PriceAdjustmentMode,
  type RawDailyBar,
  type SplitEvent,
} from "@/lib/equity/priceAdjustment";
import {
  fetchYahooChart,
  FULL_HISTORY_PERIOD1,
  YahooSymbolNotFoundError,
  type YahooBar,
  type YahooSplit,
} from "@/lib/equity/yahooChart";
import type { ClosePoint } from "@/lib/equity/sectorReturns";

const DAY_SEC = 86400;
const BATCH_DELAY_MS = 80;
/** 尾部新鲜度：距上次远端检查不足此时长且已是最新交易日，则不再打远端 */
const FRESH_TTL_MS = 30 * 60 * 1000;
/** 确认不存在的标的，冷却期内不重试 */
const NOT_FOUND_TTL_MS = 24 * 60 * 60 * 1000;
const UPSERT_CHUNK = 500;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function normalizeSymbol(raw: string): string {
  return raw.trim().toUpperCase();
}

/** Yahoo 时间戳（开盘时刻）→ 当日 UTC 零点秒 */
function toUtcDayStartSec(timeSec: number): number {
  return Math.floor(timeSec / DAY_SEC) * DAY_SEC;
}

function isWeekendUtc(daySec: number): boolean {
  const dow = new Date(daySec * 1000).getUTCDay();
  return dow === 0 || dow === 6;
}

/** 最近一个「应已收盘」的交易日（不含节假日日历，故允许 1 日误差由 TTL 兜底） */
function lastCompleteTradingDaySec(nowSec = Math.floor(Date.now() / 1000)): number {
  let day = toUtcDayStartSec(nowSec) - DAY_SEC;
  while (isWeekendUtc(day)) day -= DAY_SEC;
  return day;
}

function dateOnly(daySec: number): Date {
  return new Date(daySec * 1000);
}

// ---------------------------------------------------------------- 落库

async function upsertBars(
  symbol: string,
  bars: readonly YahooBar[],
  source: string,
  db: Prisma.TransactionClient,
): Promise<number> {
  if (bars.length === 0) return 0;

  // 按 UTC 日去重（Yahoo 偶发盘中重复帧，保留最后一条）
  const byDay = new Map<number, YahooBar>();
  for (const b of bars) byDay.set(toUtcDayStartSec(b.time), b);
  const rows = [...byDay.entries()].sort((a, b) => a[0] - b[0]);

  let written = 0;
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    const chunk = rows.slice(i, i + UPSERT_CHUNK);
    const values = chunk.map(([daySec, b]) =>
      Prisma.sql`(${randomUUID()}::uuid, ${symbol}, ${dateOnly(daySec)}::date, ${b.open}, ${b.high}, ${b.low}, ${b.close}, ${b.adjClose}, ${b.volume}, ${source}, CURRENT_TIMESTAMP)`,
    );
    written += await db.$executeRaw`
      INSERT INTO "mds"."equity_daily_bar"
        ("id", "symbol", "date", "open", "high", "low", "close", "adj_close", "volume", "source", "updated_at")
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("symbol", "date") DO UPDATE SET
        "open" = EXCLUDED."open",
        "high" = EXCLUDED."high",
        "low" = EXCLUDED."low",
        "close" = EXCLUDED."close",
        "adj_close" = EXCLUDED."adj_close",
        "volume" = EXCLUDED."volume",
        "source" = EXCLUDED."source",
        "updated_at" = CURRENT_TIMESTAMP
    `;
  }
  return written;
}

async function upsertSplits(symbol: string, splits: readonly YahooSplit[], db: Prisma.TransactionClient): Promise<void> {
  if (splits.length === 0) return;
  const values = splits.map(
    (s) =>
      Prisma.sql`(${randomUUID()}::uuid, ${symbol}, ${new Date(`${s.exDate}T00:00:00.000Z`)}::date, ${s.ratio}, ${s.numerator}, ${s.denominator})`,
  );
  await db.$executeRaw`
    INSERT INTO "mds"."equity_split"
      ("id", "symbol", "ex_date", "ratio", "numerator", "denominator")
    VALUES ${Prisma.join(values)}
    ON CONFLICT ("symbol", "ex_date") DO UPDATE SET
      "ratio" = EXCLUDED."ratio",
      "numerator" = EXCLUDED."numerator",
      "denominator" = EXCLUDED."denominator"
  `;
}

// ---------------------------------------------------------------- 远端回补

type CoverageRow = {
  symbol: string;
  firstDate: Date | null;
  lastDate: Date | null;
  fullHistory: boolean;
  lastCheckedAt: Date | null;
  notFound: boolean;
  source: string | null;
};

async function readCoverage(symbols: string[]): Promise<Map<string, CoverageRow>> {
  if (symbols.length === 0) return new Map();
  const rows = await prisma.equityPriceCoverage.findMany({
    where: { symbol: { in: symbols } },
  });
  return new Map(rows.map((r) => [r.symbol, r as CoverageRow]));
}

async function writeCoverage(
  symbol: string,
  patch: Partial<Omit<CoverageRow, "symbol">>,
  db: Prisma.TransactionClient = prisma,
): Promise<void> {
  await db.equityPriceCoverage.upsert({
    where: { symbol },
    create: { symbol, ...patch },
    update: patch,
  });
}

type SyncSymbolResult = { barCount: number; splitCount: number; source: string };
type InFlightSyncEntry = { full: boolean; promise: Promise<SyncSymbolResult | null> };

const inFlightSymbolSync = new Map<string, InFlightSyncEntry>();

/**
 * 拉取并落库。首次（未 fullHistory）取 range=max 全量；之后按 period1 增量拉尾部并拼接。
 * 返回 null 表示远端确认无此标的。
 * 按 symbol 做进程内 single-flight 去重，避免并发冷回补打爆 Yahoo 或引发 PG upsert 死锁。
 */
export async function syncSymbolFromRemote(
  symbol: string,
  opts: { full?: boolean; sinceSec?: number; expectedSplits?: readonly YahooSplit[] } = {},
): Promise<SyncSymbolResult | null> {
  const sym = normalizeSymbol(symbol);
  if (!sym) return null;
  const wantFull = Boolean(opts.full || opts.sinceSec == null);

  const existing = inFlightSymbolSync.get(sym);
  if (existing) {
    if (!wantFull || existing.full) {
      return existing.promise;
    }
    // 已有 tail 在飞而当前显式需要 full：先等 tail 结束再串行执行 full，避免同标的并发写事务死锁
    await existing.promise.catch(() => {});
  }

  const recheck = inFlightSymbolSync.get(sym);
  if (recheck && (!wantFull || recheck.full)) {
    return recheck.promise;
  }

  const promise = runSyncSymbolFromRemote(sym, opts).finally(() => {
    if (inFlightSymbolSync.get(sym)?.promise === promise) {
      inFlightSymbolSync.delete(sym);
    }
  });
  inFlightSymbolSync.set(sym, { full: wantFull, promise });
  return promise;
}

async function runSyncSymbolFromRemote(
  sym: string,
  opts: { full?: boolean; sinceSec?: number; expectedSplits?: readonly YahooSplit[] } = {},
): Promise<SyncSymbolResult | null> {
  try {
    const wantFull = opts.full || opts.sinceSec == null;
    const nowSec = Math.floor(Date.now() / 1000);
    const chart = await fetchYahooChart(sym, {
      // period1=0 取上市首日起的真日线；勿用 range=max（Yahoo 会降采样成月线）
      period1: wantFull ? FULL_HISTORY_PERIOD1 : opts.sinceSec! - 10 * DAY_SEC,
      period2: nowSec + DAY_SEC,
      interval: "1d",
    });

    // A new split changes the scale of all Yahoo quotes, including history outside the tail.
    if (opts.expectedSplits?.some(event => !chart.splits.some(s =>
      s.exDate === event.exDate && s.ratio === event.ratio))) {
      throw new Error("Split disappeared during history refresh " + sym);
    }
    if (!wantFull && chart.splits.length) {
      const known = await prisma.equitySplit.findMany({
        where: { symbol: sym, exDate: { in: chart.splits.map(s => new Date(s.exDate)) } },
        select: { exDate: true, ratio: true },
      });
      if (chart.splits.some(s => !known.some(k => k.exDate.toISOString().slice(0, 10) === s.exDate && k.ratio === s.ratio))) {
        return runSyncSymbolFromRemote(sym, { full: true, expectedSplits: chart.splits });
      }
    }
    if (chart.bars.length === 0) {
      await writeCoverage(sym, { lastCheckedAt: new Date() });
      return null;
    }

    // Exclude non-equity proxies (forex, yields, futures, crypto) with other price conventions.
    const quotes = /^[A-Z][A-Z0-9.-]*$/.test(sym) ? chart.bars.filter(validEquityQuote) : chart.bars;
    if (quotes.length !== chart.bars.length) {
      console.warn("equity quote rejected", sym, chart.bars.length - quotes.length);
      if (!quotes.length || quotes.at(-1) !== chart.bars.at(-1)) throw new Error("Invalid closing quote " + sym);
    }
    const first = toUtcDayStartSec(quotes[0]!.time);
    const last = toUtcDayStartSec(quotes[quotes.length - 1]!.time);
    // A split changes the entire price scale. Never leave a partially rewritten series.
    await prisma.$transaction(async db => {
      if (wantFull && chart.splits.length) {
        const prior = await db.equityDailyBar.findMany({ where: { symbol: sym }, select: { date: true } });
        const days = new Set(quotes.map(b => toUtcDayStartSec(b.time)));
        if (prior.some(b => !days.has(b.date.getTime() / 1000))) {
          throw new Error("Incomplete history for split refresh " + sym);
        }
      }
      await upsertBars(sym, quotes, "yahoo", db);
      if (wantFull) await upsertSplits(sym, chart.splits, db);
      await writeCoverage(sym, {
        lastCheckedAt: new Date(),
        notFound: false,
        source: "yahoo",
        lastDate: dateOnly(last),
        ...(wantFull ? { firstDate: dateOnly(first), fullHistory: true } : {}),
      }, db);
    }, { timeout: 60_000 });

    return { barCount: quotes.length, splitCount: chart.splits.length, source: "yahoo" };
  } catch (e) {
    if (e instanceof YahooSymbolNotFoundError) {
      await writeCoverage(sym, { notFound: true, lastCheckedAt: new Date() });
      return null;
    }
    throw e;
  }
}

/** 判断是否需要打远端 */
function needsRemote(
  cov: CoverageRow | undefined,
  wantFromSec: number | null,
  nowMs: number,
): "full" | "tail" | null {
  if (!cov) return "full";
  if (cov.notFound) {
    const age = cov.lastCheckedAt ? nowMs - cov.lastCheckedAt.getTime() : Infinity;
    return age > NOT_FOUND_TTL_MS ? "full" : null;
  }
  if (!cov.fullHistory) return "full";

  // 请求区间早于已回填起点：全量已拉过，说明起点即上市首日，无需再拉
  void wantFromSec;

  const freshAge = cov.lastCheckedAt ? nowMs - cov.lastCheckedAt.getTime() : Infinity;
  if (freshAge < FRESH_TTL_MS) return null;

  const lastSec = cov.lastDate ? Math.floor(cov.lastDate.getTime() / 1000) : 0;
  return lastSec < lastCompleteTradingDaySec(Math.floor(nowMs / 1000)) ? "tail" : null;
}

// ---------------------------------------------------------------- 读取

type DbBarRow = {
  date: Date;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number;
  adjClose: number;
  volume: number | null;
};

function rowToRaw(r: DbBarRow): RawDailyBar {
  return {
    time: Math.floor(r.date.getTime() / 1000),
    open: r.open,
    high: r.high,
    low: r.low,
    close: r.close,
    adjClose: r.adjClose,
    volume: r.volume,
  };
}

async function readSplits(symbols: string[], db: Prisma.TransactionClient = prisma): Promise<Map<string, SplitEvent[]>> {
  if (symbols.length === 0) return new Map();
  const rows = await db.equitySplit.findMany({
    where: { symbol: { in: symbols } },
    orderBy: [{ symbol: "asc" }, { exDate: "asc" }],
    select: { symbol: true, exDate: true, ratio: true },
  });
  const out = new Map<string, SplitEvent[]>();
  for (const r of rows) {
    const list = out.get(r.symbol) ?? [];
    list.push({ exDate: r.exDate.toISOString().slice(0, 10), ratio: r.ratio });
    out.set(r.symbol, list);
  }
  return out;
}

export type EnsureDailyBarsOptions = {
  /** 并行回补并发数，默认 1（保持原串行行为） */
  concurrency?: number;
  /** 软超时：超过后跳过剩余远端回补，已完成的仍生效；默认不限制 */
  budgetMs?: number;
};

/**
 * 确保 symbols 的日线已回填至最新（缺口拼接），返回确实无数据的标的。
 */
export async function ensureDailyBars(
  symbols: string[],
  opts: EnsureDailyBarsOptions = {},
): Promise<{ missing: string[] }> {
  const unique = [...new Set(symbols.map(normalizeSymbol).filter(Boolean))];
  const nowMs = Date.now();
  const coverage = await readCoverage(unique);
  const missing: string[] = [];
  const concurrency = Math.max(1, opts.concurrency ?? 1);
  const budgetMs = opts.budgetMs;
  const started = Date.now();

  type Job = { sym: string; action: "full" | "tail"; sinceSec?: number };
  const jobs: Job[] = [];
  for (const sym of unique) {
    const cov = coverage.get(sym);
    const action = needsRemote(cov, null, nowMs);
    if (!action) {
      if (cov?.notFound) missing.push(sym);
      continue;
    }
    jobs.push({
      sym,
      action,
      sinceSec:
        action === "tail" && cov?.lastDate
          ? Math.floor(cov.lastDate.getTime() / 1000)
          : undefined,
    });
  }

  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (cursor < jobs.length) {
      if (budgetMs != null && Date.now() - started >= budgetMs) break;
      const i = cursor++;
      const job = jobs[i];
      if (!job) break;
      const res = await syncSymbolFromRemote(job.sym, {
        full: job.action === "full",
        sinceSec: job.sinceSec,
      });
      if (!res) missing.push(job.sym);
      if (concurrency === 1) await sleep(BATCH_DELAY_MS);
    }
  });
  await Promise.all(workers);

  return { missing };
}

export type DailyBarsQuery = {
  /** 复权模式，默认 forward */
  mode?: PriceAdjustmentMode;
  /** 返回区间（UTC 秒，含端点）；省略则返回全部 */
  fromSec?: number;
  toSec?: number;
  /** 只保留最后 N 根（在区间过滤之后）；优先在 DB 层 LIMIT，避免全表进内存 */
  limit?: number;
};

/** 分页是否还有更早的有效日线；不能用清洗后的页长判断历史终点。 */
export async function hasEarlierDailyBars(symbol: string, beforeSec: number): Promise<boolean> {
  const row = await prisma.equityDailyBar.findFirst({
    where: {
      symbol: normalizeSymbol(symbol),
      date: { lt: dateOnly(toUtcDayStartSec(beforeSec)) },
      close: { gt: 0 },
    },
    orderBy: { date: "desc" },
    select: { date: true },
  });
  return row != null;
}

const BAR_SELECT = {
  date: true,
  open: true,
  high: true,
  low: true,
  close: true,
  adjClose: true,
  volume: true,
} as const;

/** 单标的日线：有 from/to/limit 时在 SQL 裁剪，禁止无界全表默认路径被页面打穿。 */
async function fetchRawDailyBarRows(
  symbol: string,
  query: { fromSec?: number; toSec?: number; limit?: number },
): Promise<DbBarRow[]> {
  const dateFilter: { gte?: Date; lte?: Date } = {};
  if (query.fromSec != null) dateFilter.gte = dateOnly(toUtcDayStartSec(query.fromSec));
  if (query.toSec != null) dateFilter.lte = dateOnly(toUtcDayStartSec(query.toSec));

  const where: Prisma.EquityDailyBarWhereInput = {
    symbol,
    ...(Object.keys(dateFilter).length > 0 ? { date: dateFilter } : {}),
  };

  const take = query.limit != null && query.limit > 0 ? query.limit : undefined;
  if (take != null) {
    const rows = await prisma.equityDailyBar.findMany({
      where,
      orderBy: { date: "desc" },
      take,
      select: BAR_SELECT,
    });
    rows.reverse();
    return rows;
  }

  return prisma.equityDailyBar.findMany({
    where,
    orderBy: { date: "asc" },
    select: BAR_SELECT,
  });
}

/**
 * 单标的复权日线。
 * - 前复权 / 不复权：按 from/to/limit 在 DB 裁剪后再算（拆股事件仍全量读取）。
 * - 后复权：额外取库内最早一根作锚点 K，再与窗口合并复权，避免为锚点拉全历史。
 */
export async function getAdjustedDailyBars(
  symbol: string,
  query: DailyBarsQuery = {},
  options: { dbOnly?: boolean } = {},
): Promise<{ bars: AdjustedBar[]; source: string | null; found: boolean }> {
  const sym = normalizeSymbol(symbol);
  if (!options.dbOnly) {
    const { missing } = await ensureDailyBars([sym]);
    if (missing.includes(sym)) return { bars: [], source: null, found: false };
  }

  const mode = query.mode ?? "forward";
  const bounded =
    query.fromSec != null || query.toSec != null || (query.limit != null && query.limit > 0);

  const [rows, splitsBySymbol, cov] = await Promise.all([
    fetchRawDailyBarRows(sym, {
      fromSec: query.fromSec,
      toSec: query.toSec,
      limit: query.limit,
    }),
    readSplits([sym]),
    prisma.equityPriceCoverage.findUnique({ where: { symbol: sym } }),
  ]);

  // A bounded page before inception (or across a holiday) is empty, not an unknown ticker.
  if (rows.length === 0) return {
    bars: [], source: cov?.source ?? null,
    found: cov?.firstDate != null && !cov.notFound,
  };

  let mergeRows = rows;
  if (mode === "backward" && bounded) {
    const earliest = await prisma.equityDailyBar.findFirst({
      where: { symbol: sym },
      orderBy: { date: "asc" },
      select: BAR_SELECT,
    });
    if (earliest && rows[0]!.date.getTime() !== earliest.date.getTime()) {
      mergeRows = [earliest, ...rows];
    }
  }

  const raw = sanitizeRawDailyBars(mergeRows.map(rowToRaw));
  if (raw.length === 0) return { bars: [], source: null, found: false };
  const adjusted = adjustDailyBars(raw, splitsBySymbol.get(sym) ?? [], mode);

  let out = adjusted;
  if (query.fromSec != null) out = out.filter((b) => b.time >= query.fromSec!);
  if (query.toSec != null) out = out.filter((b) => b.time <= query.toSec!);
  if (query.limit != null && query.limit > 0 && out.length > query.limit) {
    out = out.slice(-query.limit);
  }

  return { bars: out, source: cov?.source ?? "yahoo", found: true };
}

/**
 * 批量复权收盘价（收益计算专用，一律用前复权 = 总收益口径）。
 * drop-in 兼容旧的 fetchSymbolDailyCloses 签名。
 */
export async function getDailyClosesDbFirst(
  symbols: string[],
  limit = 320,
): Promise<{
  closes: Record<string, ClosePoint[]>;
  source: string | null;
  missing: string[];
}> {
  const unique = [...new Set(symbols.map(normalizeSymbol).filter(Boolean))];
  if (unique.length === 0) return { closes: {}, source: null, missing: [] };

  const { missing } = await ensureDailyBars(unique);
  const usable = unique.filter((s) => !missing.includes(s));
  const take = Math.max(1, Math.floor(limit > 0 ? limit : 320));

  // 每标的只取最近 take 根，避免 sector/industry 一次拖全历史进内存
  const [rows, splitsBySymbol] = await Promise.all([
    prisma.$queryRaw<(DbBarRow & { symbol: string })[]>`
      SELECT symbol, date, open, high, low, close, adj_close AS "adjClose", volume
      FROM (
        SELECT symbol, date, open, high, low, close, adj_close, volume,
               ROW_NUMBER() OVER (PARTITION BY symbol ORDER BY date DESC) AS rn
        FROM mds.equity_daily_bar
        WHERE symbol = ANY(${usable})
      ) t
      WHERE rn <= ${take}
      ORDER BY symbol ASC, date ASC
    `,
    readSplits(usable),
  ]);

  const rawBySymbol = new Map<string, RawDailyBar[]>();
  for (const r of rows) {
    const list = rawBySymbol.get(r.symbol) ?? [];
    list.push(rowToRaw(r));
    rawBySymbol.set(r.symbol, list);
  }

  const closes: Record<string, ClosePoint[]> = {};
  const notUsable = [...missing];
  for (const sym of usable) {
    const raw = sanitizeRawDailyBars(rawBySymbol.get(sym) ?? []);
    if (raw.length < 2) {
      notUsable.push(sym);
      continue;
    }
    // 前复权 close 即 adjClose（总收益），收益计算的正确口径
    const adj = adjustDailyBars(raw, splitsBySymbol.get(sym) ?? [], "forward");
    const pts = adj.map((b) => ({ time: b.time, close: b.close }));
    closes[sym] = limit > 0 && pts.length > limit ? pts.slice(-limit) : pts;
  }

  return { closes, source: "yahoo", missing: [...new Set(notUsable)] };
}

/**
 * 只读库的每标的最新收盘价（不触发远端回补）。
 * 供全市场聚合视图（sectors 首页 500+ 只）低成本现算估值；缺价的 symbol 不在结果里。
 * 最新一根的原始 close 即当前价（拆股调整只影响历史根），无需走复权管线。
 */
export async function getLatestClosesDbOnly(symbols: string[]): Promise<Map<string, number>> {
  const unique = [...new Set(symbols.map(normalizeSymbol).filter(Boolean))];
  if (unique.length === 0) return new Map();
  const rows = await prisma.$queryRaw<{ symbol: string; close: number }[]>`
    SELECT DISTINCT ON (symbol) symbol, close
    FROM mds.equity_daily_bar
    WHERE symbol = ANY(${unique}) AND close > 0
    ORDER BY symbol, date DESC
  `;
  return new Map(rows.map((r) => [r.symbol, Number(r.close)]));
}

/**
 * 只读库的每标的最新一根原始日线（不触发远端回补，支持传入事务 client）。
 * 供 asOf="latest" 在标的滞后超过固定回看窗时回退至库内最近有效交易日，同时获取基准最新交易日。
 */
export async function getLatestRawDailyBarsDbOnly(
  symbols: readonly string[],
  db: Prisma.TransactionClient = prisma,
): Promise<Map<string, RawDailyBar>> {
  const unique = [...new Set(symbols.map(normalizeSymbol).filter(Boolean))];
  if (unique.length === 0) return new Map();
  const rows = await db.$queryRaw<
    {
      symbol: string;
      date: Date;
      open: number | null;
      high: number | null;
      low: number | null;
      close: number;
      adj_close: number | null;
      volume: number | null;
    }[]
  >`
    SELECT DISTINCT ON (symbol) symbol, date, open, high, low, close, adj_close, volume
    FROM mds.equity_daily_bar
    WHERE symbol = ANY(${unique}) AND close > 0
    ORDER BY symbol, date DESC
  `;
  return new Map(
    rows.map((r) => {
      const close = Number(r.close);
      return [
        r.symbol,
        rowToRaw({
          date: r.date,
          open: r.open == null ? close : Number(r.open),
          high: r.high == null ? close : Number(r.high),
          low: r.low == null ? close : Number(r.low),
          close,
          adjClose: r.adj_close == null ? close : Number(r.adj_close),
          volume: r.volume == null ? null : Number(r.volume),
        }),
      ];
    }),
  );
}

export type AdjustedCloseInWindow = { date: Date; adjClose: number };
export type DailyCloseDbRow = {
  symbol: string;
  date: Date;
  close: number;
  adjClose: number;
};

/** 多标的历史价格区间的统一只读入口；不会触发远端回补。 */
export async function getDailyCloseRowsDbOnly(options: {
  symbols: readonly string[];
  from: Date;
  to: Date;
}): Promise<DailyCloseDbRow[]> {
  const symbols = [...new Set(options.symbols.map(normalizeSymbol).filter(Boolean))];
  if (symbols.length === 0 || options.from > options.to) return [];
  return prisma.equityDailyBar.findMany({
    where: {
      symbol: { in: symbols },
      date: { gte: options.from, lte: options.to },
    },
    orderBy: [{ symbol: "asc" }, { date: "asc" }],
    select: { symbol: true, date: true, close: true, adjClose: true },
  });
}

/**
 * 只读库内价格、在给定窗口内取最早或最晚一根有效复权收盘价。
 * 这是事件评分、回测到期结算等单点日期对齐的公共入口；不会触发远端回补。
 */
export async function getAdjustedCloseInWindowDbOnly(options: {
  symbol: string;
  from: Date;
  to: Date;
  prefer: "earliest" | "latest";
}): Promise<AdjustedCloseInWindow | null> {
  const symbol = normalizeSymbol(options.symbol);
  if (!symbol || options.from > options.to) return null;
  return prisma.equityDailyBar.findFirst({
    where: {
      symbol,
      date: { gte: options.from, lte: options.to },
      adjClose: { gt: 0 },
    },
    select: { date: true, adjClose: true },
    orderBy: { date: options.prefer === "earliest" ? "asc" : "desc" },
  });
}

/** DB-only supply denominator; 20 nominal daily volumes normalized to the requested share basis. */
export async function getOwnershipMarketContext(symbol: string, asOf: string) {
  const [rows, splitMap, coverage] = await Promise.all([
    fetchRawDailyBarRows(symbol, { toSec: Date.parse(asOf) / 1000, limit: 20 }),
    readSplits([symbol]), prisma.equityPriceCoverage.findUnique({ where: { symbol } }),
  ]);
  const splits = splitMap.get(symbol) ?? [];
  const nominal = adjustDailyBars(sanitizeRawDailyBars(rows.map(rowToRaw)), splits, "none");
  const volumes = nominal.map(b => b.volume == null ? null : sharesAtDate(b.volume, new Date(b.time * 1000).toISOString().slice(0,10), asOf, splits));
  const latest = rows.at(-1)?.date.toISOString().slice(0,10) ?? null;
  const fresh = latest != null && Date.parse(asOf) - Date.parse(latest) <= 7 * 86400000;
  const adv20 = coverage?.fullHistory && volumes.length === 20 && volumes.every(v => v != null && v > 0) && fresh
    ? volumes.reduce<number>((sum,v) => sum + (v ?? 0), 0) / 20 : null;
  return { splits, adv20, volumeDays: volumes.length, latest, source: coverage?.source ?? null,
    issue: adv20 == null ? "需要最近七日内结束的20根有效日线成交量" : null };
}

/**
 * 多标的日线窗口 + 拆股事件，一次读取、只读库（不触发远端回补）。
 * 返回原始口径（close 已按拆股调整、adjClose 含分红），复权与因子计算交给
 * priceAdjustment / factorCompute。供「股票数据」页按截止日、区间批量取行情。
 */
export async function getRawDailyBarWindowsDbOnly(options: {
  symbols: readonly string[];
  from: Date;
  to: Date;
}, db: Prisma.TransactionClient = prisma): Promise<{ bars: Map<string, RawDailyBar[]>; splits: Map<string, SplitEvent[]> }> {
  const symbols = [...new Set(options.symbols.map(normalizeSymbol).filter(Boolean))];
  if (symbols.length === 0 || options.from > options.to) return { bars: new Map(), splits: new Map() };
  const [rows, splits] = await Promise.all([
    db.equityDailyBar.findMany({
      where: { symbol: { in: symbols }, date: { gte: options.from, lte: options.to } },
      orderBy: [{ symbol: "asc" }, { date: "asc" }],
      select: { symbol: true, ...BAR_SELECT },
    }),
    readSplits(symbols, db),
  ]);
  const bars = new Map<string, RawDailyBar[]>();
  for (const r of rows) {
    const list = bars.get(r.symbol) ?? [];
    list.push(rowToRaw(r));
    bars.set(r.symbol, list);
  }
  return { bars, splits };
}
