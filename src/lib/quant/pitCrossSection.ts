/**
 * PIT 截面装配层（Phase 1 WS2，核心）。
 *
 * 给定月末 T（IndexConstituent 快照日），返回该时点「市场实际可见」的横截面：
 * - 宇宙：asOfDate ≤ T 的最近一期 SP500 历史成分（月末粒度，天然对齐）
 * - 每股可见季度序列：periodType=Q 且 firstReportedAt ≤ T（升序，供 computeTtm / computeQuarterRatios）
 * - close(T)：T 日或之前最近收盘（现拆股刻度；超过 staleDays 视为无价，如已退市）
 * - reportedVintages selects filings visible at the close. Never fill missing lines with later data.
 * - Default retains snapshot compatibility until historical share references are reconciled.
 */

import { historicalQuarterRows, scaleAfterVersion } from "./historicalQuarterRows";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { SP500_INDEX_CODE } from "@/lib/equity/equitySecurities";
import type { QuarterFundamentalRow } from "@/lib/equity/ttm";
import { readStatementLines, type StatementLines } from "@/lib/equity/statementTemplate";
import {
  readSharesAnomaly,
  resolveValuationShares,
  type SharesAnomaly,
  type ValuationSharesBasis,
} from "@/lib/equity/sharesValidation";

/** 季度行：computeTtm 兼容字段 + 因子计算所需扩展列 */
export type PitQuarterRow = QuarterFundamentalRow & {
  grossMargin: number | null;
  opMargin: number | null;
  revenueYoY: number | null;
  epsYoY: number | null;
  firstReportedAt: string;
  lines?: StatementLines;
  sharesAnomaly?: SharesAnomaly | null;
};

export type PitEquityRow = {
  symbol: string;
  /** firstReportedAt ≤ T 的可见季度，按 fiscalDate 升序 */
  quarters: PitQuarterRow[];
  /** 最新可见季（quarters 末位） */
  latestQuarter: PitQuarterRow | null;
  /** T 日或之前最近收盘（现拆股刻度）；超过 staleDays 无成交则 null */
  close: number | null;
  /** close 实际所在日（YYYY-MM-DD） */
  closeDate: string | null;
  /** 现刻度股本（最新可见季通过校验的股本；库内已归一到最新拆股刻度） */
  sharesCurrent: number | null;
  /** 估值所用股本口径：outstanding（期末流通股）/ diluted（多类股回退稀释股本）/ basic */
  sharesBasis?: ValuationSharesBasis | null;
  /** 若最新可见季股本被入库或实时校验拦截，则显式透出异常、禁止回退 */
  sharesAnomaly?: SharesAnomaly | null;
  /** PIT 市值 = close × sharesCurrent */
  marketCap: number | null;
};

export type PitCrossSection = {
  /** 请求的时点 T（YYYY-MM-DD） */
  t: string;
  /** 实际使用的宇宙快照日（≤ T 的最近月末） */
  universeAsOf: string;
  rows: PitEquityRow[];
};

const DAY_MS = 86_400_000;
/** 股本回溯：最多往回 4 个可见季，且该季期末距 T 不超过 SHARES_MAX_AGE_DAYS */
const SHARES_LOOKBACK_QUARTERS = 4;
const SHARES_MAX_AGE_DAYS = 500;
/** PIT 市值下限（美元）：指数成分股低于此必是股本口径错，按缺失处理 */
const MIN_PLAUSIBLE_MARKET_CAP = 1e8;

function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** T 之前最近有成分快照的月末日期；无则 null */
export async function resolveUniverseAsOf(t: string): Promise<string | null> {
  const row = await prisma.indexConstituent.findFirst({
    where: { indexCode: SP500_INDEX_CODE, asOfDate: { lte: new Date(`${t}T00:00:00.000Z`) } },
    orderBy: { asOfDate: "desc" },
    select: { asOfDate: true },
  });
  return row ? iso(row.asOfDate) : null;
}

/** 库内全部月末宇宙快照日（升序），供全量构建枚举月份 */
export async function listUniverseDates(): Promise<string[]> {
  const rows = await prisma.indexConstituent.findMany({
    where: { indexCode: SP500_INDEX_CODE },
    distinct: ["asOfDate"],
    orderBy: { asOfDate: "asc" },
    select: { asOfDate: true },
  });
  return rows.map((r) => iso(r.asOfDate));
}

