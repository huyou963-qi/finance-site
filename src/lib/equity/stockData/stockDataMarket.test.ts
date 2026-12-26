import { test } from "node:test";
import assert from "node:assert/strict";
import type { RawDailyBar } from "@/lib/equity/priceAdjustment";
import { computeTechnicalFactors } from "@/lib/quant/factorCompute";
import type { PitEquityRow } from "@/lib/quant/pitCrossSection";
import { buildColumns, columnCountAfterEdit, editColumns, expandMultiPeriod, expandToGroups } from "./columns";
import { buildSheetData, columnHeader, exportValue, formatCellValue } from "./display";
import { getIndicator, normalizeParams, publicIndicator } from "./indicatorRegistry";
import {
  LATEST_PIT_KEY,
  createMarketResolver,
  mergeWindows,
  resolveRangeDates,
  shiftMonths,
  toTechSeries,
} from "./marketResolve";
import { resolvePeerReturnDates } from "@/lib/researchMcp/stockMarket";
import { createSingleFlight, planMarketData } from "./query";
import { viewerFromAccessUser } from "@/lib/access/featureAccess";
import { parseColumns, StockDataRequestError } from "./request";
import { resolveRow } from "./resolve";
import { parseTemplateInput, readStoredColumns, systemTemplates } from "./templates";
import type { ColumnSpec } from "./types";

let n = 0;
const key = () => `k${++n}`;
const pub = (id: string) => publicIndicator(getIndicator(id)!);

// ---------- 多报告期与列编辑 ----------

test("multi-period expands year by year, quarters before the annual column", () => {
  const periods = expandMultiPeriod({ fromYear: 2023, toYear: 2024, slots: ["FY", "Q4"] });
  assert.deepEqual(periods, [
    { kind: "FQ", year: 2023, q: 4 }, { kind: "FY", year: 2023 },
    { kind: "FQ", year: 2024, q: 4 }, { kind: "FY", year: 2024 },
  ]);
});

test("buildColumns makes one group per indicator; indicators without a period stay a single column", () => {
  const multi = { fromYear: 2022, toYear: 2024, slots: ["FY" as const] };
  const rev = buildColumns(pub("fs.revenue"), {}, multi, key);
  assert.equal(rev.length, 3);
  assert.equal(new Set(rev.map((c) => c.groupId)).size, 1);
  assert.deepEqual(rev.map((c) => c.params.period), [2022, 2023, 2024].map((year) => ({ kind: "FY", year })));
  const close = buildColumns(pub("px.close"), {}, multi, key);
  assert.equal(close.length, 1);
  assert.equal(close[0]!.groupId, undefined);
});

test("editing one column of a group re-expands the whole group in place", () => {
  const multi = { fromYear: 2022, toYear: 2024, slots: ["FY" as const] };
  const cols: ColumnSpec[] = [
    ...buildColumns(pub("sec.name"), {}, undefined, key),
    ...buildColumns(pub("fs.revenue"), {}, multi, key),
    ...buildColumns(pub("val.pe"), {}, undefined, key),
  ];
  assert.equal(expandToGroups(cols, [cols[2]!.key]).length, 3);
  const narrower = { fromYear: 2023, toYear: 2024, slots: ["FY" as const, "Q4" as const] };
  assert.equal(columnCountAfterEdit(cols, [cols[2]!.key], narrower), 1 + 4 + 1);
  const edited = editColumns(cols, [cols[2]!.key], {}, narrower, key);
  assert.deepEqual(edited.map((c) => c.indicatorId), ["sec.name", "fs.revenue", "fs.revenue", "fs.revenue", "fs.revenue", "val.pe"]);
  assert.equal(edited[0]!.key, cols[0]!.key);
  assert.equal(edited[5]!.key, cols[4]!.key);
  // 改回单期：整组收成一列
  const single = editColumns(edited, [edited[3]!.key], { period: { kind: "latestQ" }, basis: "ttm" }, undefined, key);
  assert.equal(single.length, 3);
  assert.deepEqual(single[1]!.params, { period: { kind: "latestQ" }, basis: "ttm" });
  assert.equal(single[1]!.groupId, undefined);
});

test("editing a single column keeps its key", () => {
  const cols = buildColumns(pub("px.close"), {}, undefined, key);
  const edited = editColumns(cols, [cols[0]!.key], { adjust: "none" }, undefined, key);
  assert.equal(edited[0]!.key, cols[0]!.key);
  assert.equal(edited[0]!.params.adjust, "none");
});

