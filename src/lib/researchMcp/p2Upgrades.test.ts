import assert from "node:assert/strict";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";

const prisma = {
  equitySecurity: { findFirst() {}, findMany() {} },
  equityFundamentalSnapshot: { findMany() {} },
  equitySplit: { findMany() {} },
  equityDailyBar: { findMany() {} },
  instrument: { findFirst() {}, findMany() {} },
  macroObservation: { findMany() {} },
  macroObservationVintage: { findMany() {} },
  $transaction() {},
  async $executeRaw() {},
};
(globalThis as unknown as { prisma: PrismaClient }).prisma = prisma as unknown as PrismaClient;

const modules = Promise.all([
  import("./quarterAlignment"),
  import("./researchChartPng"),
  import("./equity"),
]);

test("P2-1: twoTailedPearsonPValue matches Student-t reference quantiles", async () => {
  const [{ twoTailedPearsonPValue }] = await modules;
  assert.equal(twoTailedPearsonPValue(null, 10), null);
  assert.equal(twoTailedPearsonPValue(0.8, 2), null);
  assert.equal(twoTailedPearsonPValue(0, 15), 1);
  assert.equal(twoTailedPearsonPValue(1, 10), 0);
  // df=10, t=2.2281 -> r=0.57598 => two-tailed p ≈ 0.05
  const p10 = twoTailedPearsonPValue(0.57598, 12)!;
  assert.ok(Math.abs(p10 - 0.05) < 0.001, `expected ~0.05, got ${p10}`);
  // df=20, t=2.0860 -> r=0.42271 => two-tailed p ≈ 0.05
  const p20 = twoTailedPearsonPValue(0.42271, 22)!;
  assert.ok(Math.abs(p20 - 0.05) < 0.001, `expected ~0.05, got ${p20}`);
  // df=28, r=0.4629 => two-tailed p ≈ 0.01
  const p28 = twoTailedPearsonPValue(0.4629, 30)!;
  assert.ok(Math.abs(p28 - 0.01) < 0.001, `expected ~0.01, got ${p28}`);
});