/** 单查询批量取每 symbol 在 T 日或之前的最近收盘（只读库，不触发远端回补） */
export async function loadClosesAsOf(
  symbols: string[],
  t: string,
  db: Prisma.TransactionClient = prisma,
): Promise<Map<string, { close: number; date: string }>> {
  if (!symbols.length) return new Map();
  const rows = await db.$queryRaw<{ symbol: string; close: number; date: Date }[]>`
    SELECT DISTINCT ON (symbol) symbol, close, date
    FROM mds.equity_daily_bar
    WHERE symbol = ANY(${symbols}) AND date <= ${new Date(`${t}T00:00:00.000Z`)}::date AND close > 0
    ORDER BY symbol, date DESC
  `;
  return new Map(rows.map((r) => [r.symbol, { close: Number(r.close), date: iso(r.date) }]));
}

/**
 * 单查询批量取每 (symbol, t) 在 t 日或之前的最近收盘（只读库，不触发远端回补）。
 * 利用 (symbol, date DESC) 索引做 LATERAL 探测，将多日期 N 次查询合并为 1 次往返。
 * 返回 Map<tIso, Map<symbol, { close, date }>>。
 */
export async function loadClosesAsOfBatch(
  symbols: readonly string[],
  dates: readonly string[],
  db: Prisma.TransactionClient = prisma,
): Promise<Map<string, Map<string, { close: number; date: string }>>> {
  const uniqueSymbols = [...new Set(symbols)];
  const uniqueDates = [...new Set(dates)].sort();
  if (!uniqueSymbols.length || !uniqueDates.length) return new Map();
  if (uniqueDates.length === 1) {
    const t = uniqueDates[0]!;
    return new Map([[t, await loadClosesAsOf(uniqueSymbols, t, db)]]);
  }
  const rows = await db.$queryRaw<{ symbol: string; t_iso: string; close: number; date: Date }[]>`
    SELECT s.symbol, d.t::text AS t_iso, b.close, b.date
    FROM unnest(${uniqueSymbols}::text[]) AS s(symbol)
    CROSS JOIN unnest(${uniqueDates}::date[]) AS d(t)
    LEFT JOIN LATERAL (
      SELECT close, date
      FROM mds.equity_daily_bar
      WHERE symbol = s.symbol AND date <= d.t AND close > 0
      ORDER BY date DESC
      LIMIT 1
    ) b ON true
    WHERE b.close IS NOT NULL
  `;
  const byDate = new Map<string, Map<string, { close: number; date: string }>>();
  for (const r of rows) {
    let inner = byDate.get(r.t_iso);
    if (!inner) {
      inner = new Map();
      byDate.set(r.t_iso, inner);
    }
    inner.set(r.symbol, { close: Number(r.close), date: iso(r.date) });
  }
  return byDate;
}

export type PitSymbolBase = {
  /** 全部 firstReportedAt 非空的季度快照（按 fiscalDate 升序） */
  quarters: PitQuarterRow[];
  /** 最新财报之后发生的拆股累乘因子（拆股滞后修正，与查询日期无关） */
  lateSplitFactor: number;
};

export type PitDateRequest = {
  /** 输出 Map 的键（显式日期或 LATEST_PIT_KEY） */
  key: string;
  /** 截止日 YYYY-MM-DD */
  date: string;
  /** 该时点收盘价允许的最大陈旧天数；省略则默认 7 */
  staleDays?: number;
};

const SNAPSHOT_PIT_SELECT = {
  symbol: true,
  period: true,
  fiscalDate: true,
  firstReportedAt: true,
  revenue: true,
  netIncome: true,
  eps: true,
  ocf: true,
  capex: true,
  dividendsPaid: true,
  buybackPaid: true,
  totalAssets: true,
  totalLiabilities: true,
  equity: true,
  longTermDebt: true,
  cash: true,
  sharesOutstanding: true,
  grossMargin: true,
  opMargin: true,
  revenueYoY: true,
  epsYoY: true,
  lines: true,
  sharesAnomaly: true,
} as const;