// ---------- 参数校验 ----------

test("parseColumns validates as-of dates, ranges, adjust and scale", () => {
  const [c] = parseColumns([{ key: "a", indicatorId: "px.rangeReturn", params: { range: { kind: "custom", from: "2024-01-01", to: "2024-12-31" }, adjust: "none" } }]);
  assert.deepEqual(c!.params, { range: { kind: "custom", from: "2024-01-01", to: "2024-12-31" }, adjust: "none" });
  const [d] = parseColumns([{ key: "b", indicatorId: "val.marketCap", params: { scale: "b" } }]);
  assert.deepEqual(d!.params, { asOf: { kind: "latest" }, scale: "b" });
  assert.throws(() => parseColumns([{ key: "x", indicatorId: "px.close", params: { asOf: { kind: "date", date: "2024-13-40" } } }]), StockDataRequestError);
  assert.throws(() => parseColumns([{ key: "x", indicatorId: "px.rangeReturn", params: { range: { kind: "custom", from: "2024-02-01", to: "2024-01-01" } } }]), StockDataRequestError);
  assert.throws(() => parseColumns([{ key: "x", indicatorId: "px.rangeReturn", params: { range: { kind: "custom", from: "2000-01-01", to: "2024-01-01" } } }]), /10 年/);
});

test("parseColumns keeps group metadata and drops malformed multi rules", () => {
  const [a, b] = parseColumns([
    { key: "a", indicatorId: "fs.revenue", groupId: "g1", multi: { fromYear: 2022, toYear: 2024, slots: ["FY"] }, params: { period: { kind: "FY", year: 2022 } } },
    { key: "b", indicatorId: "fs.revenue", groupId: "g1", multi: { fromYear: 2025, toYear: 2022, slots: ["FY"] }, params: { period: { kind: "FY", year: 2023 } } },
  ]);
  assert.deepEqual(a!.multi, { fromYear: 2022, toYear: 2024, slots: ["FY"] });
  assert.equal(b!.groupId, "g1");
  assert.equal(b!.multi, undefined);
});

// ---------- 区间与窗口 ----------

test("preset ranges end today and start the day after N months back", () => {
  assert.equal(shiftMonths("2026-03-31", -1), "2026-02-28");
  assert.deepEqual(resolveRangeDates({ kind: "preset", preset: "1y" }, "2026-11-10"), { from: "2025-11-11", to: "2026-11-10" });
  assert.deepEqual(resolveRangeDates({ kind: "preset", preset: "ytd" }, "2026-11-10"), { from: "2026-01-01", to: "2026-11-10" });
});

test("mergeWindows joins overlapping or nearby windows", () => {
  assert.deepEqual(
    mergeWindows([{ from: "2026-01-01", to: "2026-02-01" }, { from: "2020-01-01", to: "2020-03-01" }, { from: "2026-02-10", to: "2026-05-01" }]),
    [{ from: "2020-01-01", to: "2020-03-01" }, { from: "2026-01-01", to: "2026-05-01" }],
  );
});

test("planMarketData skips statement columns and asks for point-in-time data where needed", () => {
  const plan = planMarketData([
    { key: "a", indicatorId: "fs.revenue", params: {} },
    { key: "b", indicatorId: "val.pe", params: { asOf: { kind: "date", date: "2024-06-28" } } },
    { key: "c", indicatorId: "px.rangeTurnover", params: { range: { kind: "custom", from: "2024-01-01", to: "2024-03-31" } } },
    { key: "d", indicatorId: "trend.beta252d", params: {} },
  ], "2026-11-10");
  assert.ok(plan);
  assert.deepEqual(plan.pitDates.sort(), ["2024-03-31", "2024-06-28"]);
  assert.equal(plan.needsBenchmark, true);
  assert.equal(planMarketData([{ key: "a", indicatorId: "fs.revenue", params: {} }], "2026-11-10"), null);
});

// ---------- 行情、趋势、估值取值 ----------

