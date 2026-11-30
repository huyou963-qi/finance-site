import { prisma } from "@/lib/prisma";
import { getRawDailyBarWindowsDbOnly } from "./equityPriceStore";
import { computeValuationHistory } from "./valuationHistory";

const DAY_MS = 86_400_000;
const dateAfter = (value: string, days: number) => new Date(Date.parse(value) + days * DAY_MS).toISOString().slice(0, 10);

// The contemporaneous 20-F EPS and shareholders' equity per ordinary share, JPY.
// The US ADS represents 10 Toyota ordinary shares throughout this window.
const toyotaAnnual = [
  { fiscalDate: "2022-03-31", filed: "2022-06-23", eps: 205.23, book: 1904.88 }, // 0001193125-22-179197
  { fiscalDate: "2023-03-31", filed: "2023-06-30", eps: 179.47, book: 2089.08 }, // 0001193125-23-179181
  { fiscalDate: "2024-03-31", filed: "2024-06-25", eps: 365.94, book: 2539.75 }, // 0001193125-24-167462
  { fiscalDate: "2025-03-31", filed: "2025-06-18", eps: 359.56, book: 2753.09 }, // 0001193125-25-142326
  { fiscalDate: "2026-03-31", filed: "2026-06-10", eps: 295.25, book: 3062.82 }, // 0001193125-26-264811
];

export type IssuerValuationBasis = { currency: string; sharesPerAds: number };

export function valueAuditedAnnualAds(
  bars: readonly { date: string; close: number }[],
  fx: readonly { date: string; localPerUsd: number }[],
  filings: readonly { fiscalDate: string; filed: string; eps: number; book: number }[],
  sharesPerAds: number,
) {
  let j = -1;
  const converted = bars.map(bar => {
    while (j + 1 < fx.length && fx[j + 1]!.date <= bar.date) j++;
    const rate = fx[j];
    const fresh = rate && Date.parse(bar.date) - Date.parse(rate.date) <= 7 * DAY_MS;
    return { time: Date.parse(bar.date) / 1000, close: fresh ? bar.close * rate.localPerUsd : NaN };
  });
  return computeValuationHistory(converted, filings.map(report => ({
    fiscalDate: report.fiscalDate,
    // Use the next calendar day to avoid assuming the SEC filing predated the same day's close.
    availableDate: dateAfter(report.filed, 1),
    expiresAfter: dateAfter(report.fiscalDate, 465),
    epsTtm: report.eps * sharesPerAds,
    bvps: report.book * sharesPerAds,
  })));
}

export async function readAuditedIssuerValuation(symbol: string, rawCik: string | null) {
  if (symbol !== "TM" || !rawCik || Number(rawCik) !== 1094517) return null;
  const basis: IssuerValuationBasis = { currency: "JPY", sharesPerAds: 10 };
  const from = new Date(toyotaAnnual[0]!.filed);
  const to = new Date();
  const [prices, rates] = await Promise.all([
    getRawDailyBarWindowsDbOnly({ symbols: [symbol], from, to }),
    prisma.macroObservation.findMany({
      where: { instrument: { fredSeriesId: "DEXJPUS" }, obsDate: { gte: new Date(from.getTime() - 7 * DAY_MS), lte: to }, value: { gt: 0 } },
      orderBy: { obsDate: "asc" },
      select: { obsDate: true, value: true },
    }),
  ]);
  // A split after the verified basis began requires reviewing both the ADS units and the historical close basis.
  if (prices.splits.get(symbol)?.some(event => event.exDate >= toyotaAnnual[0]!.fiscalDate)) return null;
  const bars = prices.bars.get(symbol) ?? [];
  const history = valueAuditedAnnualAds(bars.map(bar => ({
    date: new Date(bar.time * 1000).toISOString().slice(0, 10), close: bar.close,
  })), rates.map(rate => ({
    date: rate.obsDate.toISOString().slice(0, 10), localPerUsd: rate.value,
  })), toyotaAnnual, basis.sharesPerAds);
  return history.points.some(p => p.pe != null || p.pb != null) ? { history, basis, price: bars.at(-1)?.close ?? null } : null;
}