test("P2-1 & P2-3a: compare_stock_macro_quarters summary mode, includeSeries, splitDate regime shift, and mkt.quarterReturn", async t => {
  const { fiscalAlignmentInput, prepareFiscalAlignment } = await import("./quarterAlignment");

  // Generate 12 consecutive quarters (2020Q1 .. 2022Q4) + 2019Q4 baseline
  const quarterEnds = [
    "2019-12-31",
    "2020-03-31", "2020-06-30", "2020-09-30", "2020-12-31",
    "2021-03-31", "2021-06-30", "2021-09-30", "2021-12-31",
    "2022-03-31", "2022-06-30", "2022-09-30", "2022-12-31",
    "2023-03-31", "2023-06-30",
  ];
  const macroByQuarter = [3.5, 3.2, 3.0, 2.8, 2.9, 3.1, 3.3, 3.4, 3.6, 4.5, 5.2, 6.1, 6.8, 6.5, 6.7];
  // Before 2022-03-31: gross margin rises with macro; after 2022-03-31: gross margin falls sharply as rates surge
  const gmByQuarter = [0.22, 0.21, 0.20, 0.19, 0.20, 0.21, 0.22, 0.23, 0.24, 0.27, 0.24, 0.20, 0.17, 0.19, 0.18];

  t.mock.method(prisma.equitySecurity, "findFirst", async () => ({ symbol: "DHI", cik: "0000882184" }));
  t.mock.method(prisma.equityFundamentalSnapshot, "findMany", async () =>
    quarterEnds.map((d, i) => ({
      symbol: "DHI",
      period: `${d.slice(0, 4)}Q${Math.ceil(Number(d.slice(5, 7)) / 3)}`,
      periodType: "Q",
      asOf: new Date(`${d}T00:00:00Z`),
      fiscalDate: new Date(`${d}T00:00:00Z`),
      fiscalQuarter: Math.ceil(Number(d.slice(5, 7)) / 3),
      firstReportedAt: new Date(`${d}T00:00:00Z`),
      revenue: 5e9 + i * 1e8,
      revenueYoY: 0.1,
      eps: 2.5,
      epsYoY: 0.1,
      grossMargin: gmByQuarter[i]!,
      opMargin: 0.15,
      netIncome: 5e8,
      ocf: 4e8,
      capex: 5e7,
      dividendsPaid: null,
      buybackPaid: null,
      totalAssets: 2e10,
      totalLiabilities: 8e9,
      equity: 1.2e10,
      longTermDebt: 3e9,
      cash: 2e9,
      sharesOutstanding: 3e8,
      sharesAnomaly: null,
      lines: null,
      source: "sec",
    })),
  );

  // Build monthly macro observations (3 months per quarter)
  const monthlyObs: { obsDate: Date; value: number }[] = [];
  for (let i = 1; i < quarterEnds.length; i++) {
    const end = new Date(`${quarterEnds[i]!}T00:00:00Z`);
    const y = end.getUTCFullYear();
    const m = end.getUTCMonth(); // 0-based end month (2, 5, 8, 11)
    for (const offset of [-2, -1, 0]) {
      monthlyObs.push({ obsDate: new Date(Date.UTC(y, m + offset, 15)), value: macroByQuarter[i]! });
    }
  }
  t.mock.method(prisma.instrument, "findFirst", async () => ({
    id: "33333333-3333-4333-8333-333333333333",
    code: "sched_fred_MORTGAGE30US",
    fredSeriesId: "MORTGAGE30US",
    kind: "MACRO_SERIES",
    name: "30Y 抵押利率",
    nameEn: "30-Year Mortgage Rate",
    shortName: "M30Y",
    description: null,
    freqLabel: "月",
    unit: "%",
    tickerSymbol: null,
    metadata: { countryCode: "US" },
    updatedAt: new Date("2026-12-01"),
  }));
  t.mock.method(prisma.macroObservation, "findMany", async ({ where }: { where: { obsDate: { gte?: Date; lte?: Date } } }) =>
    monthlyObs.filter(o => (!where.obsDate.gte || o.obsDate >= where.obsDate.gte) && (!where.obsDate.lte || o.obsDate <= where.obsDate.lte)));
  t.mock.method(prisma.macroObservationVintage, "findMany", async () => []);
  t.mock.method(prisma, "$transaction", async (work: (tx: typeof prisma) => unknown) => work(prisma));

  // 1. Default summary mode omits giant aligned array, returns pValue + recent 4 quarters + splitDate regime shift
  const summaryInput = fiscalAlignmentInput.parse({
    symbol: "DHI",
    startDate: "2020-03-31",
    endDate: "2023-06-30",
    financialIndicatorId: "fs.grossMargin",
    macroIndicators: [{ indicatorId: "fred:MORTGAGE30US" }],
    macroLeadQuarters: [0],
    splitDate: "2022-03-31",
  });
  const summary = await prepareFiscalAlignment(summaryInput).run({ adminExempt: false });
  assert.equal(summary.detailLevel, "summary");
  assert.equal(summary.financial.totalQuarters, 14);
  assert.equal("quarters" in summary.financial, false);
  assert.equal((summary.financial as { recentQuarters: unknown[] }).recentQuarters.length, 4);
  const comp0 = summary.macro[0]!.comparisons[0]!;
  assert.equal(comp0.pairCount, 14);
  assert.equal(typeof comp0.pValue, "number");
  assert.equal("aligned" in comp0, false);
  assert.equal((comp0 as { recentAligned: unknown[] }).recentAligned.length, 4);
  assert.ok(comp0.regimeComparison);
  assert.ok(comp0.regimeComparison.before.pearson! > 0.9, `expected positive pre-2022 correlation, got ${comp0.regimeComparison.before.pearson}`);
  assert.ok(comp0.regimeComparison.after.pearson! < -0.9, `expected negative post-2022 correlation, got ${comp0.regimeComparison.after.pearson}`);
  assert.ok(comp0.regimeComparison.correlationShift! < -1.5);

  // 2. includeSeries=true returns full aligned array
  const full = await prepareFiscalAlignment(fiscalAlignmentInput.parse({
    symbol: "DHI",
    startDate: "2020-03-31",
    endDate: "2023-06-30",
    financialIndicatorId: "fs.grossMargin",
    macroIndicators: [{ indicatorId: "fred:MORTGAGE30US" }],
    macroLeadQuarters: [0],
    includeSeries: true,
  })).run({ adminExempt: false });
  assert.equal(full.detailLevel, "full");
  assert.equal((full.financial as { quarters: unknown[] }).quarters.length, 14);
  assert.equal((full.macro[0]!.comparisons[0] as { aligned: unknown[] }).aligned.length, 14);

  // 3. Extended metric mkt.quarterReturn computes quarterly returns from daily bars
  t.mock.method(prisma.equitySplit, "findMany", async () => []);
  t.mock.method(prisma.equityDailyBar, "findMany", async () =>
    quarterEnds.map((d, i) => ({
      symbol: "DHI",
      date: new Date(`${d}T00:00:00Z`),
      open: 50 + i * 5,
      high: 52 + i * 5,
      low: 49 + i * 5,
      close: 50 + i * 5,
      adjClose: 50 + i * 5,
      volume: 1_000_000,
    })),
  );
  const retRes = await prepareFiscalAlignment(fiscalAlignmentInput.parse({
    symbol: "DHI",
    startDate: "2020-03-31",
    endDate: "2023-06-30",
    financialIndicatorId: "mkt.quarterReturn",
    macroIndicators: [{ indicatorId: "fred:MORTGAGE30US" }],
    macroLeadQuarters: [0],
  })).run({ adminExempt: false });
  assert.equal(retRes.financial.id, "mkt.quarterReturn");
  assert.equal(retRes.macro[0]!.comparisons[0]!.pairCount, 14);
});

