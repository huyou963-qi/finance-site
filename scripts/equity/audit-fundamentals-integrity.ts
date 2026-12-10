/**
 * 美股底层财报数据完整性与自洽性只读体检脚本（L1 + L2）。
 *
 * 严格只读数据库，不写库、不发起外部 HTTP 请求；分批查询（200 股/批），适合在香港生产库低峰期运行。
 *
 * Usage:
 *   npm run equity:audit-fundamentals-integrity                                # 默认扫描 loadFundamentalsCoverage 范围，近 20 季
 *   npm run equity:audit-fundamentals-integrity -- --scope=sp500               # 仅扫标普 500 成分
 *   npm run equity:audit-fundamentals-integrity -- --scope=all --recent=0      # 全库全部历史季度
 *   npm run equity:audit-fundamentals-integrity -- --symbols=AAPL,NVDA,JPM --detail
 *   npm run equity:audit-fundamentals-integrity -- --out=.data/audit/fundamentals-integrity.json --top=50
 *   npm run equity:audit-fundamentals-integrity -- --fail-on-error-pct=5       # 错误公司占比超阈值时非零退出（门禁用）
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { prisma } from "../../src/lib/prisma";
import { SP500_INDEX_CODE } from "../../src/lib/equity/equitySecurities";
import { loadFundamentalsCoverage } from "../../src/lib/equity/fundamentalsCoverage";
import { readStatementLines } from "../../src/lib/equity/statementTemplate";
import {
  FUNDAMENTAL_VALIDATION_RULES,
  summarizeValidation,
  validateCompanyFundamentals,
  validateIssuerReports,
  type AnnualSnapshotInput,
  type IssuerReportInput,
  type LatestPriceInput,
  type QuarterlySnapshotInput,
  type SplitInput,
  type SymbolValidationResult,
  type ValidationIssue,
} from "../../src/lib/equity/fundamentalValidation";

const BATCH_SIZE = 200;

function argValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function isoDate(d: Date | null | undefined): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

function normalizeCik(cik: string | null | undefined): string | null {
  if (!cik) return null;
  const trimmed = cik.replace(/^0+/, "").trim();
  return trimmed || null;
}

function toRecordNumbers(value: unknown): Record<string, number | undefined> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, number | undefined> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

async function loadSp500Symbols(): Promise<Set<string>> {
  const latest = await prisma.indexConstituent.aggregate({
    where: { indexCode: SP500_INDEX_CODE },
    _max: { asOfDate: true },
  });
  if (latest._max.asOfDate) {
    const rows = await prisma.indexConstituent.findMany({
      where: { indexCode: SP500_INDEX_CODE, asOfDate: latest._max.asOfDate },
      select: { symbol: true },
    });
    if (rows.length > 0) return new Set(rows.map((r) => r.symbol.toUpperCase()));
  }
  const fallback = await prisma.equitySecurity.findMany({
    where: { gicsSector: { not: null } },
    select: { symbol: true },
  });
  return new Set(fallback.map((r) => r.symbol.toUpperCase()));
}

async function resolveSymbols(scope: string, sp500: Set<string>): Promise<string[]> {
  const explicit = argValue("symbols");
  if (explicit) {
    return [...new Set(explicit.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean))].sort();
  }
  if (scope === "sp500") return [...sp500].sort();
  if (scope === "all") {
    const rows = await prisma.equityFundamentalSnapshot.groupBy({
      by: ["symbol"],
      where: { periodType: "Q" },
    });
    return rows.map((r) => r.symbol.toUpperCase()).sort();
  }
  const cov = await loadFundamentalsCoverage(prisma);
  return [...cov].sort();
}

type BarSanityReport = {
  invalidPriceRows: number;
  invertedHighLowRows: number;
  invalidSplitRows: number;
  sampleInvalidBarSymbols: string[];
};

async function runBarSplitSanity(): Promise<BarSanityReport> {
  const [barStats, splitStats, badSyms] = await Promise.all([
    prisma.$queryRaw<Array<{ bad_price: number; inverted_hl: number }>>`
      SELECT
        count(*) FILTER (WHERE close <= 0 OR adj_close <= 0)::int AS bad_price,
        count(*) FILTER (WHERE high IS NOT NULL AND low IS NOT NULL AND high < low)::int AS inverted_hl
      FROM mds.equity_daily_bar
    `,
    prisma.$queryRaw<Array<{ bad_split: number }>>`
      SELECT count(*) FILTER (WHERE ratio <= 0 OR numerator <= 0 OR denominator <= 0)::int AS bad_split
      FROM mds.equity_split
    `,
    prisma.$queryRaw<Array<{ symbol: string }>>`
      SELECT DISTINCT symbol
      FROM mds.equity_daily_bar
      WHERE close <= 0 OR adj_close <= 0 OR (high IS NOT NULL AND low IS NOT NULL AND high < low)
      ORDER BY symbol
      LIMIT 20
    `,
  ]);
  return {
    invalidPriceRows: barStats[0]?.bad_price ?? 0,
    invertedHighLowRows: barStats[0]?.inverted_hl ?? 0,
    invalidSplitRows: splitStats[0]?.bad_split ?? 0,
    sampleInvalidBarSymbols: badSyms.map((r) => r.symbol),
  };
}

async function auditIssuerReportsTable(
  cikToSymbol: Map<string, string>,
  filterSymbols?: Set<string>,
): Promise<{ checkedReports: number; issues: ValidationIssue[] }> {
  const rows = await prisma.issuerFinancialReport.findMany({
    select: {
      cik: true,
      frequency: true,
      periodStart: true,
      periodEnd: true,
      filedAt: true,
      accession: true,
      form: true,
      currency: true,
      taxonomy: true,
      fields: true,
    },
  });

  const mapped: IssuerReportInput[] = [];
  for (const r of rows) {
    const cikStr = r.cik.toString();
    const symbol = cikToSymbol.get(cikStr) ?? null;
    if (filterSymbols && (!symbol || !filterSymbols.has(symbol))) continue;
    mapped.push({
      cik: cikStr,
      symbol,
      frequency: r.frequency,
      periodStart: isoDate(r.periodStart)!,
      periodEnd: isoDate(r.periodEnd)!,
      filedAt: isoDate(r.filedAt)!,
      accession: r.accession,
      form: r.form,
      currency: r.currency.trim(),
      taxonomy: r.taxonomy,
      fields: toRecordNumbers(r.fields),
    });
  }
  return { checkedReports: mapped.length, issues: validateIssuerReports(mapped) };
}

async function main() {
  const startedAt = Date.now();
  const scope = (argValue("scope") ?? "coverage").toLowerCase();
  const recentQuarters = Number(argValue("recent") ?? 20);
  const topN = Number(argValue("top") ?? 30);
  const outPath = argValue("out");
  const detail = hasFlag("detail");
  const skipIssuer = hasFlag("no-issuer-reports");
  const skipBarSanity = hasFlag("no-bar-sanity");
  const failErrorPctRaw = argValue("fail-on-error-pct");
  const failErrorPct = failErrorPctRaw != null ? Number(failErrorPctRaw) : null;

  const sp500 = await loadSp500Symbols();
  const symbols = await resolveSymbols(scope, sp500);
  const explicitFilter = argValue("symbols") ? new Set(symbols) : undefined;

  // 预载全市场 CIK 计数（识别多股类公司，如 GOOG/GOOGL、BRK-A/BRK-B）与主档映射
  const allSecurities = await prisma.equitySecurity.findMany({
    select: {
      symbol: true,
      cik: true,
      gicsSector: true,
      marketCap: true,
      marketCapAsOf: true,
    },
  });
  const cikCounts = new Map<string, number>();
  const cikToSymbol = new Map<string, string>();
  const secBySymbol = new Map<
    string,
    { symbol: string; cik: string | null; gicsSector: string | null; marketCap: number | null; marketCapAsOf: string | null }
  >();

  for (const s of allSecurities) {
    const sym = s.symbol.toUpperCase();
    const normCik = normalizeCik(s.cik);
    if (normCik) {
      cikCounts.set(normCik, (cikCounts.get(normCik) ?? 0) + 1);
      if (!cikToSymbol.has(normCik) || sp500.has(sym)) cikToSymbol.set(normCik, sym);
    }
    secBySymbol.set(sym, {
      symbol: sym,
      cik: normCik,
      gicsSector: s.gicsSector,
      marketCap: s.marketCap,
      marketCapAsOf: isoDate(s.marketCapAsOf),
    });
  }

  const results: SymbolValidationResult[] = [];
  const todayIso = new Date().toISOString().slice(0, 10);

  for (let offset = 0; offset < symbols.length; offset += BATCH_SIZE) {
    const batch = symbols.slice(offset, offset + BATCH_SIZE);

    const [quarterRows, annualRows, splitRows, priceRows] = await Promise.all([
      prisma.equityFundamentalSnapshot.findMany({
        where: { symbol: { in: batch }, periodType: "Q" },
        select: {
          symbol: true,
          period: true,
          fiscalDate: true,
          fiscalQuarter: true,
          firstReportedAt: true,
          revenue: true,
          revenueYoY: true,
          grossMargin: true,
          opMargin: true,
          netIncome: true,
          eps: true,
          epsYoY: true,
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
          lines: true,
        },
        orderBy: [{ symbol: "asc" }, { fiscalDate: "asc" }],
      }),
      prisma.equityFundamentalSnapshot.findMany({
        where: { symbol: { in: batch }, periodType: "FY" },
        select: {
          symbol: true,
          period: true,
          fiscalDate: true,
          revenue: true,
          netIncome: true,
          ocf: true,
          capex: true,
        },
      }),
      prisma.equitySplit.findMany({
        where: { symbol: { in: batch } },
        select: { symbol: true, exDate: true, ratio: true },
        orderBy: [{ symbol: "asc" }, { exDate: "asc" }],
      }),
      prisma.$queryRaw<Array<{ symbol: string; date: Date; close: number }>>`
        SELECT u.symbol, b.date, b.close
        FROM unnest(${batch}::text[]) AS u(symbol)
        CROSS JOIN LATERAL (
          SELECT date, close
          FROM mds.equity_daily_bar
          WHERE symbol = u.symbol AND close > 0
          ORDER BY date DESC
          LIMIT 1
        ) b
      `,
    ]);

    const quartersBySym = new Map<string, QuarterlySnapshotInput[]>();
    for (const r of quarterRows) {
      const sym = r.symbol.toUpperCase();
      const list = quartersBySym.get(sym) ?? [];
      list.push({
        period: r.period,
        fiscalDate: isoDate(r.fiscalDate),
        fiscalQuarter: r.fiscalQuarter,
        firstReportedAt: isoDate(r.firstReportedAt),
        revenue: r.revenue,
        revenueYoY: r.revenueYoY,
        grossMargin: r.grossMargin,
        opMargin: r.opMargin,
        netIncome: r.netIncome,
        eps: r.eps,
        epsYoY: r.epsYoY,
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
      });
      quartersBySym.set(sym, list);
    }

    const annualsBySym = new Map<string, AnnualSnapshotInput[]>();
    for (const r of annualRows) {
      const sym = r.symbol.toUpperCase();
      const list = annualsBySym.get(sym) ?? [];
      list.push({
        period: r.period,
        fiscalDate: isoDate(r.fiscalDate),
        revenue: r.revenue,
        netIncome: r.netIncome,
        ocf: r.ocf,
        capex: r.capex,
      });
      annualsBySym.set(sym, list);
    }

    const splitsBySym = new Map<string, SplitInput[]>();
    for (const s of splitRows) {
      const sym = s.symbol.toUpperCase();
      const list = splitsBySym.get(sym) ?? [];
      list.push({ exDate: isoDate(s.exDate)!, ratio: s.ratio });
      splitsBySym.set(sym, list);
    }

    const priceBySym = new Map<string, LatestPriceInput>();
    for (const p of priceRows) {
      priceBySym.set(p.symbol.toUpperCase(), { date: isoDate(p.date)!, close: Number(p.close) });
    }

    for (const sym of batch) {
      const quarters = quartersBySym.get(sym) ?? [];
      if (!quarters.length) continue;
      const sec = secBySymbol.get(sym);
      const isMultiClass = Boolean(sec?.cik && (cikCounts.get(sec.cik) ?? 0) > 1);
      const res = validateCompanyFundamentals({
        security: {
          symbol: sym,
          cik: sec?.cik ?? null,
          gicsSector: sec?.gicsSector ?? null,
          marketCap: sec?.marketCap ?? null,
          marketCapAsOf: sec?.marketCapAsOf ?? null,
          isSp500: sp500.has(sym),
          isMultiClass,
        },
        quarters,
        annuals: annualsBySym.get(sym) ?? [],
        splits: splitsBySym.get(sym) ?? [],
        latestPrice: priceBySym.get(sym) ?? null,
        recentQuarters: recentQuarters > 0 ? recentQuarters : undefined,
        asOfDate: todayIso,
      });
      results.push(res);
    }
  }

  const issuerAudit = skipIssuer
    ? { checkedReports: 0, issues: [] as ValidationIssue[] }
    : await auditIssuerReportsTable(cikToSymbol, explicitFilter);
  const barSanity = skipBarSanity ? null : await runBarSplitSanity();

  const summary = summarizeValidation(results, issuerAudit.issues, topN);
  const elapsedSec = Number(((Date.now() - startedAt) / 1000).toFixed(1));

  const output = {
    generatedAt: new Date().toISOString(),
    elapsedSec,
    options: {
      scope: explicitFilter ? "explicit" : scope,
      targetSymbols: symbols.length,
      recentQuarters: recentQuarters > 0 ? recentQuarters : "all",
    },
    summary,
    issuerReportsChecked: issuerAudit.checkedReports,
    barSanity,
  };

  console.log(JSON.stringify(output, null, 2));

  if (detail) {
    console.log("\n== 逐条明细 ==");
    for (const r of results) {
      for (const i of r.issues) {
        console.log(
          `[${i.severity.toUpperCase()}][${i.ruleId}] ${i.symbol}${i.period ? ` ${i.period}` : ""}${i.fiscalDate ? `(${i.fiscalDate})` : ""} [${i.profile}] ${i.message}`,
        );
      }
    }
    for (const i of issuerAudit.issues) {
      console.log(
        `[${i.severity.toUpperCase()}][${i.ruleId}] ${i.symbol}${i.period ? ` ${i.period}` : ""} ${i.message}`,
      );
    }
  }

  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(
      outPath,
      JSON.stringify(
        {
          ...output,
          rules: FUNDAMENTAL_VALIDATION_RULES,
          companyIssues: results.filter((r) => r.issues.length > 0),
          issuerIssues: issuerAudit.issues,
        },
        null,
        2,
      ),
    );
    console.log(`\n完整报告已写入：${outPath}`);
  }

  if (failErrorPct != null && Number.isFinite(failErrorPct) && summary.companiesAudited > 0) {
    const errorPct = (summary.companiesWithErrors / summary.companiesAudited) * 100;
    if (errorPct > failErrorPct) {
      console.error(`\n[GATE FAILED] 存在硬错误的公司占比 ${errorPct.toFixed(2)}% > 阈值 ${failErrorPct}%`);
      process.exitCode = 1;
    }
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