function computeLateSplitFactors(
  anchors: readonly { symbol: string; fiscalDate: Date | null; firstReportedAt: Date | null }[],
  splits: readonly { symbol: string; exDate: Date; ratio: number }[],
): Map<string, number> {
  const anchorIsoBySymbol = new Map<string, string>();
  for (const a of anchors) {
    const iso0 = a.firstReportedAt ?? a.fiscalDate;
    if (iso0) anchorIsoBySymbol.set(a.symbol, iso(iso0));
  }
  const lateSplitFactor = new Map<string, number>();
  for (const s of splits) {
    const anchorIso = anchorIsoBySymbol.get(s.symbol);
    if (!anchorIso || !Number.isFinite(s.ratio) || s.ratio <= 0) continue;
    if (iso(s.exDate) <= anchorIso) continue; // 已被最新财报的刻度反映
    lateSplitFactor.set(s.symbol, (lateSplitFactor.get(s.symbol) ?? 1) * s.ratio);
  }
  return lateSplitFactor;
}

/** 单个 (symbol, date) 的 PIT 行装配（纯函数，buildPitRows 与 buildPitRowsBatch 共用唯一口径） */
export function assemblePitEquityRow(params: {
  symbol: string;
  quarters: PitQuarterRow[];
  closeEntry: { close: number; date: string } | null;
  tMs: number;
  splitFactor: number;
  staleDays: number;
  minMarketCap: number;
}): PitEquityRow {
  const { symbol, quarters, closeEntry, tMs, splitFactor, staleDays, minMarketCap } = params;
  const latestQuarter = quarters.length ? quarters[quarters.length - 1]! : null;

  const fresh =
    closeEntry != null && (tMs - Date.parse(`${closeEntry.date}T00:00:00Z`)) / DAY_MS <= staleDays;
  const close = fresh ? closeEntry!.close : null;

  // 股本：从最新可见季往回找有效股本（最多回溯 4 季 / 500 天）。
  // 严格规则：
  // - 若某季命中 sharesAnomaly（入库拦截或存量脏行实时拦截），立刻中止并透出异常，
  //   严禁回退到稀释股本或更早季度掩盖脏数据；
  // - 若无异常且 sharesOutstanding 天然为空（多类股/Up-C），回退到同季合并 sharesDiluted → sharesBasic。
  let sharesCurrent: number | null = null;
  let sharesBasis: ValuationSharesBasis | null = null;
  let sharesAnomaly: SharesAnomaly | null = null;
  for (let i = quarters.length - 1; i >= 0 && quarters.length - i <= SHARES_LOOKBACK_QUARTERS; i--) {
    const q = quarters[i]!;
    const ageDays = (tMs - Date.parse(`${q.fiscalDate}T00:00:00Z`)) / DAY_MS;
    if (ageDays > SHARES_MAX_AGE_DAYS) break;
    const resolved = resolveValuationShares(q, splitFactor);
    if (resolved.anomaly) {
      sharesAnomaly = resolved.anomaly;
      sharesCurrent = null;
      sharesBasis = null;
      break;
    }
    if (resolved.shares != null && resolved.shares > 0) {
      sharesCurrent = resolved.shares;
      sharesBasis = resolved.basis;
      break;
    }
  }

  const rawMarketCap =
    !sharesAnomaly && close != null && sharesCurrent != null && sharesCurrent > 0
      ? close * sharesCurrent
      : null;
  // 绝对下限兜底：指数成分股市值不可能低于 1 亿美元，低于此必是股本口径错（如 SPG 的 8000 股）
  const marketCap = rawMarketCap != null && rawMarketCap >= minMarketCap ? rawMarketCap : null;

  return {
    symbol,
    quarters,
    latestQuarter,
    close,
    closeDate: fresh ? closeEntry!.date : null,
    sharesCurrent,
    sharesBasis,
    sharesAnomaly,
    marketCap,
  };
}

/**
 * 批量读取每标的与日期无关的 PIT 底座（全部已披露季度快照 + 最新季拆股滞后修正因子）。
 * 3 次 SQL 即可覆盖任意数量日期，供多日期估值图/表批量装配及短时内存缓存复用。
 */