test("P2-2: compare_industries custom basket aggregates revenueYoY, grossMarginMedian, OCF, and totalNetDebt", async t => {
  const { industryComparison, prepareCompareIndustries } = await import("./equity");
  const { latestCompletedQuarter } = await import("@/lib/equity/fundamentalsAgg");
  const { financialQuarterEnd, shiftFinancialQuarter } = await import("@/lib/equity/industryFinancials");

  const latestQ = latestCompletedQuarter(new Date());
  const allPeriods = Array.from({ length: 10 }, (_, idx) => shiftFinancialQuarter(latestQ, idx - 9));

  t.mock.method(prisma.equitySecurity, "findMany", async () => [
    { symbol: "DHI", cik: "0000882184", cusip: "23331A109", name: "D.R. Horton", marketCap: 50e9 },
    { symbol: "LEN", cik: "0000920760", cusip: "526057104", name: "Lennar", marketCap: 40e9 },
  ]);
  t.mock.method(prisma.equityFundamentalSnapshot, "findMany", async () =>
    allPeriods.flatMap((period, i) => {
      const fd = new Date(`${financialQuarterEnd(period)}T00:00:00Z`);
      return [
        {
          symbol: "DHI", period, periodType: "Q", fiscalDate: fd, asOf: fd,
          revenue: 9e9 + i * 1e8, grossMargin: 0.24, netIncome: 1.1e9, ocf: 9e8, capex: 1e8,
          cash: 3e9, longTermDebt: 5e9, lines: { currentDebt: 5e8 }, updatedAt: fd,
        },
        {
          symbol: "LEN", period, periodType: "Q", fiscalDate: fd, asOf: fd,
          revenue: 8e9 + i * 1e8, grossMargin: 0.20, netIncome: 9e8, ocf: 7e8, capex: 8e7,
          cash: 2e9, longTermDebt: 4e9, lines: { currentDebt: 0 }, updatedAt: fd,
        },
      ];
    }),
  );
  t.mock.method(prisma, "$transaction", async (work: (tx: typeof prisma) => unknown) => work(prisma));

  const res = await prepareCompareIndustries(industryComparison.parse({
    symbols: ["DHI", "LEN"],
    basketName: "US Homebuilders",
    basis: "Q",
    periods: 2,
  })).run({ adminExempt: false });

  assert.equal(res.customBaskets?.length, 1);
  const basket = res.customBaskets![0]!;
  assert.equal(basket.basketName, "US Homebuilders");
  assert.equal(basket.weighting, "marketCap");
  assert.equal(basket.history.length, 2);
  const latest = basket.history.at(-1)!;
  assert.ok(Math.abs(latest.grossMarginMedian.value! - 0.22) < 1e-9);
  // Net debt = (5B + 0.5B - 3B) + (4B + 0 - 2B) = 2.5B + 2.0B = 4.5B
  assert.equal(latest.totalNetDebt.value, 4.5e9);
  assert.equal(latest.ocf.value, 1.6e9);
  assert.ok(latest.revenueYoY.value != null && latest.revenueYoY.value > 0);
});

test("P2-3b: renderMultiStockComparePng and renderStockVsMacroDualAxisPng emit valid PNG buffers", async () => {
  const [, { renderMultiStockComparePng, renderStockVsMacroDualAxisPng }] = await modules;
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const comparePng = await renderMultiStockComparePng(
    [
      {
        symbol: "DHI",
        totalReturn: 0.25,
        points: [
          { date: "2026-01-02", value: 100 },
          { date: "2026-06-01", value: 112 },
          { date: "2026-12-01", value: 125 },
        ],
      },
      {
        symbol: "ITB",
        totalReturn: 0.18,
        points: [
          { date: "2026-01-02", value: 100 },
          { date: "2026-06-01", value: 109 },
          { date: "2026-12-01", value: 118 },
        ],
      },
    ],
    { title: "DHI vs ITB", subtitle: "2026-01-02 to 2026-12-01", normalize: "base100" },
  );
  assert.equal(comparePng.subarray(0, 8).equals(pngMagic), true);
  assert.ok(comparePng.byteLength > 5_000);

  const dualPng = await renderStockVsMacroDualAxisPng(
    {
      label: "DHI Gross Margin",
      unit: "%",
      points: [
        { date: "2025-03-31", value: 23.5 },
        { date: "2025-06-30", value: 22.8 },
        { date: "2025-09-30", value: 21.9 },
        { date: "2025-12-31", value: 22.4 },
      ],
    },
    {
      label: "30Y Mortgage Rate",
      unit: "%",
      inverted: true,
      points: [
        { date: "2025-03-01", value: 6.7 },
        { date: "2025-06-01", value: 6.9 },
        { date: "2025-09-01", value: 6.3 },
        { date: "2025-12-01", value: 6.5 },
      ],
    },
    { title: "DHI Gross Margin vs 30Y Mortgage Rate", subtitle: "2025 Dual-axis (macro inverted)" },
  );
  assert.equal(dualPng.subarray(0, 8).equals(pngMagic), true);
  assert.ok(dualPng.byteLength > 5_000);
});
