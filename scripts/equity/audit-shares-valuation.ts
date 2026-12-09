/**
 * 全库流通股本与估值异常巡检脚本（只读）。
 *
 * 检查项：
 * 1. 已落库的 shares_anomaly 拦截记录；
 * 2. 尚未重导的存量脏行（sharesOutstanding 与当季 sharesDiluted / sharesBasic / |NI/EPS| 偏离超出 [0.65, 1.35]）；
 * 3. 多类股天然缺失 sharesOutstanding、通过 diluted/basic 兜底的标的统计；
 * 4. 估值同业异常告警：
 *    - PE(TTM) 较同 GICS 行业中位数偏离 > 5 倍（或 < 0.2 倍）；
 *    - 传统/周期板块（非 IT / Health Care / Communication Services）出现 PS(TTM) > 15x。
 *
 * Usage:
 *   npm run equity:audit-shares
 *   npm run equity:audit-shares -- --json
 *   npm run equity:audit-shares -- --symbols=NVR,LEN,RKT,DHI,PHM,TOL
 */
import { prisma } from "../../src/lib/prisma";
import { getLatestClosesDbOnly } from "../../src/lib/equity/equityPriceStore";
import { readStatementLines } from "../../src/lib/equity/statementTemplate";
import { computeTtm, type QuarterFundamentalRow } from "../../src/lib/equity/ttm";
import {
  formatSharesAnomalySummary,
  readSharesAnomaly,
  resolveValuationSharesFromHistory,
  type SharesAnomaly,
  type ValuationSharesBasis,
} from "../../src/lib/equity/sharesValidation";

const GROWTH_SECTORS = new Set([
  "Information Technology",
  "Health Care",
  "Communication Services",
]);

