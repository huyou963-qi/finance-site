import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assemblePitEquityRow,
  buildPitRowsFromBases,
  type PitQuarterRow,
  type PitSymbolBase,
} from "./pitCrossSection";

function makeQuarter(overrides: Partial<PitQuarterRow> & { period: string; fiscalDate: string; firstReportedAt: string }): PitQuarterRow {
  return {
    revenue: 1_000_000_000,
    netIncome: 200_000_000,
    eps: 2,
    ocf: 250_000_000,
    capex: 50_000_000,
    dividendsPaid: 40_000_000,
    buybackPaid: 20_000_000,
    totalAssets: 10_000_000_000,
    totalLiabilities: 6_000_000_000,
    equity: 4_000_000_000,
    longTermDebt: 1_500_000_000,
    cash: 800_000_000,
    sharesOutstanding: 100_000_000,
    grossMargin: 0.4,
    opMargin: 0.25,
    revenueYoY: 0.1,
    epsYoY: 0.12,
    lines: { sharesDiluted: 100_000_000 },
    sharesAnomaly: null,
    ...overrides,
  };
}

test("buildPitRowsFromBases filters quarters by firstReportedAt and matches assemblePitEquityRow", () => {
  const q1 = makeQuarter({ period: "2024Q1", fiscalDate: "2024-03-31", firstReportedAt: "2024-04-20", equity: 3_000_000_000 });
  const q2 = makeQuarter({ period: "2024Q2", fiscalDate: "2024-06-30", firstReportedAt: "2024-07-25", equity: 3_500_000_000 });
  const bases = new Map<string, PitSymbolBase>([
    ["JPM", { quarters: [q1, q2], lateSplitFactor: 2 }],
    ["EMPTY", { quarters: [], lateSplitFactor: 1 }],
  ]);
  const closesByDate = new Map<string, Map<string, { close: number; date: string }>>([
    ["2024-06-30", new Map([["JPM", { close: 200, date: "2024-06-28" }]])],
    ["2024-07-31", new Map([["JPM", { close: 210, date: "2024-07-31" }]])],
    ["2024-09-30", new Map([["JPM", { close: 215, date: "2024-09-10" }]])],
  ]);

  const result = buildPitRowsFromBases(
    ["JPM", "EMPTY"],
    [
      { key: "2024-06-30", date: "2024-06-30" },
      { key: "2024-07-31", date: "2024-07-31" },
      { key: "2024-09-30", date: "2024-09-30" },
      { key: "__latest__", date: "2024-09-30", staleDays: Number.POSITIVE_INFINITY },
    ],
    bases,
    closesByDate,
    { minPlausibleMarketCap: 1e6 },
  );

  // 2024-06-30: only q1 is reported (firstReportedAt 2024-04-20 <= 2024-06-30; q2 reported 2024-07-25)
  const jun = result.get("JPM")!.get("2024-06-30")!;
  assert.deepEqual(jun.quarters.map((q) => q.period), ["2024Q1"]);
  assert.equal(jun.close, 200);
  assert.equal(jun.sharesCurrent, 200_000_000); // 100M * lateSplitFactor 2
  assert.equal(jun.marketCap, 200 * 200_000_000);

  // Exact match with assemblePitEquityRow
  const directJun = assemblePitEquityRow({
    symbol: "JPM",
    quarters: [q1],
    closeEntry: { close: 200, date: "2024-06-28" },
    tMs: Date.parse("2024-06-30T00:00:00.000Z"),
    splitFactor: 2,
    staleDays: 7,
    minMarketCap: 1e6,
  });
  assert.deepEqual(jun, directJun);

  // 2024-07-31: both q1 and q2 are visible
  const jul = result.get("JPM")!.get("2024-07-31")!;
  assert.deepEqual(jul.quarters.map((q) => q.period), ["2024Q1", "2024Q2"]);
  assert.equal(jul.latestQuarter?.equity, 3_500_000_000);

  // 2024-09-30 with default staleDays=7 rejects close from 2024-09-10 (20 days old)
  const sepStale = result.get("JPM")!.get("2024-09-30")!;
  assert.equal(sepStale.close, null);
  assert.equal(sepStale.marketCap, null);

  // __latest__ with staleDays=Infinity accepts the same close
  const sepLatest = result.get("JPM")!.get("__latest__")!;
  assert.equal(sepLatest.close, 215);
  assert.equal(sepLatest.closeDate, "2024-09-10");
  assert.equal(sepLatest.marketCap, 215 * 200_000_000);

  // Uncovered symbol returns empty quarters and null marketCap
  const empty = result.get("EMPTY")!.get("2024-07-31")!;
  assert.equal(empty.quarters.length, 0);
  assert.equal(empty.marketCap, null);
});

test("buildPitRowsFromBases preserves sharesAnomaly blocking without falling back to prior quarters", () => {
  const q1 = makeQuarter({ period: "2024Q1", fiscalDate: "2024-03-31", firstReportedAt: "2024-04-20" });
  const q2 = makeQuarter({
    period: "2024Q2",
    fiscalDate: "2024-06-30",
    firstReportedAt: "2024-07-25",
    sharesOutstanding: null,
    sharesAnomaly: {
      code: "shares_reference_mismatch",
      candidate: 500_000_000,
      source: "stored",
      reference: 100_000_000,
      referenceSource: "sharesDiluted",
      ratio: 5,
    },
  });
  const bases = new Map<string, PitSymbolBase>([["BAD", { quarters: [q1, q2], lateSplitFactor: 1 }]]);
  const closesByDate = new Map([["2024-07-31", new Map([["BAD", { close: 50, date: "2024-07-31" }]])]]);

  const row = buildPitRowsFromBases(
    ["BAD"],
    [{ key: "2024-07-31", date: "2024-07-31" }],
    bases,
    closesByDate,
  ).get("BAD")!.get("2024-07-31")!;

  assert.equal(row.sharesAnomaly?.code, "shares_reference_mismatch");
  assert.equal(row.sharesCurrent, null);
  assert.equal(row.marketCap, null);
});