export async function loadPitSymbolBases(
  symbols: readonly string[],
  db: Prisma.TransactionClient = prisma,
): Promise<Map<string, PitSymbolBase>> {
  const unique = [...new Set(symbols)];
  if (!unique.length) return new Map();
  const [snaps, anchors, splits] = await Promise.all([
    db.equityFundamentalSnapshot.findMany({
      where: {
        symbol: { in: unique },
        periodType: "Q",
        firstReportedAt: { not: null },
      },
      orderBy: [{ symbol: "asc" }, { fiscalDate: "asc" }],
      select: SNAPSHOT_PIT_SELECT,
    }),
    db.equityFundamentalSnapshot.findMany({
      where: { symbol: { in: unique }, periodType: "Q" },
      orderBy: [{ symbol: "asc" }, { fiscalDate: "desc" }],
      distinct: ["symbol"],
      select: { symbol: true, fiscalDate: true, firstReportedAt: true },
    }),
    db.equitySplit.findMany({
      where: { symbol: { in: unique } },
      select: { symbol: true, exDate: true, ratio: true },
    }),
  ]);
  const lateSplitFactor = computeLateSplitFactors(anchors, splits);
  const quartersBySymbol = new Map<string, PitQuarterRow[]>();
  for (const s of snaps) {
    if (!s.fiscalDate || !s.firstReportedAt) continue;
    const row: PitQuarterRow = {
      period: s.period,
      fiscalDate: iso(s.fiscalDate),
      revenue: s.revenue,
      netIncome: s.netIncome,
      eps: s.eps,
      ocf: s.ocf,
      capex: s.capex,
      dividendsPaid: s.dividendsPaid,
      buybackPaid: s.buybackPaid,
      totalAssets: s.totalAssets,
      totalLiabilities: s.totalLiabilities,
      equity: s.equity,
      longTermDebt: s.longTermDebt,
      cash: s.cash,
      sharesOutstanding: s.sharesOutstanding,
      grossMargin: s.grossMargin,
      opMargin: s.opMargin,
      revenueYoY: s.revenueYoY,
      epsYoY: s.epsYoY,
      firstReportedAt: iso(s.firstReportedAt),
      lines: readStatementLines(s.lines),
      sharesAnomaly: readSharesAnomaly(s.sharesAnomaly),
    };
    const list = quartersBySymbol.get(s.symbol) ?? [];
    list.push(row);
    quartersBySymbol.set(s.symbol, list);
  }
  const out = new Map<string, PitSymbolBase>();
  for (const symbol of unique) {
    out.set(symbol, {
      quarters: quartersBySymbol.get(symbol) ?? [],
      lateSplitFactor: lateSplitFactor.get(symbol) ?? 1,
    });
  }
  return out;
}

/**
 * 纯函数：由已加载的每标的 PIT 底座与按日收盘价，装配多日期 PIT 结果。
 * 返回 Map<symbol, Map<request.key, PitEquityRow>>，与逐日调用 buildPitRows 口径完全一致。
 */
export function buildPitRowsFromBases(
  symbols: readonly string[],
  requests: readonly PitDateRequest[],
  bases: ReadonlyMap<string, PitSymbolBase>,
  closesByDate: ReadonlyMap<string, ReadonlyMap<string, { close: number; date: string }>>,
  opts: { minPlausibleMarketCap?: number; defaultStaleDays?: number } = {},
): Map<string, Map<string, PitEquityRow>> {
  const minMarketCap = opts.minPlausibleMarketCap ?? MIN_PLAUSIBLE_MARKET_CAP;
  const defaultStaleDays = opts.defaultStaleDays ?? 7;
  const result = new Map<string, Map<string, PitEquityRow>>();
  for (const symbol of symbols) {
    const base = bases.get(symbol);
    const allQuarters = base?.quarters ?? [];
    const splitFactor = base?.lateSplitFactor ?? 1;
    const byKey = new Map<string, PitEquityRow>();
    for (const req of requests) {
      const visibleQuarters = allQuarters.filter((q) => q.firstReportedAt <= req.date);
      const closeEntry = closesByDate.get(req.date)?.get(symbol) ?? null;
      const tMs = Date.parse(`${req.date}T00:00:00.000Z`);
      byKey.set(
        req.key,
        assemblePitEquityRow({
          symbol,
          quarters: visibleQuarters,
          closeEntry,
          tMs,
          splitFactor,
          staleDays: req.staleDays ?? defaultStaleDays,
          minMarketCap,
        }),
      );
    }
    result.set(symbol, byKey);
  }
  return result;
}