const DAY = 86_400;
const t0 = Date.parse("2024-01-01T00:00:00Z") / 1000;
/** 连续 400 个自然日（含周末，简化）：close 每天 +1，adjClose = close × 0.9（模拟分红因子） */
function bars(days = 400): RawDailyBar[] {
  return Array.from({ length: days }, (_, i) => ({ time: t0 + i * DAY, open: 100 + i, high: 100 + i, low: 100 + i, close: 100 + i, adjClose: (100 + i) * 0.9, volume: 1000 }));
}
const iso = (i: number) => new Date((t0 + i * DAY) * 1000).toISOString().slice(0, 10);

test("close: forward uses adjusted price, none undoes later splits", () => {
  const m = createMarketResolver({ bars: bars(), splits: [{ exDate: iso(300), ratio: 2 }], pitByDate: new Map(), isFund: false }, { today: iso(399), benchmark: null });
  const fwd = m.priceCell("close", { asOf: { kind: "date", date: iso(10) }, adjust: "forward" });
  assert.equal(fwd.s, "ok");
  assert.ok(Math.abs((fwd.v as number) - 110 * 0.9) < 1e-9);
  const raw = m.priceCell("close", { asOf: { kind: "date", date: iso(10) }, adjust: "none" });
  assert.equal(raw.v, 220);
  assert.equal(raw.p, iso(10));
  // 截止日在最后一根之后超过 7 天：无行情
  assert.equal(m.priceCell("close", { asOf: { kind: "date", date: iso(420) } }).s, "noPrice");
});

test("range return uses the close before the range; amount and turnover sum the range", () => {
  const pit = { quarters: [{}], sharesCurrent: 100_000 } as unknown as PitEquityRow;
  const m = createMarketResolver({ bars: bars(), splits: [], pitByDate: new Map([[iso(20), pit]]), isFund: false }, { today: iso(399), benchmark: null });
  const range = { kind: "custom" as const, from: iso(11), to: iso(20) };
  const ret = m.priceCell("rangeReturn", { range, adjust: "forward" });
  assert.ok(Math.abs((ret.v as number) - (120 / 110 - 1)) < 1e-12);
  assert.equal(ret.p, `${iso(11)} 至 ${iso(20)}`);
  const amount = m.priceCell("rangeAmount", { range });
  assert.equal(amount.v, Array.from({ length: 10 }, (_, k) => (111 + k) * 1000).reduce((a, b) => a + b, 0));
  assert.equal(m.priceCell("rangeTurnover", { range }).v, 10_000 / 100_000);
});

test("trend cells come straight from computeTechnicalFactors", () => {
  const b = bars();
  const m = createMarketResolver({ bars: b, splits: [], pitByDate: new Map(), isFund: false }, { today: iso(399), benchmark: null });
  const expected = computeTechnicalFactors(toTechSeries(b), t0 + 399 * DAY, null)!.values;
  assert.equal(m.trend("ret12m", { asOf: { kind: "latest" } }).v, expected.ret12m);
  assert.equal(m.trend("vol60d", { asOf: { kind: "latest" } }).v, expected.vol60d);
  // 没有基准就没有 Beta
  assert.equal(m.trend("beta252d", { asOf: { kind: "latest" } }).s, "noValue");
});

test("valuation: funds are not applicable, missing fundamentals are uncovered", () => {
  const fund = createMarketResolver({ bars: bars(), splits: [], pitByDate: new Map(), isFund: true }, { today: iso(399), benchmark: null });
  assert.equal(fund.valuation("pe", {}).s, "notApplicable");
  assert.equal(fund.priceCell("close", {}).s, "ok");
  const bare = createMarketResolver({ bars: bars(), splits: [], pitByDate: new Map(), isFund: false }, { today: iso(399), benchmark: null });
  assert.equal(bare.valuation("pe", {}).s, "uncovered");
});

test("resolveRow sends market columns to the market resolver even for funds", () => {
  const m = createMarketResolver({ bars: bars(), splits: [], pitByDate: new Map(), isFund: true }, { today: iso(399), benchmark: null });
  const row = resolveRow(
    { symbol: "SPY", isFund: true, security: { name: "SPY", exchange: null, gicsSector: null, gicsIndustryGroup: null, gicsIndustry: null, gicsSubIndustry: null, marketCap: null, website: null }, quarters: [] },
    [{ key: "a", indicatorId: "px.close", params: normalizeParams(pub("px.close"), {}) }, { key: "b", indicatorId: "fs.revenue", params: {} }],
    m,
  );
  assert.equal(row.cells.a!.s, "ok");
  assert.equal(row.cells.b!.s, "notApplicable");
});

