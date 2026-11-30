import { NextRequest, NextResponse } from "next/server";
import { apiErrorResponse } from "@/lib/api/eventAuth";
import { readIssuerReports } from "@/lib/equity/issuerFinancialReportStore";
import { getQuarterlyFundamentalsDbFirst } from "@/lib/equity/equityFundamentalsStore";
import { getDailyClosesDbFirst } from "@/lib/equity/equityPriceStore";
import { aggregatePeerQuarterMedians } from "@/lib/equity/fundamentalsAgg";
import { aggregateFiscalYears, computeQuarterRatios, withStatementDerived } from "@/lib/equity/fundamentalRatios";
import { loadStockContext } from "@/lib/equity/stockDetail";
import { computeTtm, computeValuation } from "@/lib/equity/ttm";
import { computeValuationHistory } from "@/lib/equity/valuationHistory";
import { chooseOverviewProfile, computeFfoPerShareTtm } from "@/lib/equity/overviewDimensions";
import { readAuditedIssuerValuation } from "@/lib/equity/issuerValuationHistory";

type Ctx = { params: Promise<{ symbol: string }> };

/** 估值历史带覆盖 ~5.5 年交易日 */
const VALUATION_HISTORY_DAYS = 1400;

export async function GET(req: NextRequest, ctx: Ctx) {
  try {
    const { symbol: symbolRaw } = await ctx.params;
    const stock = await loadStockContext(symbolRaw);
    if (!stock) {
      return NextResponse.json({ error: "未知标的" }, { status: 404 });
    }

    const quartersParam = Number(req.nextUrl.searchParams.get("quarters") ?? 20);
    /** 与深历史回填（--quarters=70）对齐；默认仍 20 保首屏体积 */
    const quarters = Math.min(
      Math.max(Number.isFinite(quartersParam) ? quartersParam : 20, 4),
      70,
    );

    const issuerReports = await readIssuerReports(stock.cik);
    const rows = await getQuarterlyFundamentalsDbFirst(stock.symbol, {
      quarters,
      lazy: issuerReports.length === 0,
      cik: stock.cik,
    });

    const ratios = computeQuarterRatios(rows);
    const fiscalYears = aggregateFiscalYears(rows);
    const ttm = computeTtm(rows);

    const profile = chooseOverviewProfile(rows);
    /** REIT 折旧大、净利润失真，估值带用 P/FFO 代替 PE */
    const valuationMetric: "pe" | "pffo" = profile === "reit" ? "pffo" : "pe";

    let price: number | null = null;
    let valuationHistory = null;
    if (rows.length) {
      const { closes } = await getDailyClosesDbFirst([stock.symbol], VALUATION_HISTORY_DAYS);
      const pts = closes[stock.symbol] ?? [];
      price = pts.length ? pts[pts.length - 1]!.close : null;
      const ffoByDate =
        valuationMetric === "pffo"
          ? new Map(computeFfoPerShareTtm(rows).map((f) => [f.fiscalDate, f.ffoPerShareTtm]))
          : null;
      valuationHistory = computeValuationHistory(
        pts,
        ratios.map((r) => ({
          fiscalDate: r.fiscalDate,
          epsTtm: ffoByDate ? (ffoByDate.get(r.fiscalDate) ?? null) : r.epsTtm,
          bvps: r.bvps,
        })),
      );
    }

    const issuerValuation = !rows.length && issuerReports.length ? await readAuditedIssuerValuation(stock.symbol, stock.cik) : null;
    if (issuerValuation) {
      valuationHistory = issuerValuation.history;
      price = issuerValuation.price;
    }
    const latest = rows.length ? rows[rows.length - 1]! : null;
    const valuation = computeValuation(ttm, latest, price, stock.marketCap);
    if (issuerValuation) {
      valuation.peTtm = issuerValuation.history.peCurrent;
      valuation.pb = issuerValuation.history.pbCurrent;
    }

    const peerMedians = await aggregatePeerQuarterMedians(
      stock.peerSymbols.filter((s) => s !== stock.symbol),
    );

    return NextResponse.json({
      symbol: stock.symbol,
      issuerReports,
      quarters: rows.map(withStatementDerived),
      fiscalYears: fiscalYears.map(withStatementDerived),
      ratios,
      ttm,
      valuation,
      valuationHistory,
      valuationMetric,
      issuerValuationBasis: issuerValuation?.basis ?? null,
      profile,
      industry: stock.industry
        ? { nameEn: stock.industry.nameEn, medians: peerMedians }
        : null,
    });
  } catch (e) {
    const { msg, status } = apiErrorResponse(e);
    return NextResponse.json({ error: msg }, { status });
  }
}