/**
 * 多日期批量装配 PIT 行（股票数据页月频估值图等场景）：
 * 将原本「日期数 × 4 次」SQL 合并为 3 次底座查询（可外部缓存）+ 1 次收盘价批量查询。
 */
export async function buildPitRowsBatch(
  symbols: readonly string[],
  requests: readonly PitDateRequest[],
  opts: {
    minPlausibleMarketCap?: number;
    defaultStaleDays?: number;
    preloadedBases?: ReadonlyMap<string, PitSymbolBase>;
  } = {},
  db: Prisma.TransactionClient = prisma,
): Promise<{
  pit: Map<string, Map<string, PitEquityRow>>;
  loadedBases: Map<string, PitSymbolBase>;
}> {
  if (!symbols.length || !requests.length) {
    return { pit: new Map(), loadedBases: new Map() };
  }
  const uniqueSymbols = [...new Set(symbols)];
  const missingBaseSymbols = opts.preloadedBases
    ? uniqueSymbols.filter((s) => !opts.preloadedBases!.has(s))
    : uniqueSymbols;
  const uniqueDates = [...new Set(requests.map((r) => r.date))];
  const [loadedBases, closesByDate] = await Promise.all([
    missingBaseSymbols.length ? loadPitSymbolBases(missingBaseSymbols, db) : Promise.resolve(new Map<string, PitSymbolBase>()),
    loadClosesAsOfBatch(uniqueSymbols, uniqueDates, db),
  ]);
  const allBases = new Map<string, PitSymbolBase>(opts.preloadedBases);
  for (const [sym, base] of loadedBases) allBases.set(sym, base);
  const pit = buildPitRowsFromBases(uniqueSymbols, requests, allBases, closesByDate, opts);
  return { pit, loadedBases };
}

export type BuildPitCrossSectionOptions = {
  /** Strict filing replay leaves missing fields empty, including share references. */
  reportedVintages?: boolean;
  /** close 允许的最大陈旧天数（T − closeDate），默认 7；超过按无价处理（退市股月中停牌等） */
  staleDays?: number;
  /** 预载的 close(T) 表（build 脚本批量场景注入，省去逐月查询）；缺省自查库 */
  closes?: Map<string, { close: number; date: string }>;
  /** 市值下限（低于此视为股本口径错、按缺失处理），默认 1 亿美元（指数成分股口径） */
  minPlausibleMarketCap?: number;
};

/**
 * 装配 T 时点 PIT 横截面。T 任意日期均可（宇宙取 ≤T 最近月末快照）；
 * 因子管线按月末调用，此时宇宙快照日 == T。
 */
export async function buildPitCrossSection(
  t: string,
  opts: BuildPitCrossSectionOptions = {},
): Promise<PitCrossSection> {
  const universeAsOf = await resolveUniverseAsOf(t);
  if (!universeAsOf) throw new Error(`T=${t} 之前无 ${SP500_INDEX_CODE} 成分快照`);

  const members = await prisma.indexConstituent.findMany({
    where: { indexCode: SP500_INDEX_CODE, asOfDate: new Date(`${universeAsOf}T00:00:00.000Z`) },
    select: { symbol: true },
  });
  const symbols = members.map((m) => m.symbol).sort();
  return { t, universeAsOf, rows: await buildPitRows(symbols, t, opts) };
}

/**
 * 任意一组 symbol 在 T 时点的 PIT 行（截面与「股票数据」页共用的唯一装配逻辑）。
 * 只读库；不在库里的 symbol 也返回一行（quarters 为空、close 为 null）。
 */
