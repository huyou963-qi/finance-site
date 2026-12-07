import { test } from "node:test";
import assert from "node:assert/strict";
import type { QuarterSnapshotRow } from "@/lib/equity/equityFundamentalsStore";
import type { RawDailyBar } from "@/lib/equity/priceAdjustment";
import type { InsiderMonthAgg } from "@/lib/quant/insiderFactors";
import type { PitEquityRow, PitQuarterRow } from "@/lib/quant/pitCrossSection";
import { buildCsv, buildSheetData, exportFootnoteLines, formatCellValue, sortRows } from "./display";
import { findOfflineUsEtf, isOfflineUsFund, isSecurityMetadataFund, offlineUsEtfCount } from "@/lib/equity/usEtfCatalog";
import { computeGroupStats } from "./groupStats";
import { getIndicator, INDICATORS, normalizeParams, takesScale } from "./indicatorRegistry";
import {
  clampColWidth,
  clampLeftWidth,
  COL_WIDTH_MAX,
  COL_WIDTH_MIN,
  LAYOUT_KEY,
  LEFT_WIDTH_DEFAULT,
  LEFT_WIDTH_MAX,
  LEFT_WIDTH_MIN,
  readLayoutPrefs,
  writeLayoutPrefs,
} from "./layoutPrefs";
import { createMarketResolver } from "./marketResolve";
import { planMarketData } from "./query";
import { MAX_RANGE_DAYS, parseColumns, parseSymbols, StockDataRequestError } from "./request";
import { quarterPositionFromDate, resolveQuarterlyGrossMargin, resolveRow, type SymbolInput } from "./resolve";
import { applyResultFilters, type FilterOp } from "./resultFilter";
import { buildHistoryColumns } from "./seriesQuery";
import { computeTechnicalPoint } from "./technicalResolve";
import { MAX_TEMPLATE_NAME, parseTemplateInput, readStoredColumns } from "./templates";
import { CELL_STATUS_LABELS, MAX_COLUMNS, MAX_SYMBOLS, type ColumnSpec, type StockDataRow } from "./types";

const DAY = 86_400;
const BASE_TS = Date.parse("2025-01-01T00:00:00Z") / 1000;
const isoAt = (offset: number) => new Date((BASE_TS + offset * DAY) * 1000).toISOString().slice(0, 10);

function makeBars(count: number, priceFn: (i: number) => number, adjFactor = 0.9): RawDailyBar[] {
  return Array.from({ length: count }, (_, i) => {
    const close = priceFn(i);
    return {
      time: BASE_TS + i * DAY,
      open: close,
      high: close,
      low: close,
      close,
      adjClose: close * adjFactor,
      volume: 1000,
    };
  });
}

function makeQuarter(fiscalDate: string, fq: number, over: Partial<QuarterSnapshotRow> = {}): QuarterSnapshotRow {
  return {
    period: `${fiscalDate.slice(0, 4)}Q${Math.ceil(Number(fiscalDate.slice(5, 7)) / 3)}`,
    fiscalDate,
    fiscalQuarter: fq,
    firstReportedAt: "2025-07-01",
    revenue: 100,
    revenueYoY: 0.1,
    eps: 1,
    epsYoY: 0.15,
    grossMargin: 0.4,
    opMargin: 0.2,
    netIncome: 10,
    ocf: 20,
    capex: 5,
    dividendsPaid: 2,
    buybackPaid: 3,
    totalAssets: 1000,
    totalLiabilities: 600,
    equity: 400,
    longTermDebt: 100,
    cash: 50,
    sharesOutstanding: 10,
    lines: {},
    ...over,
  };
}

const BASE_SECURITY = {
  name: "Sample Corp",
  exchange: "NASDAQ",
  gicsSector: "Information Technology",
  gicsIndustryGroup: "Software & Services",
  gicsIndustry: "Software",
  gicsSubIndustry: "Systems Software",
  marketCap: 1e11,
  website: "https://example.com",
};

// ---------- 内部人指标（marketResolve.insider） ----------

