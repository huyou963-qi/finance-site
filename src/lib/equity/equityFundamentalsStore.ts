/**
 * 季度基本面持久层：SEC companyfacts → mds.equity_fundamental_snapshot(periodType=Q)。
 * 批量脚本（equity:sync-fundamentals --period-type=Q）为主路径；
 * 读取层提供单 symbol 懒回补兜底（DB 无 Q 数据时现场拉一次 SEC）。
 */

import { prisma } from "@/lib/prisma";
import {
  extractQuarterlyFundamentals,
  fetchSecCompanyFacts,
  fetchSecTickerCikMap,
  type SecQuarterlyFundamentals,
} from "@/lib/equity/secFundamentals";
import type { QuarterFundamentalRow } from "@/lib/equity/ttm";
import { Prisma } from "@prisma/client";
import { readStatementLines, type StatementLines } from "./statementTemplate";
import { planQuarterlyWrite, quarterlyWriteWindow } from "./quarterlyWritePlan";
import { readSharesAnomaly, type SharesAnomaly } from "./sharesValidation";

export async function upsertQuarterlyFundamentals(
  symbol: string,
  rows: SecQuarterlyFundamentals[],
  opts: { fillMissing?: boolean; preserveExisting?: boolean; refreshExisting?: boolean; onQuarantine?: (accession: string, reason: string) => void } = {},
): Promise<number> {
  if (!rows.length) return 0;
  const window = quarterlyWriteWindow(rows);
  const preserveExisting = Boolean(opts.preserveExisting) && !opts.refreshExisting;
  const attempt = () => prisma.$transaction(async tx => {
    const security = await tx.equitySecurity.findUnique({ where: { symbol }, select: { cik: true } });
    if (!security?.cik || rows.some(r => !r.quarterSource || r.quarterSource.issuer !== Number(security.cik))) {
      throw Error(`SEC季度来源缺失或证券主体不符 ${symbol}`);
    }
    const existing = await tx.equityFundamentalSnapshot.findMany({
      where: { symbol, periodType: "Q", period: preserveExisting ? undefined : window },
      orderBy: { period: "desc" }, take: 103,
    });
    if (!preserveExisting && existing.length >= 103) throw new Error("既有季度记录超出有界迁移范围");
    const plan = planQuarterlyWrite(rows, existing, {
      fillMissing: opts.fillMissing,
      preserveExisting,
      refreshExisting: opts.refreshExisting,
    });
    const n = await writeQuarterRows(tx, symbol, plan.rows, preserveExisting);
    for (const old of plan.obsolete) {
      const removed = await tx.equityFundamentalSnapshot.deleteMany({ where: {
        symbol, periodType: "Q", period: old.period, fiscalDate: new Date(`${old.fiscalDate}T00:00:00Z`),
      } });
      if (removed.count !== 1) throw new Error("财季迁移遇到并发修改，事务已回滚");
    }
    return { n, quarantined: plan.quarantined };
  }, { timeout: 30000, maxWait: 5000, isolationLevel: "Serializable" });
  const { n, quarantined } = await retrySerializationFailure(attempt);
  if (quarantined.length) console.warn("sec-quarter-quarantine", symbol, JSON.stringify(quarantined));
  for (const entry of quarantined) if (entry.accession) opts.onQuarantine?.(entry.accession, entry.reason);
  return n;
}

/**
 * Serializable 事务在并发写入（日批与回填、或多进程回填）时会被数据库拒绝并要求重试（Prisma P2034）。
 * 整个事务重新执行：重新读取库内现值、重新规划，因此合并语义不变。其他错误立即抛出。
 */
export async function retrySerializationFailure<T>(run: () => Promise<T>, attempts = 5, pause = (ms: number) => new Promise(r => setTimeout(r, ms))): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await run();
    } catch (error) {
      if ((error as { code?: string })?.code !== "P2034" || i >= attempts) throw error;
      await pause(100 * 2 ** i + Math.floor(Math.random() * 200));
    }
  }
}

