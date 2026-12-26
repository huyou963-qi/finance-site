import assert from "node:assert/strict";
import { test } from "node:test";
import { newStockChart, parseStockChartBoard, stockChartFrequencies } from "./chartConfig";
import { stockChartOption, stockChartValue } from "./chartOption";
import {
  applySeriesTransform,
  canCacheStockChartPerSymbol,
  categoriesEqual,
  chartMetricPlan,
  chartWindow,
  indexChartSeriesBySymbol,
  mergeCachedStockChartResult,
  readStockChartQuery,
  rebaseChartPrices,
  resolvedChartSeries,
  type StockChartSeries,
} from "./chartSeries";
import { parseTemplateInput } from "./templates";

test("matches financial and market cutoffs without confusing fiscal and calendar quarters", () => {
  const income = newStockChart("income", { indicatorId: "fs.revenue", basis: "ttm" });
  const fiscal = chartMetricPlan(income, income.primary, 1, "2026-12-07");
  assert.deepEqual(fiscal.categories, ["FY2025 Q4", "FY2026 Q1", "FY2026 Q2", "FY2026 Q3"]);
  assert.equal(fiscal.columns[0]?.params.basis, "ttm");
  const price = newStockChart("price", { indicatorId: "px.close", adjust: "none" });
  const annual = chartMetricPlan({ ...income, frequency: "year" }, income.primary, 2, "2026-12-07");
  assert.deepEqual(annual.categories, ["FY2024", "FY2025"]);
  const calendar = chartMetricPlan({ ...price, frequency: "calendarQuarter" }, price.primary, 1, "2026-12-07");
  assert.deepEqual(calendar.categories, ["2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"]);
  assert.equal(calendar.columns[0]?.params.adjust, "none");
  assert.deepEqual(chartWindow("2024-02-29", 1), { from: "2023-03-01", to: "2024-02-29" });
});

test("price comparisons use the common trading point and leave absent coverage visibly missing", () => {
  const categories = ["2026-07-01", "2026-07-02", "2026-07-03", "2026-07-06"];
  const prices = [ [10, 20, 30, null], [null, 2, 4, 6], [null, null, null, null] ];
  const series: StockChartSeries[] = prices.map((values, i) => ({
    key: "p" + i, symbol: ["A", "B", "C"][i], indicatorId: "px.close", axis: "left", unit: "perShare",
    points: values.map((value) => ({ value, status: value == null ? "noPrice" : "ok" })),
  }));
  assert.equal(rebaseChartPrices(categories, series), "2026-07-02");
  assert.deepEqual(series.map((item) => item.points.map(({ value }) => value)), [
    [null, 100, 150, null], [null, 100, 200, 300], [null, null, null, null],
  ]);
  assert.equal(series[0]?.unit, "index");
});

test("chart templates preserve old formats and reject incompatible axes and text-only metrics", () => {
  const income = newStockChart("income", { indicatorId: "fs.revenue" });
  const board = { years: 2, charts: [{ ...income, secondary: { indicatorId: "fs.grossMargin" } }] };
  const old = parseTemplateInput({ name: "old", columns: [{ key: "c", indicatorId: "fs.revenue" }] });
  assert.equal(Object.hasOwn(old, "charts"), false);
  assert.deepEqual(parseTemplateInput({ name: "charts", columns: [], charts: board }).charts, board);
  assert.throws(() => parseStockChartBoard({ years: 2, charts: [{ ...income, secondary: { indicatorId: "val.pe" } }] }));
  assert.throws(() => parseStockChartBoard({ years: 2, charts: [newStockChart("text", { indicatorId: "sec.name" })] }));
  assert.ok(!stockChartFrequencies("val.pe").includes("day"));
  assert.throws(() => readStockChartQuery({ symbols: ["???", "AAPL"], chart: income, years: 2 }));
});

test("shared chart options retain actual fiscal dates, units and null gaps", () => {
  const chart = {
    ...newStockChart("income", { indicatorId: "fs.revenue" }),
    secondary: { indicatorId: "fs.grossMargin" }, colors: { AAPL: "#a02050" },
  };
  const rows = { generatedAt: "", ignored: [], rows: [{ symbol: "AAPL", name: "Apple", cells: {
    p0: { v: 120, s: "ok" as const, d: "2025-09-27" },
  } }] };
  const left = resolvedChartSeries(["AAPL", "AMD"], chart.primary, "left", [{ key: "p0", indicatorId: "fs.revenue", params: {} }], rows);
  const right = resolvedChartSeries(["AAPL"], chart.secondary, "right", [{ key: "p0", indicatorId: "fs.grossMargin", params: {} }], rows);
  const result = { categories: ["FY2025 Q4"], series: [...left, ...right], generatedAt: "" };
  assert.equal(result.series[0]?.points[0]?.actualDate, "2025-09-27");
  assert.equal(result.series[1]?.points[0]?.value, null);
  const option = stockChartOption(result, chart, ["AAPL", "AMD"]);
  assert.equal(Array.isArray(option.yAxis) ? option.yAxis.length : 0, 2);
  assert.equal(Array.isArray(option.series) ? option.series.length : 0, 3);
  const secondary = Array.isArray(option.series) ? option.series[2] : undefined;
  assert.equal(secondary?.type, "line");
  assert.equal(secondary.lineStyle?.color, "#a02050");
  assert.equal(secondary.showSymbol, true);
});