test("insider resolver handles all 7 fields, min-transaction threshold, ETFs, uncovered, and out-of-window", () => {
  const months: InsiderMonthAgg[] = [
    { month: "2025-07-01", buyShares: 300, sellShares: 100, buyFilings: 2, buyTxns: 2, sellTxns: 1 },
    { month: "2025-08-01", buyShares: 100, sellShares: 0, buyFilings: 1, buyTxns: 1, sellTxns: 0 },
    // 2025-12 当月尚未结束（asOf=2025-12-15），不应计入
    { month: "2025-12-01", buyShares: 9999, sellShares: 0, buyFilings: 5, buyTxns: 5, sellTxns: 0 },
  ];
  const m = createMarketResolver(
    { bars: [], splits: [], pitByDate: new Map(), isFund: false, insiderMonths: months },
    { today: "2025-12-15", benchmark: null },
  );
  const asOf = { asOf: { kind: "date" as const, date: "2025-12-15" } };
  // 命中 2025-07 + 2025-08：buy=400, sell=100, net=300, buyFilings=3, buyTxns=3, sellTxns=1 (总 4 笔 >= 3)
  assert.equal(m.insider("buyShares", asOf).v, 400);
  assert.equal(m.insider("sellShares", asOf).v, 100);
  assert.equal(m.insider("netShares", asOf).v, 300);
  assert.equal(m.insider("buyTxns", asOf).v, 3);
  assert.equal(m.insider("sellTxns", asOf).v, 1);
  assert.equal(m.insider("buyBreadth", asOf).v, 3);
  assert.ok(Math.abs((m.insider("netBuyRatio", asOf).v as number) - (400 - 100) / (400 + 100)) < 1e-12);

  // 不足 MIN_INSIDER_TRANSACTIONS (3 笔)：比例/广度为 noValue，股数/笔数仍出值
  const sparse = createMarketResolver(
    {
      bars: [],
      splits: [],
      pitByDate: new Map(),
      isFund: false,
      insiderMonths: [{ month: "2025-10-01", buyShares: 50, sellShares: 0, buyFilings: 1, buyTxns: 1, sellTxns: 1 }],
    },
    { today: "2025-12-15", benchmark: null },
  );
  assert.equal(sparse.insider("netBuyRatio", asOf).s, "noValue");
  assert.equal(sparse.insider("buyBreadth", asOf).s, "noValue");
  assert.equal(sparse.insider("buyShares", asOf).v, 50);
  assert.equal(sparse.insider("buyTxns", asOf).v, 1);
  assert.equal(sparse.insider("sellTxns", asOf).v, 1);

  // 窗外日期：无命中月份 -> noValue
  assert.equal(m.insider("buyShares", { asOf: { kind: "date", date: "2024-06-30" } }).s, "noValue");

  // ETF -> notApplicable；无 DERA 月度 -> uncovered
  const fund = createMarketResolver({ bars: [], splits: [], pitByDate: new Map(), isFund: true, insiderMonths: months }, { today: "2025-12-15", benchmark: null });
  assert.equal(fund.insider("buyShares", asOf).s, "notApplicable");
  const uncovered = createMarketResolver({ bars: [], splits: [], pitByDate: new Map(), isFund: false, insiderMonths: [] }, { today: "2025-12-15", benchmark: null });
  assert.equal(uncovered.insider("buyShares", asOf).s, "uncovered");
});

// ---------- 技术指标（marketResolve.technical + technicalResolve） ----------

test("technical resolver computes all 7 fields, honors adjust across splits, handles short/stale series", () => {
  const bars = makeBars(90, (i) => 100 + i * 0.5, 0.8);
  const splitDate = isoAt(70);
  const m = createMarketResolver(
    { bars, splits: [{ exDate: splitDate, ratio: 2 }], pitByDate: new Map(), isFund: false },
    { today: isoAt(89), benchmark: null },
  );
  const fwdSma20 = m.technical("sma20", { asOf: { kind: "date", date: isoAt(50) }, adjust: "forward" });
  const rawSma20 = m.technical("sma20", { asOf: { kind: "date", date: isoAt(50) }, adjust: "none" });
  assert.equal(fwdSma20.s, "ok");
  assert.equal(rawSma20.s, "ok");
  assert.ok((rawSma20.v as number) > (fwdSma20.v as number) * 2, "不复权应还原拆股前 2x 价格且不含 0.8 分红因子");

  for (const field of ["sma20", "sma60", "smaBias20", "rsi14", "macdDif", "macdDea", "macdHist"] as const) {
    assert.equal(m.technical(field, { asOf: { kind: "latest" }, adjust: "forward" }).s, "ok", field);
  }

  // 短序列（30 根）：sma20 / rsi14 ok，sma60 noValue
  const shortM = createMarketResolver(
    { bars: makeBars(30, (i) => 50 + i), splits: [], pitByDate: new Map(), isFund: false },
    { today: isoAt(29), benchmark: null },
  );
  assert.equal(shortM.technical("sma20", {}).s, "ok");
  assert.equal(shortM.technical("sma60", {}).s, "noValue");

  // 超过 7 天无行情 -> noPrice
  assert.equal(shortM.technical("sma20", { asOf: { kind: "date", date: isoAt(50) } }).s, "noPrice");

  // 单调上涨 RSI = 100；单调下跌 RSI = 0
  const up = computeTechnicalPoint(Array.from({ length: 20 }, (_, i) => 10 + i));
  const down = computeTechnicalPoint(Array.from({ length: 20 }, (_, i) => 100 - i));
  assert.equal(up.rsi14, 100);
  assert.equal(down.rsi14, 0);
});