async function writeQuarterRows(
  client: Pick<Prisma.TransactionClient, "equityFundamentalSnapshot">,
  symbol: string, rows: SecQuarterlyFundamentals[],
  insertOnly = false,
): Promise<number> {
  let n = 0;
  for (const r of rows) {
    const fiscalDate = new Date(`${r.fiscalDate}T00:00:00.000Z`);
    const data = {
      periodType: "Q",
      fiscalQuarter: r.fiscalQuarter,
      revenue: r.revenue,
      revenueYoY: r.revenueYoY,
      eps: r.eps,
      epsYoY: r.epsYoY,
      grossMargin: r.grossMargin,
      opMargin: r.opMargin,
      netIncome: r.netIncome,
      ocf: r.ocf,
      capex: r.capex,
      totalAssets: r.totalAssets,
      totalLiabilities: r.totalLiabilities,
      equity: r.equity,
      longTermDebt: r.longTermDebt,
      cash: r.cash,
      sharesOutstanding: r.sharesOutstanding,
      dividendsPaid: r.dividendsPaid,
      buybackPaid: r.buybackPaid,
      fiscalDate,
      // PIT：该季数据首次披露日（详见 SecQuarterlyFundamentals.firstReportedAt）
      firstReportedAt: r.firstReportedAt
        ? new Date(`${r.firstReportedAt}T00:00:00.000Z`)
        : null,
      asOf: fiscalDate,
      // undefined = 调用方没有科目明细，不动库内 lines；空对象写 NULL。
      ...(r.lines === undefined ? {} : { lines: Object.keys(r.lines).length ? r.lines : Prisma.DbNull }),
      ...(r.sharesAnomaly === undefined ? {} : { sharesAnomaly: r.sharesAnomaly ? r.sharesAnomaly : Prisma.DbNull }),
    };
    if (insertOnly) {
      n += (await client.equityFundamentalSnapshot.createMany({
        data: [{ symbol, period: r.period, ...data }], skipDuplicates: true,
      })).count;
      continue;
    }
    await client.equityFundamentalSnapshot.upsert({
      where: { symbol_period: { symbol, period: r.period } },
      create: { symbol, period: r.period, ...data },
      update: data,
    });
    n += 1;
  }
  return n;
}

/** 拉 companyfacts 并落库；返回写入的季度数（0 = 无可用季度事实） */
export async function ingestQuarterlyFundamentalsForSymbol(
  symbol: string,
  cik: string,
  opts: { maxQuarters?: number } = {},
): Promise<number> {
  const [facts, splitRows, priceCov] = await Promise.all([
    fetchSecCompanyFacts(cik),
    prisma.equitySplit.findMany({
      where: { symbol },
      orderBy: { exDate: "asc" },
      select: { exDate: true, ratio: true },
    }),
    prisma.equityPriceCoverage.findUnique({
      where: { symbol },
      select: { lastDate: true },
    }),
  ]);
  const splits =
    splitRows.length > 0 || priceCov?.lastDate != null
      ? splitRows.map((s) => ({ exDate: s.exDate.toISOString().slice(0, 10), ratio: s.ratio }))
      : undefined;
  const rows = extractQuarterlyFundamentals(facts, { maxQuarters: opts.maxQuarters ?? 24, splits });
  if (!rows.length) return 0;
  return upsertQuarterlyFundamentals(symbol, rows, { preserveExisting: true });
}

export type QuarterSnapshotRow = QuarterFundamentalRow & {
  fiscalQuarter: number | null;
  revenueYoY: number | null;
  epsYoY: number | null;
  grossMargin: number | null;
  opMargin: number | null;
  /** PIT：该季事实首次披露日 YYYY-MM-DD（无则 null） */
  firstReportedAt: string | null;
  /** 三张报表其余标准化科目（同业等手工构造的行可省略） */
  lines?: StatementLines;
  /** 入库股本校验异常标记 */
  sharesAnomaly?: SharesAnomaly | null;
};