function argValue(name: string): string | undefined {
  const eq = process.argv.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

type ValuationRow = {
  symbol: string;
  name: string;
  gicsSector: string | null;
  gicsIndustry: string | null;
  latestPeriod: string;
  sharesBasis: ValuationSharesBasis | null;
  marketCap: number | null;
  peTtm: number | null;
  psTtm: number | null;
  persistedAnomaly: SharesAnomaly | null;
  liveAnomaly: SharesAnomaly | null;
};

async function main() {
  const asJson = process.argv.includes("--json");
  const symbolsArg = argValue("--symbols");
  const filterSymbols = symbolsArg
    ? symbolsArg
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
    : null;

  const securities = await prisma.equitySecurity.findMany({
    where: filterSymbols ? { symbol: { in: filterSymbols } } : undefined,
    select: { symbol: true, name: true, gicsSector: true, gicsIndustry: true },
  });
  const symbols = securities.map((s) => s.symbol);
  if (!symbols.length) {
    console.log(JSON.stringify({ checked: 0, sharesAnomalies: [], valuationOutliers: [] }, null, 2));
    return;
  }

  const cutoff = new Date(Date.now() - 550 * 86_400_000);
  const [snaps, splits, closes] = await Promise.all([
    prisma.equityFundamentalSnapshot.findMany({
      where: { symbol: { in: symbols }, periodType: "Q", asOf: { gte: cutoff } },
      orderBy: [{ symbol: "asc" }, { asOf: "asc" }],
    }),
    prisma.equitySplit.findMany({
      where: { symbol: { in: symbols } },
      select: { symbol: true, exDate: true, ratio: true },
    }),
    getLatestClosesDbOnly(symbols),
  ]);

  const bySymbol = new Map<
    string,
    (QuarterFundamentalRow & {
      firstReportedAt: string | null;
      lines: ReturnType<typeof readStatementLines>;
      sharesAnomaly: SharesAnomaly | null;
    })[]
  >();
  for (const s of snaps) {
    const list = bySymbol.get(s.symbol) ?? [];
    list.push({
      period: s.period,
      fiscalDate: (s.fiscalDate ?? s.asOf).toISOString().slice(0, 10),
      firstReportedAt: s.firstReportedAt ? s.firstReportedAt.toISOString().slice(0, 10) : null,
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
      lines: readStatementLines(s.lines),
      sharesAnomaly: readSharesAnomaly(s.sharesAnomaly),
    });
    bySymbol.set(s.symbol, list);
  }

  const splitsBySymbol = new Map<string, { exDate: string; ratio: number }[]>();
  for (const s of splits) {
    if (!Number.isFinite(s.ratio) || s.ratio <= 0) continue;
    const list = splitsBySymbol.get(s.symbol) ?? [];
    list.push({ exDate: s.exDate.toISOString().slice(0, 10), ratio: s.ratio });
    splitsBySymbol.set(s.symbol, list);
  }

  const rows: ValuationRow[] = [];
  for (const sec of securities) {
    const qs = bySymbol.get(sec.symbol);
    if (!qs?.length) continue;
    const latest = qs[qs.length - 1]!;
    const anchorIso = latest.firstReportedAt ?? latest.fiscalDate;
    const lateSplitFactor = (splitsBySymbol.get(sec.symbol) ?? []).reduce(
      (acc, s) => (s.exDate > anchorIso ? acc * s.ratio : acc),
      1,
    );
    const resolved = resolveValuationSharesFromHistory(qs, lateSplitFactor);
    const close = closes.get(sec.symbol) ?? null;
    const mcap =
      !resolved.anomaly && close != null && resolved.shares != null && resolved.shares > 0
        ? close * resolved.shares
        : null;
    const ttm = computeTtm(qs);
    const peTtm = mcap != null && ttm?.netIncome != null && ttm.netIncome > 0 ? mcap / ttm.netIncome : null;
    const psTtm = mcap != null && ttm?.revenue != null && ttm.revenue > 0 ? mcap / ttm.revenue : null;
    rows.push({
      symbol: sec.symbol,
      name: sec.name,
      gicsSector: sec.gicsSector,
      gicsIndustry: sec.gicsIndustry,
      latestPeriod: latest.period,
      sharesBasis: resolved.basis,
      marketCap: mcap,
      peTtm,
      psTtm,
      persistedAnomaly: latest.sharesAnomaly,
      liveAnomaly: latest.sharesAnomaly ? null : resolved.anomaly,
    });
  }

  // 同业 PE 中位数
  const peByIndustry = new Map<string, number[]>();
  for (const r of rows) {
    if (!r.gicsIndustry || r.peTtm == null || r.peTtm <= 0) continue;
    const list = peByIndustry.get(r.gicsIndustry) ?? [];
    list.push(r.peTtm);
    peByIndustry.set(r.gicsIndustry, list);
  }
  const medianPeByIndustry = new Map<string, number>();
  for (const [ind, list] of peByIndustry) {
    if (list.length < 3) continue;
    const m = median(list);
    if (m != null && m > 0) medianPeByIndustry.set(ind, m);
  }

  const sharesAnomalies = rows
    .filter((r) => r.persistedAnomaly || r.liveAnomaly)
    .map((r) => {
      const a = r.persistedAnomaly ?? r.liveAnomaly!;
      return {
        symbol: r.symbol,
        name: r.name,
        period: r.latestPeriod,
        persisted: Boolean(r.persistedAnomaly),
        summary: formatSharesAnomalySummary(a),
        anomaly: a,
      };
    });

  const fallbackCounts = {
    outstanding: rows.filter((r) => r.sharesBasis === "outstanding").length,
    diluted: rows.filter((r) => r.sharesBasis === "diluted").length,
    basic: rows.filter((r) => r.sharesBasis === "basic").length,
    blocked: sharesAnomalies.length,
    missing: rows.filter((r) => !r.sharesBasis && !r.persistedAnomaly && !r.liveAnomaly).length,
  };

  const valuationOutliers: {
    symbol: string;
    name: string;
    gicsSector: string | null;
    gicsIndustry: string | null;
    reasons: string[];
    peTtm: number | null;
    industryMedianPe: number | null;
    psTtm: number | null;
    sharesBasis: ValuationSharesBasis | null;
  }[] = [];

  for (const r of rows) {
    if (r.persistedAnomaly || r.liveAnomaly) continue;
    const reasons: string[] = [];
    const medPe = r.gicsIndustry ? (medianPeByIndustry.get(r.gicsIndustry) ?? null) : null;
    if (r.peTtm != null && medPe != null && (r.peTtm > medPe * 5 || r.peTtm < medPe / 5)) {
      reasons.push(`PE=${r.peTtm.toFixed(1)}x vs industry median ${medPe.toFixed(1)}x`);
    }
    if (r.psTtm != null && r.psTtm > 15 && r.gicsSector && !GROWTH_SECTORS.has(r.gicsSector)) {
      reasons.push(`cyclical PS=${r.psTtm.toFixed(1)}x > 15x (${r.gicsSector})`);
    }
    if (reasons.length) {
      valuationOutliers.push({
        symbol: r.symbol,
        name: r.name,
        gicsSector: r.gicsSector,
        gicsIndustry: r.gicsIndustry,
        reasons,
        peTtm: r.peTtm,
        industryMedianPe: medPe,
        psTtm: r.psTtm,
        sharesBasis: r.sharesBasis,
      });
    }
  }

  const report = {
    checked: rows.length,
    fallbackCounts,
    sharesAnomalyCount: sharesAnomalies.length,
    sharesAnomalies,
    valuationOutlierCount: valuationOutliers.length,
    valuationOutliers,
    resyncHint: sharesAnomalies.length
      ? `npm run equity:sync-fundamentals -- --period-type=Q --quarters=24 --symbols=${sharesAnomalies.map((x) => x.symbol).join(",")}`
      : null,
  };

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`[audit-shares] checked=${rows.length}`, fallbackCounts);
  if (sharesAnomalies.length) {
    console.log(`\n[shares anomalies: ${sharesAnomalies.length}]`);
    for (const a of sharesAnomalies) {
      console.log(`  - ${a.symbol} (${a.period}) [${a.persisted ? "persisted" : "live"}]: ${a.summary}`);
    }
    console.log(`\n建议重导清洗命令：\n  ${report.resyncHint}`);
  } else {
    console.log("\n[shares anomalies: 0]");
  }
  if (valuationOutliers.length) {
    console.log(`\n[valuation outliers: ${valuationOutliers.length}]`);
    for (const o of valuationOutliers) {
      console.log(`  - ${o.symbol} (${o.gicsIndustry ?? "n/a"}, basis=${o.sharesBasis ?? "n/a"}): ${o.reasons.join("; ")}`);
    }
  } else {
    console.log("\n[valuation outliers: 0]");
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