// ---------- 显示单位与导出 ----------

test("scale changes display, header unit and exported values", () => {
  const col: ColumnSpec = { key: "a", indicatorId: "fs.revenue", params: { period: { kind: "latestFY" }, scale: "m" } };
  assert.equal(formatCellValue("money", { v: 391_035_000_000, s: "ok" }, "m").text, "391,035");
  assert.equal(columnHeader(col).unit, "百万美元");
  assert.equal(exportValue(col, { v: 391_035_000_000, s: "ok" }, true), 391_035);
  const pct: ColumnSpec = { key: "b", indicatorId: "fs.grossMargin", params: {} };
  assert.equal(exportValue(pct, { v: 0.4621, s: "ok" }, true), 46.21);
  assert.equal(exportValue(pct, { v: 0.4621, s: "ok" }, false), 0.4621);
  const sheet = buildSheetData([{ symbol: "AAPL", name: "Apple", cells: { a: { v: 1e9, s: "ok" }, b: { v: null, s: "noPrice" } } }], [col, pct]);
  assert.deepEqual(sheet.pctColumns, [3]);
  assert.deepEqual(sheet.aoa[1], ["AAPL", "Apple", 1000, "无行情"]);
});

// ---------- 模板 ----------

test("system templates only use registered indicators and stay within limits", () => {
  for (const t of systemTemplates(key)) {
    assert.ok(t.columns.length > 0 && t.columns.length <= 50, t.name);
    assert.doesNotThrow(() => parseColumns(t.columns), t.name);
  }
});

test("template input requires a name and validates columns; stored columns drop retired indicators", () => {
  assert.throws(() => parseTemplateInput({ name: " ", columns: [] }), /名称/);
  const t = parseTemplateInput({ name: "我的", columns: [{ key: "a", indicatorId: "val.pe", params: {} }], symbols: ["aapl", "BRK.B"] });
  assert.deepEqual(t.symbols, ["AAPL", "BRK-B"]);
  assert.deepEqual(readStoredColumns([{ key: "a", indicatorId: "gone.metric", params: {} }, { key: "b", indicatorId: "val.pe", params: {} }]).map((c) => c.key), ["b"]);
});

// ---------- P0-2: asOf="latest" 回退与滞后标注 + 同业共同交易日 ----------

test("asOf=latest falls back to symbol latest bar with stale flag, while explicit date keeps 7-day cutoff", () => {
  const b = bars(400); // iso(0) .. iso(399)
  const latestBarIso = iso(399);
  const spyLatest = iso(410); // 标的比 SPY 滞后 11 天
  const today = iso(411);
  const latestPit = {
    symbol: "DHI",
    quarters: [{}],
    latestQuarter: {},
    close: 499,
    closeDate: latestBarIso,
    sharesCurrent: 1_000_000,
    sharesBasis: "outstanding",
    sharesAnomaly: null,
    marketCap: 499_000_000,
  } as unknown as PitEquityRow;

  const m = createMarketResolver(
    { bars: b, splits: [], pitByDate: new Map([[LATEST_PIT_KEY, latestPit]]), isFund: false },
    { today, benchmark: null, benchmarkLatestDate: spyLatest },
  );

  // latest 模式：回退到标的最近有效收盘日，不返回 noPrice，并标 stale=true
  const closeLatest = m.priceCell("close", { asOf: { kind: "latest" }, adjust: "forward" });
  assert.equal(closeLatest.s, "ok");
  assert.equal(closeLatest.p, latestBarIso);
  assert.equal(closeLatest.stale, true);

  const mcapLatest = m.valuation("marketCap", { asOf: { kind: "latest" } });
  assert.equal(mcapLatest.s, "ok");
  assert.equal(mcapLatest.p, latestBarIso);
  assert.equal(mcapLatest.stale, true);
  assert.equal(mcapLatest.v, 499_000_000);

  const trendLatest = m.trend("ret1m", { asOf: { kind: "latest" } });
  assert.equal(trendLatest.s, "ok");
  assert.equal(trendLatest.p, latestBarIso);
  assert.equal(trendLatest.stale, true);

  const techLatest = m.technical("sma20", { asOf: { kind: "latest" } });
  assert.equal(techLatest.s, "ok");
  assert.equal(techLatest.p, latestBarIso);
  assert.equal(techLatest.stale, true);

  // 显式指定日期：仍严格保留 7 天新鲜度拦截
  const closeExplicit = m.priceCell("close", { asOf: { kind: "date", date: today } });
  assert.equal(closeExplicit.s, "noPrice");

  // 若标的与 SPY 同步（不滞后）：不标 stale
  const freshResolver = createMarketResolver(
    { bars: b, splits: [], pitByDate: new Map([[LATEST_PIT_KEY, latestPit]]), isFund: false },
    { today: latestBarIso, benchmark: null, benchmarkLatestDate: latestBarIso },
  );
  const freshClose = freshResolver.priceCell("close", { asOf: { kind: "latest" } });
  assert.equal(freshClose.s, "ok");
  assert.equal(freshClose.stale, undefined);
});