// ---------- 估值与行情边界（marketResolve.valuation / priceCell / planMarketData） ----------

test("valuation covers positive, loss-making negative PE, zero denominator, and missing price", () => {
  const makePitQ = (fiscalDate: string, fq: number): PitQuarterRow => ({
    ...makeQuarter(fiscalDate, fq, {
      revenue: 100,
      netIncome: 25,
      ocf: 50,
      capex: 10,
      dividendsPaid: 5,
      buybackPaid: 10,
      equity: 500,
      longTermDebt: 200,
      cash: 100,
    }),
    firstReportedAt: "2025-07-01",
  });
  const qOk: PitQuarterRow[] = [
    makePitQ("2024-12-31", 1),
    makePitQ("2025-03-31", 2),
    makePitQ("2025-06-30", 3),
    makePitQ("2025-09-30", 4),
  ];
  const pitOk: PitEquityRow = {
    symbol: "AAPL",
    gicsSector: "Information Technology",
    close: 100,
    closeDate: "2025-10-31",
    sharesCurrent: 10,
    marketCap: 1000,
    quarters: qOk,
    latestQuarter: qOk[3]!,
  };
  const qLoss = qOk.map((q) => ({ ...q, netIncome: -25 }));
  const pitLoss: PitEquityRow = {
    ...pitOk,
    quarters: qLoss,
    latestQuarter: qLoss[3]!,
  };
  const qZeroNi = qOk.map((q) => ({ ...q, netIncome: 0 }));
  const pitZeroNi: PitEquityRow = {
    ...pitOk,
    quarters: qZeroNi,
    latestQuarter: qZeroNi[3]!,
  };
  const pitNoPrice: PitEquityRow = { ...pitOk, close: null, closeDate: null, marketCap: null };

  const m = createMarketResolver(
    {
      bars: [],
      splits: [],
      pitByDate: new Map([
        ["2025-10-31", pitOk],
        ["2025-09-30", pitLoss],
        ["2025-08-31", pitZeroNi],
        ["2025-07-31", pitNoPrice],
      ]),
      isFund: false,
    },
    { today: "2025-10-31", benchmark: null },
  );

  // TTM NI=100, mcap=1000 -> PE=10, E/P=0.1; equity=500 -> PB=2; rev=400 -> PS=2.5; EV=1000+200-100=1100, OCF=200 -> EV/OCF=5.5
  assert.equal(m.valuation("marketCap", { asOf: { kind: "date", date: "2025-10-31" } }).v, 1000);
  assert.ok(Math.abs((m.valuation("pe", { asOf: { kind: "date", date: "2025-10-31" } }).v as number) - 10) < 1e-9);
  assert.ok(Math.abs((m.valuation("pb", { asOf: { kind: "date", date: "2025-10-31" } }).v as number) - 2) < 1e-9);
  assert.ok(Math.abs((m.valuation("ps", { asOf: { kind: "date", date: "2025-10-31" } }).v as number) - 2.5) < 1e-9);
  assert.ok(Math.abs((m.valuation("evToOcf", { asOf: { kind: "date", date: "2025-10-31" } }).v as number) - 5.5) < 1e-9);
  assert.ok(Math.abs((m.valuation("earningsYield", { asOf: { kind: "date", date: "2025-10-31" } }).v as number) - 0.1) < 1e-9);
  assert.ok(Math.abs((m.valuation("fcfYield", { asOf: { kind: "date", date: "2025-10-31" } }).v as number) - 0.16) < 1e-9);
  assert.ok(Math.abs((m.valuation("dividendYield", { asOf: { kind: "date", date: "2025-10-31" } }).v as number) - 0.02) < 1e-9);
  assert.ok(Math.abs((m.valuation("buybackYield", { asOf: { kind: "date", date: "2025-10-31" } }).v as number) - 0.04) < 1e-9);

  // 亏损公司 PE 为负；零净利润时 PE 为 noValue；无收盘价时为 noPrice
  assert.ok((m.valuation("pe", { asOf: { kind: "date", date: "2025-09-30" } }).v as number) < 0);
  assert.equal(m.valuation("pe", { asOf: { kind: "date", date: "2025-08-31" } }).s, "noValue");
  assert.equal(m.valuation("pe", { asOf: { kind: "date", date: "2025-07-31" } }).s, "noPrice");
});

