import type { Prisma, EquityFundamentalVintage } from "@prisma/client";
import { equitySession } from "../equity/disclosureTiming";

type Row = Pick<EquityFundamentalVintage,
  "symbol" | "period" | "fiscalDate" | "firstReportedAt" | "revenue" | "netIncome" | "eps" |
  "ocf" | "capex" | "dividendsPaid" | "buybackPaid" | "totalAssets" | "totalLiabilities" |
  "equity" | "longTermDebt" | "cash" | "sharesOutstanding" | "grossMargin" | "opMargin" |
  "revenueYoY" | "epsYoY"
> & { versionDate: Date; lines: null; sharesAnomaly: null };

export function scaleAfterVersion(version: Date, splits: { exDate: Date; ratio: number }[]) {
  return splits.reduce((m, s) => s.exDate > version && Number.isFinite(s.ratio) && s.ratio > 0 ? m * s.ratio : m, 1);
}

/** A date-only filing is safe on the following day. Same-day inclusion requires a verified
 * EDGAR time and a known market close. Do not forward-fill missing fields from current reports.
 */
export async function historicalQuarterRows(db: Prisma.TransactionClient, symbols: string[], day: string) {
  if (!symbols.length) return [];
  const session = equitySession(day);
  const minute = session?.open ? session.closeMinute : 0;
  const date = new Date(day + "T00:00:00Z");
  return db.$queryRaw<Row[]>`
    WITH same_day AS MATERIALIZED (
      SELECT accession, max(accepted_at) accepted
      FROM mds.sec_filing WHERE filed_at=${date}::date AND accepted_at IS NOT NULL GROUP BY accession
    ), chosen AS (
      SELECT DISTINCT ON (v.symbol,v.fiscal_date) v.*
      FROM mds.equity_fundamental_vintage v
      LEFT JOIN same_day d ON d.accession=v.accession AND v.filed_at=${date}::date
      WHERE v.symbol=ANY(${symbols}) AND v.period_type='Q'
        AND v.fiscal_date<=v.filed_at AND v.filed_at<=${date}::date
        AND (v.first_reported_at IS NULL OR v.first_reported_at<=v.filed_at)
        AND (v.filed_at<${date}::date OR (${minute}::int>0 AND d.accepted >= ((${date}::date::timestamp AT TIME ZONE 'America/New_York') AT TIME ZONE 'UTC') AND d.accepted <
             (((${date}::date + make_interval(mins => ${minute}::int)) AT TIME ZONE 'America/New_York') AT TIME ZONE 'UTC')))
      ORDER BY v.symbol,v.fiscal_date,v.filed_at DESC,d.accepted DESC NULLS LAST,
               v.is_amendment DESC,v.accession DESC
    )
    SELECT symbol,period,fiscal_date AS "fiscalDate",filed_at AS "versionDate",
      coalesce(first_reported_at,filed_at) AS "firstReportedAt",
      revenue,net_income AS "netIncome",eps,ocf,capex,dividends_paid AS "dividendsPaid",
      buyback_paid AS "buybackPaid",total_assets AS "totalAssets",total_liabilities AS "totalLiabilities",
      equity,long_term_debt AS "longTermDebt",cash,
      CASE WHEN shares_outstanding>0 THEN shares_outstanding END AS "sharesOutstanding",
      gross_margin AS "grossMargin",op_margin AS "opMargin",revenue_yoy AS "revenueYoY",
      eps_yoy AS "epsYoY",null::jsonb AS lines,null::jsonb AS "sharesAnomaly"
    FROM chosen ORDER BY symbol,fiscal_date
  `;
}

export const REPORTED_YIELDS = ["earningsYield", "salesYield", "bookYield"] as const;

/** Keep the snapshot share basis until vintage share coverage is reconciled.
 * On rebuild, protect stored yields independently reproduced from filings. A disagreement
 * between two historical calculations needs review before changing the stored numerator.
 */
export function reconcileReportedYields(
  snapshot: Record<string, number>, reported: Record<string, number>,
  existing: ReadonlyMap<string, number>,
): Record<string, number> {
  const result = { ...snapshot };
  const logCap = snapshot.logMarketCap;
  if (logCap == null || !Number.isFinite(logCap)) return result;
  for (const key of REPORTED_YIELDS) {
    const value = reported[key], prior = existing.get(key);
    if (prior == null) {
      // A new observation needs actual reported data. No backfill from a later restatement.
      if (value == null || !Number.isFinite(value)) delete result[key];
      else result[key] = value;
    } else if (value != null && Math.abs(value - prior) <= 1e-8 * Math.max(1e-7, Math.abs(prior))) {
      result[key] = prior;
    } else if (existing.has("logMarketCap") && Math.abs(existing.get("logMarketCap")! - logCap) <= 1e-8) {
      // Keep disagreements isolated from unattended rebuilds on the same denominator.
      result[key] = prior;
    } else if (value != null && Number.isFinite(value)) {
      result[key] = value;
    } else {
      delete result[key];
    }
  }
  return result;
}