test("derived metric transforms pad lookback, guard non-positive bases, format pp and allow same-indicator dual axis", () => {
  const revYoy = newStockChart("rev_yoy", { indicatorId: "fs.revenue", transform: "yoy" });
  const plan = chartMetricPlan(revYoy, revYoy.primary, 1, "2026-12-07");
  assert.equal(plan.categories.length, 8);
  assert.equal(plan.trimLeading, 4);

  const rawRev: StockChartSeries[] = [{
    key: "left:NVDA", indicatorId: "fs.revenue", symbol: "NVDA", axis: "left", unit: "money",
    points: [100, -50, 200, 250, 150, 100, 300, 375].map((value) => ({ value, status: "ok" })),
  }];
  const yoy = applySeriesTransform(plan.categories, rawRev, "quarter", "yoy", plan.trimLeading);
  assert.equal(yoy.categories.length, 4);
  assert.equal(yoy.series[0]?.unit, "pct");
  assert.deepEqual(
    yoy.series[0]?.points.map((p) => (p.value == null ? null : Number(p.value.toFixed(2)))),
    [0.5, null, 0.5, 0.5],
  );

  const rawMargin: StockChartSeries[] = [{
    key: "left:NVDA", indicatorId: "fs.grossMargin", symbol: "NVDA", axis: "left", unit: "pct",
    points: [0.5, 0.55, 0.6, 0.65, 0.525, 0.57, 0.58, 0.7].map((value) => ({ value, status: "ok" })),
  }];
  const diff = applySeriesTransform(plan.categories, rawMargin, "quarter", "yoyDiff", plan.trimLeading);
  assert.equal(diff.series[0]?.unit, "pp");
  assert.equal(stockChartValue(diff.series[0]!.points[0]!, "pp"), "+2.50 pp");

  const board = parseStockChartBoard({
    years: 2,
    derivedMetrics: [{ id: "calc_1", sourceIndicatorId: "fs.revenue", transform: "yoy" }],
    charts: [{
      ...newStockChart("dual", { indicatorId: "fs.revenue" }),
      secondary: { indicatorId: "fs.revenue", transform: "yoy" },
    }],
  });
  assert.equal(board.derivedMetrics?.length, 1);
  assert.throws(() => parseStockChartBoard({
    years: 2,
    charts: [{
      ...newStockChart("dup", { indicatorId: "fs.revenue", transform: "yoy" }),
      secondary: { indicatorId: "fs.revenue", transform: "yoy" },
    }],
  }));
});

test("per-symbol chart caching excludes cross-symbol/day/snapshot modes and merges dual-axis order identically", () => {
  const pb = newStockChart("pb", { indicatorId: "val.pb" });
  assert.equal(canCacheStockChartPerSymbol(pb), true);
  assert.equal(canCacheStockChartPerSymbol({ ...pb, primary: { indicatorId: "val.pb", transform: "yoy" } }), true);
  assert.equal(canCacheStockChartPerSymbol({ ...pb, primary: { indicatorId: "val.pb", transform: "index100" } }), false);
  assert.equal(canCacheStockChartPerSymbol({ ...pb, secondary: { indicatorId: "val.dividendYield", transform: "index100" } }), false);
  assert.equal(canCacheStockChartPerSymbol({ ...pb, mode: "snapshot" }), false);
  assert.equal(canCacheStockChartPerSymbol({ ...pb, rebase: true }), false);
  assert.equal(canCacheStockChartPerSymbol({ ...newStockChart("px", { indicatorId: "px.close" }), frequency: "day", rebase: false }), false);

  assert.equal(categoriesEqual(["2025-01-31", "2025-02-28"], ["2025-01-31", "2025-02-28"]), true);
  assert.equal(categoriesEqual(["2025-01-31"], ["2025-01-31", "2025-02-28"]), false);

  const cats = ["2025-01-31", "2025-02-28"];
  const batch1 = {
    categories: cats,
    generatedAt: "t1",
    series: [
      { key: "left:JPM", symbol: "JPM", indicatorId: "val.pb", axis: "left" as const, unit: "multiple" as const, points: [{ value: 1.8, status: "ok" as const }, { value: 1.9, status: "ok" as const }] },
      { key: "left:BAC", symbol: "BAC", indicatorId: "val.pb", axis: "left" as const, unit: "multiple" as const, points: [{ value: 1.2, status: "ok" as const }, { value: 1.3, status: "ok" as const }] },
      { key: "right:JPM", symbol: "JPM", indicatorId: "val.dividendYield", axis: "right" as const, unit: "pct" as const, points: [{ value: 0.025, status: "ok" as const }, { value: 0.024, status: "ok" as const }] },
      { key: "right:BAC", symbol: "BAC", indicatorId: "val.dividendYield", axis: "right" as const, unit: "pct" as const, points: [{ value: 0.026, status: "ok" as const }, { value: 0.025, status: "ok" as const }] },
    ],
  };
  const cache = indexChartSeriesBySymbol(["JPM", "BAC", "NO_DATA"], batch1);
  assert.deepEqual(cache.get("NO_DATA"), []);

  const batch2 = {
    categories: cats,
    generatedAt: "t2",
    series: [
      { key: "left:C", symbol: "C", indicatorId: "val.pb", axis: "left" as const, unit: "multiple" as const, points: [{ value: 0.7, status: "ok" as const }, { value: 0.75, status: "ok" as const }] },
      { key: "right:C", symbol: "C", indicatorId: "val.dividendYield", axis: "right" as const, unit: "pct" as const, points: [{ value: 0.032, status: "ok" as const }, { value: 0.031, status: "ok" as const }] },
    ],
  };
  for (const [sym, list] of indexChartSeriesBySymbol(["C"], batch2)) cache.set(sym, list);

  // Drop BAC, add C: order must be all left (JPM, C) then all right (JPM, C)
  const merged = mergeCachedStockChartResult(cats, "t2", ["JPM", "C"], cache);
  assert.deepEqual(merged.series.map((s) => s.key), ["left:JPM", "left:C", "right:JPM", "right:C"]);
  assert.equal(merged.generatedAt, "t2");
});