test("planMarketData tracks latest PIT and latest bars separately from explicit pitDates", () => {
  const plan = planMarketData([
    { key: "a", indicatorId: "val.marketCap", params: { asOf: { kind: "latest" } } },
    { key: "b", indicatorId: "val.pe", params: { asOf: { kind: "date", date: "2026-11-24" } } },
  ], "2026-12-09");
  assert.ok(plan);
  assert.equal(plan.needsLatestPit, true);
  assert.equal(plan.needsLatestBars, true);
  assert.deepEqual(plan.pitDates, ["2026-11-24"]);
});

test("resolvePeerReturnDates aligns to common trading end date when stock lags SPY", () => {
  const spyDates = ["2025-12-31", "2026-01-02", "2026-12-01", "2026-12-08"];
  const staleStock = new Map([
    ["2025-12-31", 100],
    ["2026-01-02", 101],
    ["2026-12-01", 115],
  ]);
  const aligned = resolvePeerReturnDates(spyDates, staleStock, "2026-01-01");
  assert.equal(aligned.baselineDate, "2025-12-31");
  assert.equal(aligned.lastTradingDate, "2026-12-01");
  assert.deepEqual(aligned.dates, ["2025-12-31", "2026-12-01"]);
  assert.ok(aligned.stalePriceNote?.includes("2026-12-01"));

  const freshStock = new Map([...staleStock, ["2026-12-08", 120]]);
  const fresh = resolvePeerReturnDates(spyDates, freshStock, "2026-01-01");
  assert.equal(fresh.lastTradingDate, "2026-12-08");
  assert.equal(fresh.stalePriceNote, null);
});

// ---------- 13F 机构持仓指标（PIT + 稀疏期门控） ----------

test("planMarketData schedules institutional dates and PIT shares only for ownershipPct", () => {
  const planHolder = planMarketData([
    { key: "a", indicatorId: "inst.holderCount", params: { asOf: { kind: "date", date: "2026-09-01" } } },
  ], "2026-12-14");
  assert.ok(planHolder);
  assert.deepEqual(planHolder.institutionalDates, ["2026-09-01"]);
  assert.equal(planHolder.pitDates.length, 0);
  assert.equal(planHolder.needsLatestPit, false);

  const planPct = planMarketData([
    { key: "a", indicatorId: "inst.ownershipPct", params: { asOf: { kind: "latest" } } },
    { key: "b", indicatorId: "inst.ownershipPct", params: { asOf: { kind: "date", date: "2026-09-01" } } },
  ], "2026-12-14");
  assert.ok(planPct);
  assert.equal(planPct.needsLatestPit, true);
  assert.deepEqual(planPct.pitDates, ["2026-09-01"]);
  assert.deepEqual(planPct.institutionalDates.sort(), ["2026-09-01", "2026-12-14"]);
});