function toRow(r: {
  period: string;
  fiscalDate: Date | null;
  fiscalQuarter: number | null;
  asOf: Date;
  firstReportedAt?: Date | null;
  revenue: number | null;
  revenueYoY: number | null;
  eps: number | null;
  epsYoY: number | null;
  grossMargin: number | null;
  opMargin: number | null;
  netIncome: number | null;
  ocf: number | null;
  capex: number | null;
  totalAssets: number | null;
  totalLiabilities: number | null;
  equity: number | null;
  longTermDebt: number | null;
  cash: number | null;
  sharesOutstanding: number | null;
  dividendsPaid: number | null;
  buybackPaid: number | null;
  lines?: unknown;
  sharesAnomaly?: unknown;
}): QuarterSnapshotRow {
  return {
    period: r.period,
    fiscalDate: (r.fiscalDate ?? r.asOf).toISOString().slice(0, 10),
    fiscalQuarter: r.fiscalQuarter,
    firstReportedAt: r.firstReportedAt
      ? r.firstReportedAt.toISOString().slice(0, 10)
      : null,
    revenue: r.revenue,
    revenueYoY: r.revenueYoY,
    eps: r.eps,
    epsYoY: r.epsYoY,
    grossMargin: r.grossMargin,
    opMargin: r.opMargin,
    netIncome: r.netIncome,
    ocf: r.ocf,
    capex: r.capex,
    dividendsPaid: r.dividendsPaid,
    buybackPaid: r.buybackPaid,
    totalAssets: r.totalAssets,
    totalLiabilities: r.totalLiabilities,
    equity: r.equity,
    longTermDebt: r.longTermDebt,
    cash: r.cash,
    sharesOutstanding: r.sharesOutstanding,
    lines: readStatementLines(r.lines),
    sharesAnomaly: readSharesAnomaly(r.sharesAnomaly),
  };
}

/**
 * db-first 读取季度序列（升序）。lazy=true 且库内为空时，现场从 SEC 回补一次
 * （单 symbol 一次请求，失败静默返回空，不阻塞页面）。
 */
export async function getQuarterlyFundamentalsDbFirst(
  symbol: string,
  opts: { quarters?: number; lazy?: boolean; cik?: string | null } = {},
): Promise<QuarterSnapshotRow[]> {
  const quarters = opts.quarters ?? 20;
  const read = () =>
    prisma.equityFundamentalSnapshot.findMany({
      where: { symbol, periodType: "Q" },
      orderBy: { asOf: "desc" },
      take: quarters,
    });

  let rows = await read();
  if (!rows.length && opts.lazy) {
    try {
      let cik = opts.cik ?? null;
      if (!cik) {
        const map = await fetchSecTickerCikMap();
        cik = map.get(symbol) ?? null;
      }
      if (cik) {
        await ingestQuarterlyFundamentalsForSymbol(symbol, cik);
        rows = await read();
      }
    } catch {
      // SEC 不可达时保持空结果，由 UI 呈现「暂无数据」
    }
  }
  return rows.map(toRow).sort((a, b) => a.fiscalDate.localeCompare(b.fiscalDate));
}

/**
 * 多只股票一次读取季度序列（只读库，不现场回补）。返回 symbol → 升序季度；库内无数据的
 * symbol 不出现在结果里。periodEndRange 优先按实际财季末筛选，兼容只有 asOf 的旧记录。
 */
export async function getQuarterlyFundamentalsBatch(
  symbols: readonly string[],
  opts: { since?: string; periodEndRange?: { startDate: string; endDate: string } } = {},
  db: Prisma.TransactionClient = prisma,
): Promise<Map<string, QuarterSnapshotRow[]>> {
  const out = new Map<string, QuarterSnapshotRow[]>();
  if (!symbols.length) return out;
  const range = opts.periodEndRange && {
    gte: new Date(`${opts.periodEndRange.startDate}T00:00:00.000Z`),
    lte: new Date(`${opts.periodEndRange.endDate}T00:00:00.000Z`),
  };
  const rows = await db.equityFundamentalSnapshot.findMany({
    where: {
      symbol: { in: [...symbols] },
      periodType: "Q",
      ...(range ? { OR: [{ fiscalDate: range }, { fiscalDate: null, asOf: range }] }
        : opts.since ? { asOf: { gte: new Date(`${opts.since}T00:00:00.000Z`) } } : {}),
    },
  });
  for (const r of rows) {
    const list = out.get(r.symbol) ?? [];
    list.push(toRow(r));
    out.set(r.symbol, list);
  }
  for (const list of out.values()) list.sort((a, b) => a.fiscalDate.localeCompare(b.fiscalDate));
  return out;
}