export async function buildPitRows(
  symbols: string[],
  t: string,
  opts: BuildPitCrossSectionOptions = {},
  db: Prisma.TransactionClient = prisma,
): Promise<PitEquityRow[]> {
  const staleDays = opts.staleDays ?? 7;
  const minMarketCap = opts.minPlausibleMarketCap ?? MIN_PLAUSIBLE_MARKET_CAP;
  const tDate = new Date(`${t}T00:00:00.000Z`);
  const [snaps, closes] = await Promise.all([
    !opts.reportedVintages ? db.equityFundamentalSnapshot.findMany({
      where: {
        symbol: { in: symbols },
        periodType: "Q",
        firstReportedAt: { not: null, lte: tDate },
      },
      orderBy: [{ symbol: "asc" }, { fiscalDate: "asc" }],
      select: SNAPSHOT_PIT_SELECT,
    }) : historicalQuarterRows(db, symbols, t),
    opts.closes ?? loadClosesAsOf(symbols, t, db),
  ]);

  // 股本刻度的「拆股滞后」修正（KLA 2026-06 的 10:1 实证）：
  // 库内 sharesOutstanding 由 scaleFactorsBackward 归一到**该股最新一份财报**的刻度；
  // 若拆股发生在那份财报披露之后，SEC 侧还没有任何按新刻度重述的季度，任凭 sync-fundamentals
  // 重跑也补不上 —— 而 close 已是拆后刻度，市值就会差整整一个拆股倍数（KLAC 实测差 10 倍，
  // 全历史都受影响，不只深历史）。修正 = ×∏ratio(exDate > 锚点季的首披露日)，
  // 与 Phase 5 的 13F 归一同法（fundingData.splitFactorForPeriod）。
  // 注：锚点季取该股**全部**季度里的最新一条（含 T 之后），这只是单位换算不是信息——
  // 价格与股本同乘一个常数，市值不变，故不构成前视。
  const [anchors, splits] = await Promise.all([
    !opts.reportedVintages ? db.equityFundamentalSnapshot.findMany({
      where: { symbol: { in: symbols }, periodType: "Q" },
      orderBy: [{ symbol: "asc" }, { fiscalDate: "desc" }],
      distinct: ["symbol"],
      select: { symbol: true, fiscalDate: true, firstReportedAt: true },
    }) : [],
    db.equitySplit.findMany({
      where: { symbol: { in: symbols } },
      select: { symbol: true, exDate: true, ratio: true },
    }),
  ]);
  const lateSplitFactor = computeLateSplitFactors(anchors, splits);

  const splitsBySymbol = new Map<string, typeof splits>();
  for (const split of splits) {
    const list = splitsBySymbol.get(split.symbol) ?? [];
    list.push(split);
    splitsBySymbol.set(split.symbol, list);
  }

  const quartersBySymbol = new Map<string, PitQuarterRow[]>();
  for (const s of snaps) {
    if (!s.fiscalDate) continue; // 无财季末日期的行无法参与 TTM 连续性判断，弃用
    const units = "versionDate" in s
      ? scaleAfterVersion(s.versionDate, splitsBySymbol.get(s.symbol) ?? [])
      : 1;
    const row: PitQuarterRow = {
      period: s.period,
      fiscalDate: iso(s.fiscalDate),
      revenue: s.revenue,
      netIncome: s.netIncome,
      eps: s.eps == null ? null : s.eps / units,
      ocf: s.ocf,
      capex: s.capex,
      dividendsPaid: s.dividendsPaid,
      buybackPaid: s.buybackPaid,
      totalAssets: s.totalAssets,
      totalLiabilities: s.totalLiabilities,
      equity: s.equity,
      longTermDebt: s.longTermDebt,
      cash: s.cash,
      sharesOutstanding: s.sharesOutstanding == null ? null : s.sharesOutstanding * units,
      grossMargin: s.grossMargin,
      opMargin: s.opMargin,
      revenueYoY: s.revenueYoY,
      epsYoY: s.epsYoY,
      firstReportedAt: iso(s.firstReportedAt!),
      lines: readStatementLines(s.lines),
      sharesAnomaly: readSharesAnomaly(s.sharesAnomaly),
    };
    const list = quartersBySymbol.get(s.symbol) ?? [];
    list.push(row);
    quartersBySymbol.set(s.symbol, list);
  }

  const tMs = tDate.getTime();
  return symbols.map((symbol): PitEquityRow =>
    assemblePitEquityRow({
      symbol,
      quarters: quartersBySymbol.get(symbol) ?? [],
      closeEntry: closes.get(symbol) ?? null,
      tMs,
      splitFactor: lateSplitFactor.get(symbol) ?? 1,
      staleDays,
      minMarketCap,
    }),
  );
}