test("institutional resolver respects PIT visibility, adequate period gating, and ETF ownershipPct", () => {
  const periods = [
    {
      periodEndIso: "2026-03-31",
      visibilityIso: "2026-05-20",
      totalShares: 1_000_000,
      totalValue: 200_000_000,
      holderCount: 120,
      hhi: 0.08,
    },
    {
      periodEndIso: "2026-06-30",
      visibilityIso: "2026-08-19",
      totalShares: 1_100_000,
      totalValue: 250_000_000,
      holderCount: 135,
      hhi: 0.075,
    },
    {
      periodEndIso: "2026-09-30",
      visibilityIso: "2026-11-19",
      totalShares: 150_000, // 模拟稀疏早鸟期
      totalValue: 35_000_000,
      holderCount: 4,
      hhi: 0.52,
    },
  ];
  const pit = { quarters: [{}], sharesCurrent: 2_000_000 } as unknown as PitEquityRow;
  const adequate = new Set(["2026-03-31", "2026-06-30"]);

  const stock = createMarketResolver(
    {
      bars: [],
      splits: [],
      pitByDate: new Map([[LATEST_PIT_KEY, pit], ["2026-09-01", pit]]),
      isFund: false,
      institutionalPeriods: periods,
    },
    { today: "2026-12-14", benchmark: null, adequate13fPeriods: adequate },
  );

  // 2026-09-01 时最新可见期是 2026-06-30（充分期）
  const pct = stock.institutional("ownershipPct", { asOf: { kind: "date", date: "2026-09-01" } });
  assert.equal(pct.s, "ok");
  assert.equal(pct.p, "2026-06-30");
  assert.ok(Math.abs((pct.v as number) - 0.55) < 1e-12);

  const qoq = stock.institutional("ownershipChgQoQ", { asOf: { kind: "date", date: "2026-09-01" } });
  assert.equal(qoq.s, "ok");
  assert.ok(Math.abs((qoq.v as number) - 0.1) < 1e-12);

  assert.equal(stock.institutional("holderCount", { asOf: { kind: "date", date: "2026-09-01" } }).v, 135);
  assert.equal(stock.institutional("hhi", { asOf: { kind: "date", date: "2026-09-01" } }).v, 0.075);
  assert.equal(stock.institutional("totalValue", { asOf: { kind: "date", date: "2026-09-01" } }).v, 250_000_000);

  // 2026-12-14 asOf="latest" 自动回退跳过末尾稀疏早鸟期（2026-09-30），返回最近充分期 2026-06-30
  const latestHolder = stock.institutional("holderCount", { asOf: { kind: "latest" } });
  assert.equal(latestHolder.s, "ok");
  assert.equal(latestHolder.p, "2026-06-30");
  assert.equal(latestHolder.v, 135);

  // 显式指定历史日期 2026-12-14（PIT 语义）则严格命中稀疏期 2026-09-30 → 返回 noValue，不输出有偏值
  assert.equal(stock.institutional("holderCount", { asOf: { kind: "date", date: "2026-12-14" } }).s, "noValue");
  assert.equal(stock.institutional("totalValue", { asOf: { kind: "date", date: "2026-12-14" } }).s, "noValue");

  // 2026-05-01 尚无任何可见期 → noValue
  assert.equal(stock.institutional("holderCount", { asOf: { kind: "date", date: "2026-05-01" } }).s, "noValue");

  // ETF：ownershipPct 为 notApplicable，但 holderCount / totalValue 正常可用
  const etf = createMarketResolver(
    { bars: [], splits: [], pitByDate: new Map(), isFund: true, institutionalPeriods: periods },
    { today: "2026-09-01", benchmark: null, adequate13fPeriods: adequate },
  );
  assert.equal(etf.institutional("ownershipPct", { asOf: { kind: "latest" } }).s, "notApplicable");
  assert.equal(etf.institutional("holderCount", { asOf: { kind: "latest" } }).v, 135);
});

