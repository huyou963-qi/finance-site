import assert from "node:assert/strict";
import { test } from "node:test";
import { newStockChart, parseStockChartBoard, stockChartFrequencies } from "./chartConfig";
import { stockChartOption } from "./chartOption";
import { chartMetricPlan, chartWindow, readStockChartQuery, rebaseChartPrices, resolvedChartSeries, type StockChartSeries } from "./chartSeries";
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