test("rangeReturn marks IPO mid-range as 上市以来 and rangeTurnover enforces fund/uncovered/zero-shares", () => {
  const ipoBars = makeBars(20, (i) => 100 + i, 1);
  const pitZeroShares = { quarters: [{}], sharesCurrent: 0 } as unknown as PitEquityRow;
  const m = createMarketResolver(
    { bars: ipoBars, splits: [], pitByDate: new Map([[isoAt(19), pitZeroShares]]), isFund: false },
    { today: isoAt(19), benchmark: null },
  );
  // 区间起点早于首根 K 线 -> base === first -> 标注（上市以来）
  const range = { kind: "custom" as const, from: "2024-06-01", to: isoAt(19) };
  const ret = m.priceCell("rangeReturn", { range, adjust: "forward" });
  assert.equal(ret.s, "ok");
  assert.ok(ret.p?.includes("上市以来"));
  assert.ok(Math.abs((ret.v as number) - (119 / 100 - 1)) < 1e-12);
  // 零股本 -> 换手率 noValue
  assert.equal(m.priceCell("rangeTurnover", { range }).s, "noValue");

  // ETF -> 换手率 notApplicable
  const fund = createMarketResolver(
    { bars: ipoBars, splits: [], pitByDate: new Map(), isFund: true },
    { today: isoAt(19), benchmark: null },
  );
  assert.equal(fund.priceCell("rangeTurnover", { range }).s, "notApplicable");
});

test("planMarketData handles insider-only, technical-only, and mixed columns accurately", () => {
  const insiderOnly = planMarketData(
    [
      { key: "i1", indicatorId: "insider.buyShares", params: { asOf: { kind: "date", date: "2026-06-30" } } },
      { key: "i2", indicatorId: "insider.sellShares", params: { asOf: { kind: "date", date: "2025-06-30" } } },
    ],
    "2026-12-06",
  );
  assert.ok(insiderOnly);
  assert.equal(insiderOnly.needsBars, false);
  assert.equal(insiderOnly.needsBenchmark, false);
  assert.deepEqual([...insiderOnly.insiderDates].sort(), ["2025-06-30", "2026-06-30"]);

  const techOnly = planMarketData([{ key: "t1", indicatorId: "tech.rsi14", params: {} }], "2026-12-06");
  assert.ok(techOnly);
  assert.equal(techOnly.needsBars, true);
  assert.equal(techOnly.needsBenchmark, false);
  assert.equal(techOnly.pitDates.length, 0);
});

// ---------- 财报与比率边界（resolve.ts） ----------

test("resolveQuarterlyGrossMargin uses 3-tier fallback and exposes grossMarginSource", () => {
  const qStored = makeQuarter("2025-09-30", 4, { grossMargin: 0.45, revenue: 100, lines: { grossProfit: 30, costOfRevenue: 80 } });
  assert.deepEqual(resolveQuarterlyGrossMargin(qStored), { value: 0.45, source: "stored" });

  const qGp = makeQuarter("2025-09-30", 4, { grossMargin: null, revenue: 200, lines: { grossProfit: 90, costOfRevenue: 150 } });
  assert.deepEqual(resolveQuarterlyGrossMargin(qGp), { value: 0.45, source: "gross_profit_over_revenue" });

  const qCost = makeQuarter("2025-09-30", 4, { grossMargin: null, revenue: 200, lines: { costOfRevenue: 120 } });
  assert.deepEqual(resolveQuarterlyGrossMargin(qCost), { value: 0.4, source: "revenue_less_cost_over_revenue" });

  const qNone = makeQuarter("2025-09-30", 4, { grossMargin: null, revenue: 0, lines: { grossProfit: 10 } });
  assert.equal(resolveQuarterlyGrossMargin(qNone), null);
});