test("valuation: evToSales and pToFfo follow PIT EV, 4-quarter continuity, and staleness guards", () => {
  const makeQuarter = (period: string, fiscalDate: string, extra?: Partial<PitEquityRow["quarters"][number]>) => ({
    period,
    fiscalDate,
    firstReportedAt: fiscalDate,
    revenue: 250_000_000,
    netIncome: 40_000_000,
    eps: 0.4,
    ocf: 70_000_000,
    capex: 10_000_000,
    dividendsPaid: 20_000_000,
    buybackPaid: 0,
    totalAssets: 2_000_000_000,
    totalLiabilities: 1_000_000_000,
    equity: 1_000_000_000,
    longTermDebt: 600_000_000,
    cash: 100_000_000,
    sharesOutstanding: 100_000_000,
    grossMargin: 0.6,
    opMargin: 0.25,
    revenueYoY: 0.12,
    epsYoY: 0.15,
    lines: { depreciationAmortization: 30_000_000, investmentGains: 5_000_000 },
    sharesAnomaly: null,
    ...extra,
  });
  const quarters = [
    makeQuarter("2025Q3", "2025-09-30"),
    makeQuarter("2025Q4", "2025-12-31"),
    makeQuarter("2026Q1", "2026-03-31"),
    makeQuarter("2026Q2", "2026-06-30"),
  ];
  // marketCap = 2.5B, longTermDebt = 0.6B, cash = 0.1B → EV = 3.0B
  // TTM revenue = 4 × 250M = 1.0B → EV/Sales = 3.0x
  // Single quarter FFO = 40M + 30M - 5M = 65M → TTM FFO = 260M → P/FFO = 2500M / 260M
  const pit: PitEquityRow = {
    symbol: "PLD",
    quarters,
    latestQuarter: quarters[3]!,
    close: 25,
    closeDate: "2026-08-15",
    sharesCurrent: 100_000_000,
    sharesBasis: "outstanding",
    sharesAnomaly: null,
    marketCap: 2_500_000_000,
  };
  const resolver = createMarketResolver(
    { bars: [], splits: [], pitByDate: new Map([["2026-08-15", pit]]), isFund: false },
    { today: "2026-08-15", benchmark: null },
  );
  const evSales = resolver.valuation("evToSales", { asOf: { kind: "date", date: "2026-08-15" } });
  assert.equal(evSales.s, "ok");
  assert.ok(Math.abs((evSales.v as number) - 3.0) < 1e-12);

  const pFfo = resolver.valuation("pToFfo", { asOf: { kind: "date", date: "2026-08-15" } });
  assert.equal(pFfo.s, "ok");
  assert.ok(Math.abs((pFfo.v as number) - 2_500_000_000 / 260_000_000) < 1e-12);

  // 缺折旧摊销时不出 FFO，避免退化成 PE
  const noDaQuarters = quarters.map((q) => ({ ...q, lines: {} }));
  const noDaPit: PitEquityRow = { ...pit, quarters: noDaQuarters, latestQuarter: noDaQuarters[3]! };
  const noDaResolver = createMarketResolver(
    { bars: [], splits: [], pitByDate: new Map([["2026-08-15", noDaPit]]), isFund: false },
    { today: "2026-08-15", benchmark: null },
  );
  assert.equal(noDaResolver.valuation("pToFfo", { asOf: { kind: "date", date: "2026-08-15" } }).s, "noValue");
});

test("createSingleFlight deduplicates concurrent calls per key and clears after resolve or reject", async () => {
  const sf = createSingleFlight<number>();
  let calls = 0;
  let release!: (v: number) => void;
  const loader = () => {
    calls++;
    return new Promise<number>((resolve) => {
      release = resolve;
    });
  };
  const p1 = sf.run("k1", loader);
  const p2 = sf.run("k1", loader);
  assert.equal(calls, 1);
  assert.equal(sf.size(), 1);
  release(42);
  assert.deepEqual(await Promise.all([p1, p2]), [42, 42]);
  assert.equal(sf.size(), 0);

  // Rejection clears in-flight so subsequent retries execute cleanly
  let attempts = 0;
  await assert.rejects(
    sf.run("k2", async () => {
      attempts++;
      throw new Error("boom");
    }),
    /boom/,
  );
  assert.equal(sf.size(), 0);
  const retryVal = await sf.run("k2", async () => {
    attempts++;
    return 7;
  });
  assert.equal(retryVal, 7);
  assert.equal(attempts, 2);
});

test("viewerFromAccessUser maps admin, pro, free and guest accurately without DB calls", () => {
  const future = new Date(Date.now() + 86_400_000);
  const past = new Date(Date.now() - 86_400_000);
  assert.deepEqual(
    viewerFromAccessUser({ role: "admin", plan: "free", planExpiresAt: null, trialEndsAt: null }),
    { role: "admin", hasProAccess: true, trialEnded: false },
  );
  assert.deepEqual(
    viewerFromAccessUser({ role: "user", plan: "pro", planExpiresAt: future, trialEndsAt: past }),
    { role: "user", hasProAccess: true, trialEnded: true },
  );
  assert.deepEqual(
    viewerFromAccessUser({ role: "user", plan: "free", planExpiresAt: null, trialEndsAt: past }),
    { role: "user", hasProAccess: false, trialEnded: true },
  );
  assert.deepEqual(
    viewerFromAccessUser(null, true),
    { role: null, hasProAccess: false, guestTrialExpired: true },
  );
});