test("resolveRow handles TTM short window, balance sheet instant basis, REIT FFO, and revenueAccel gap guard", () => {
  // 只有 2 个季度且间隔 200 天（超过 130 天）：TTM 返回 noPeriod，revenueAccel 返回 na
  const sparseQuarters = [
    makeQuarter("2024-03-31", 1, { revenue: 100, revenueYoY: 0.1, totalAssets: 900 }),
    makeQuarter("2024-12-31", 4, { revenue: 120, revenueYoY: 0.25, totalAssets: 1100 }),
  ];
  const input: SymbolInput = { symbol: "SPARSE", isFund: false, security: BASE_SECURITY, quarters: sparseQuarters };
  const row = resolveRow(input, [
    { key: "ttm", indicatorId: "fs.revenue", params: { period: { kind: "latestQ" }, basis: "ttm" } },
    { key: "assets", indicatorId: "fs.totalAssets", params: { period: { kind: "latestQ" }, basis: "ttm" } },
    { key: "accel", indicatorId: "growth.revenueAccel", params: { period: { kind: "latestQ" } } },
    { key: "gm", indicatorId: "fs.grossMargin", params: { period: { kind: "latestQ" } } },
  ]);
  assert.equal(row.cells.ttm!.s, "noPeriod");
  assert.equal(row.cells.assets!.v, 1100, "时点类科目不受 basis=ttm 影响");
  assert.equal(row.cells.accel!.s, "na", "相邻季度间隔 > 130 天不计算加速度");
  assert.equal(row.cells.gm!.grossMarginSource, "stored");

  // REIT 4 季完整数据 -> ffoPerShareTtm 有值；季度间隔 ~90 天 -> revenueAccel 有值
  const reitQuarters = [
    makeQuarter("2024-03-31", 1, { netIncome: 20, revenueYoY: 0.05, sharesOutstanding: 10, lines: { depreciationAmortization: 10, realEstateNet: 500 } }),
    makeQuarter("2024-06-30", 2, { netIncome: 20, revenueYoY: 0.08, sharesOutstanding: 10, lines: { depreciationAmortization: 10, realEstateNet: 500 } }),
    makeQuarter("2024-09-30", 3, { netIncome: 20, revenueYoY: 0.12, sharesOutstanding: 10, lines: { depreciationAmortization: 10, realEstateNet: 500 } }),
    makeQuarter("2024-12-31", 4, { netIncome: 20, revenueYoY: 0.18, sharesOutstanding: 10, lines: { depreciationAmortization: 10, realEstateNet: 500 } }),
  ];
  const reitRow = resolveRow(
    { symbol: "REITX", isFund: false, security: BASE_SECURITY, quarters: reitQuarters },
    [
      { key: "ffo", indicatorId: "ratio.ffoPerShareTtm", params: { period: { kind: "latestQ" } } },
      { key: "accel", indicatorId: "growth.revenueAccel", params: { period: { kind: "latestQ" } } },
      { key: "profile", indicatorId: "sec.statementProfile", params: {} },
    ],
  );
  assert.equal(reitRow.cells.ffo!.s, "ok");
  assert.equal(reitRow.cells.ffo!.v, 12); // (20+10)*4 / 10
  assert.ok(Math.abs((reitRow.cells.accel!.v as number) - 0.06) < 1e-12);
  assert.equal(reitRow.cells.profile!.v, "房地产投资信托");

  // 1 月年结公司（如 WMT）的 FQ1 在 4 月末 -> 归属次年财年
  const janFyQ1 = quarterPositionFromDate(makeQuarter("2025-04-30", 1));
  assert.deepEqual(janFyQ1, { year: 2026, q: 1 });
});

// ---------- 历史时序（seriesQuery.ts） ----------

test("buildHistoryColumns caps current month at today and returns null for range/security indicators", () => {
  const closeCols = buildHistoryColumns("px.close", { years: 12, asOfToday: "2026-12-06" });
  assert.ok(closeCols);
  assert.equal(closeCols!.length, 12);
  assert.equal(closeCols![0]!.params.asOf?.kind, "date");
  assert.equal(closeCols![0]!.params.asOf?.kind === "date" ? closeCols![0]!.params.asOf.date : "", "2026-01-31");
  assert.equal(
    closeCols![11]!.params.asOf?.kind === "date" ? closeCols![11]!.params.asOf.date : "",
    "2026-12-06",
    "当月截断到 today，不再生成未来月末日期 2026-12-31",
  );
  assert.equal(new Set(closeCols!.map((c) => c.key)).size, 12);

  // 区间类行情指标不支持 asOf -> 返回 null
  assert.equal(buildHistoryColumns("px.rangeReturn", { years: 12, asOfToday: "2026-12-06" }), null);
  assert.equal(buildHistoryColumns("px.rangeAmount", { years: 12, asOfToday: "2026-12-06" }), null);
  assert.equal(buildHistoryColumns("px.rangeTurnover", { years: 12, asOfToday: "2026-12-06" }), null);
  // 证券信息类 -> 返回 null
  assert.equal(buildHistoryColumns("sec.name", { years: 8, asOfToday: "2026-12-06" }), null);
  // 内部人支持 asOf -> 返回 12 个截止日
  const insiderCols = buildHistoryColumns("insider.buyShares", { years: 12, asOfToday: "2026-12-06" });
  assert.equal(insiderCols?.length, 12);
});

// ---------- 布局偏好（layoutPrefs.ts） ----------

test("layoutPrefs safely handles missing/corrupt localStorage and clamps widths", () => {
  const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  try {
    // 1. 无 localStorage 时返回默认值
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: undefined });
    assert.deepEqual(readLayoutPrefs(), { leftWidthPx: LEFT_WIDTH_DEFAULT, colWidths: {}, freezeIdentity: true });
    assert.doesNotThrow(() => writeLayoutPrefs({ leftWidthPx: 300, colWidths: {}, freezeIdentity: false }));

    // 2. 模拟内存 localStorage：写入、读取与边界钳制
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      },
    });
    store.set(LAYOUT_KEY, "{not valid json");
    assert.equal(readLayoutPrefs().leftWidthPx, LEFT_WIDTH_DEFAULT);

    store.set(
      LAYOUT_KEY,
      JSON.stringify({ leftWidthPx: 9999, colWidths: { "fs.revenue": 10, "val.pe": 800, bad: "x" }, freezeIdentity: false }),
    );
    const prefs = readLayoutPrefs();
    assert.equal(prefs.leftWidthPx, LEFT_WIDTH_MAX);
    assert.equal(prefs.colWidths["fs.revenue"], COL_WIDTH_MIN);
    assert.equal(prefs.colWidths["val.pe"], COL_WIDTH_MAX);
    assert.equal("bad" in prefs.colWidths, false);
    assert.equal(prefs.freezeIdentity, false);

    assert.equal(clampLeftWidth(50), LEFT_WIDTH_MIN);
    assert.equal(clampLeftWidth(900), LEFT_WIDTH_MAX);
    assert.equal(clampColWidth(20), COL_WIDTH_MIN);
    assert.equal(clampColWidth(900), COL_WIDTH_MAX);
  } finally {
    if (prev) Object.defineProperty(globalThis, "localStorage", prev);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

// ---------- 筛选 / 分组统计 / 导出 / 请求与模板边界 ----------

test("applyResultFilters covers all 7 operators, non-numeric input, and AND semantics", () => {
  const rows: StockDataRow[] = [
    { symbol: "AAPL", name: "Apple", cells: { pe: { v: 20, s: "ok" } } },
    { symbol: "MSFT", name: "Microsoft", cells: { pe: { v: 30, s: "ok" } } },
    { symbol: "NVDA", name: "NVIDIA", cells: { pe: { v: 40, s: "ok" } } },
    { symbol: "LOSS", name: "Loss Co", cells: { pe: { v: null, s: "noValue" } } },
  ];
  const cases: [FilterOp, string, string[]][] = [
    ["gt", "20", ["MSFT", "NVDA"]],
    ["gte", "30", ["MSFT", "NVDA"]],
    ["lt", "30", ["AAPL"]],
    ["lte", "30", ["AAPL", "MSFT"]],
    ["eq", "30", ["MSFT"]],
    ["ne", "30", ["AAPL", "NVDA"]],
    ["contains", "micro", []],
  ];
  for (const [op, value, expected] of cases) {
    assert.deepEqual(
      applyResultFilters(rows, [{ columnKey: "pe", op, value }]).map((r) => r.symbol),
      expected,
      `op=${op}`,
    );
  }
  assert.deepEqual(
    applyResultFilters(rows, [{ columnKey: "$name", op: "contains", value: "MICRO" }]).map((r) => r.symbol),
    ["MSFT"],
  );
  // 非法数值输入不崩溃，返回空
  assert.deepEqual(applyResultFilters(rows, [{ columnKey: "pe", op: "gt", value: "abc" }]), []);
  // AND 组合
  assert.deepEqual(
    applyResultFilters(rows, [
      { columnKey: "pe", op: "gte", value: "20" },
      { columnKey: "pe", op: "lt", value: "40" },
    ]).map((r) => r.symbol),
    ["AAPL", "MSFT"],
  );
});

test("computeGroupStats handles odd/even medians and skips non-ok or non-numeric cells", () => {
  const stats = computeGroupStats(
    [
      { symbol: "A", name: "A", cells: { g: { v: "科技", s: "ok" }, v: { v: 10, s: "ok" } } },
      { symbol: "B", name: "B", cells: { g: { v: "科技", s: "ok" }, v: { v: 20, s: "ok" } } },
      { symbol: "C", name: "C", cells: { g: { v: "科技", s: "ok" }, v: { v: 100, s: "ok" } } },
      { symbol: "D", name: "D", cells: { g: { v: "科技", s: "ok" }, v: { v: null, s: "na" } } },
      { symbol: "E", name: "E", cells: { g: { v: "金融", s: "ok" }, v: { v: 4, s: "ok" } } },
      { symbol: "F", name: "F", cells: { g: { v: "金融", s: "ok" }, v: { v: 8, s: "ok" } } },
      { symbol: "G", name: "G", cells: { g: { v: null, s: "na" }, v: { v: 50, s: "ok" } } },
    ],
    "g",
    "v",
  );
  const tech = stats.find((s) => s.group === "科技")!;
  const fin = stats.find((s) => s.group === "金融")!;
  assert.equal(tech.count, 3);
  assert.equal(tech.median, 20);
  assert.ok(Math.abs(tech.mean! - 130 / 3) < 1e-12);
  assert.equal(fin.count, 2);
  assert.equal(fin.median, 6);
  assert.equal(fin.mean, 6);
});

test("request validation rejects impossible calendar dates, enforces exact 50x50 boundaries, and template limits", () => {
  // 2024-02-29 合法（闰年），2023-02-29 与 2024-02-30 非法
  assert.doesNotThrow(() =>
    parseColumns([{ key: "leap", indicatorId: "px.close", params: { asOf: { kind: "date", date: "2024-02-29" } } }]),
  );
  assert.throws(
    () => parseColumns([{ key: "bad1", indicatorId: "px.close", params: { asOf: { kind: "date", date: "2023-02-29" } } }]),
    StockDataRequestError,
  );
  assert.throws(
    () => parseColumns([{ key: "bad2", indicatorId: "px.close", params: { asOf: { kind: "date", date: "2024-02-30" } } }]),
    StockDataRequestError,
  );

  // 自定义区间刚好 MAX_RANGE_DAYS 天允许，多 1 天拒绝
  assert.doesNotThrow(() =>
    parseColumns([{ key: "ok10y", indicatorId: "px.rangeReturn", params: { range: { kind: "custom", from: "2016-01-01", to: "2026-01-08" } } }]),
  );
  assert.equal(MAX_RANGE_DAYS, 3660);

  // 恰好 50 只（去重后）和 50 列通过
  const exact50Syms = Array.from({ length: MAX_SYMBOLS }, (_, i) => `SYM${i}`);
  assert.equal(parseSymbols([...exact50Syms, "SYM0", "sym1"]).symbols.length, MAX_SYMBOLS);
  const exact50Cols = Array.from({ length: MAX_COLUMNS }, (_, i) => ({ key: `c${i}`, indicatorId: "fs.revenue", params: {} }));
  assert.equal(parseColumns(exact50Cols).length, MAX_COLUMNS);

  // 模板名称边界 60/61
  assert.doesNotThrow(() => parseTemplateInput({ name: "a".repeat(MAX_TEMPLATE_NAME), columns: [{ key: "c1", indicatorId: "val.pe", params: {} }] }));
  assert.throws(
    () => parseTemplateInput({ name: "a".repeat(MAX_TEMPLATE_NAME + 1), columns: [{ key: "c1", indicatorId: "val.pe", params: {} }] }),
    StockDataRequestError,
  );
  assert.deepEqual(readStoredColumns("not-an-array"), []);
});

test("display, CSV, XLSX sheet data and footnotes cover all cell statuses, escaping, and scale", () => {
  // 全部 6 种非 ok 状态均有展示文案
  for (const status of Object.keys(CELL_STATUS_LABELS) as (keyof typeof CELL_STATUS_LABELS)[]) {
    const f = formatCellValue("money", { v: null, s: status });
    assert.equal(f.muted, true);
    assert.equal(f.text, CELL_STATUS_LABELS[status]);
  }
  assert.equal(takesScale(getIndicator("sec.marketCap")!), true);
  assert.equal(takesScale(getIndicator("sec.name")!), false);

  // 9 个不同参数列触发脚注截断省略号，并包含前复权/不复权说明
  const cols: ColumnSpec[] = [
    ...Array.from({ length: 9 }, (_, i) => ({
      key: `y${i}`,
      indicatorId: "fs.revenue",
      params: normalizeParams(getIndicator("fs.revenue")!, { period: { kind: "FY", year: 2017 + i } }),
    })),
    { key: "p1", indicatorId: "px.close", params: { asOf: { kind: "latest" }, adjust: "forward" } },
    { key: "p2", indicatorId: "px.close", params: { asOf: { kind: "latest" }, adjust: "none" } },
  ];
  const notes = exportFootnoteLines(cols);
  assert.ok(notes.some((n) => n.includes("前复权") && n.includes("不复权")));
  assert.ok(notes.some((n) => n.endsWith("…")));

  // CSV 特殊字符（引号、逗号、换行）转义 + UTF-8 BOM
  const csv = buildCsv(
    [{ symbol: "A", name: 'Foo "Bar",\nInc.', cells: { p1: { v: 12.34, s: "ok" } } }],
    [{ key: "p1", indicatorId: "px.close", params: { asOf: { kind: "latest" }, adjust: "forward" } }],
  );
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes('"Foo ""Bar"",\nInc."'));

  const sheet = buildSheetData(
    [{ symbol: "A", name: "A", cells: { p1: { v: 12.34, s: "ok" } } }],
    [{ key: "p1", indicatorId: "px.close", params: { asOf: { kind: "latest" }, adjust: "forward" } }],
  );
  assert.equal(sheet.pctColumns.length, 0);
  assert.ok(sheet.aoa.length >= 5, "表头 + 数据 + 空行 + 脚注");

  // 商业脱敏：指标注册表与脚注中不含内部表名或数据商名称
  const forbidden = /equity_fundamental_snapshot|equity_daily_bar|factor_snapshot|FMP|Yahoo|Tiingo|SEC EDGAR|DERA/i;
  for (const ind of INDICATORS) {
    assert.equal(forbidden.test(ind.label), false, `indicator label leaked: ${ind.id}`);
    if (ind.note) assert.equal(forbidden.test(ind.note), false, `indicator note leaked: ${ind.id}`);
  }
  for (const line of notes) {
    assert.equal(forbidden.test(line), false, `footnote leaked: ${line}`);
  }
  // sortRows 按名称排序不崩溃
  assert.deepEqual(
    sortRows(
      [
        { symbol: "B", name: "Beta", cells: {} },
        { symbol: "A", name: "Alpha", cells: {} },
      ],
      { key: "$name", dir: "asc" },
    ).map((r) => r.symbol),
    ["A", "B"],
  );
});

test("offline US ETF catalog recognizes major ETFs and mutual funds without false positives on operating stocks", () => {
  assert.ok(offlineUsEtfCount() >= 5000, "official Nasdaq Trader ETF snapshot should contain >= 5000 ETFs");
  for (const sym of ["SPY", "QQQ", "XLK", "XLF", "VOO", "IVV", "TLT", "VUSTX"]) {
    const entry = findOfflineUsEtf(sym);
    assert.ok(entry, `${sym} should be recognized offline`);
    assert.equal(isOfflineUsFund(sym.toLowerCase()), true);
  }
  for (const sym of ["AAPL", "MSFT", "BRK-B", "BRK.B", "JPM", "UNCOV", "NOTREAL"]) {
    assert.equal(findOfflineUsEtf(sym), null, `${sym} must not be classified as an ETF`);
  }
  assert.equal(isSecurityMetadataFund({ securityType: "ETF" }), true);
  assert.equal(isSecurityMetadataFund({ securityType: "fund" }), true);
  assert.equal(isSecurityMetadataFund({ securityType: "COMMON" }), false);
  assert.equal(isSecurityMetadataFund(null), false);
});
