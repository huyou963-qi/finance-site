import assert from "node:assert/strict";
import test from "node:test";
import { macroSliceToSeasonalChartOption, seasonalDataYears } from "./seasonalAndPie";

const slice = {
  categories: ["1999-01-01", "2000-01-01", "2000-01-28", "2000-01-31", "2001-01-01", "2002-01-01", "2026-01-01"],
  series: [{ name: "sample", data: [null, 1, 2, null, 4, 8, 16] }],
};

test("seasonal charts use the selected history and exclude the end year from the mean", () => {
  assert.deepEqual(seasonalDataYears(slice.categories, slice.series[0].data), ["2000", "2001", "2002", "2026"]);
  const option = macroSliceToSeasonalChartOption(slice, 2, {
    yearRange: { start: "2000", end: "2002" },
  });
  assert.ok(Array.isArray(option?.series));
  assert.deepEqual(option.series.map((line) => line.name), ["2000年", "2001年", "2002年", "前2年均值"]);
  const january = option.series.map((line) => {
    assert.ok(Array.isArray(line.data));
    return line.data[0];
  });
  assert.deepEqual(january, [2, 4, 8, 3]);
});

test("a single year has no mean and an empty range never falls back to recent data", () => {
  const one = macroSliceToSeasonalChartOption(slice, 5, { yearRange: { start: "2001", end: "2001" } });
  assert.ok(Array.isArray(one?.series));
  assert.deepEqual(one.series.map((line) => line.name), ["2001年"]);
  assert.equal(macroSliceToSeasonalChartOption(slice, 5, { yearRange: { start: "2010", end: "2015" } }), null);
});

test("legacy count still works and explicit quarterly ranges can exceed 15 years", () => {
  const data = Array.from({ length: 20 }, (_, i) => i);
  const quarterly = { categories: data.map((i) => `${1990 + i}-Q1`), series: [{ name: "Q", data }] };
  const legacy = macroSliceToSeasonalChartOption(quarterly, 2);
  assert.ok(Array.isArray(legacy?.series));
  assert.deepEqual(legacy.series.map((line) => line.name), ["2008年", "2009年", "前1年均值"]);
  const fixed = macroSliceToSeasonalChartOption(quarterly, 2, { yearRange: { start: "1990", end: "2008" } });
  assert.ok(Array.isArray(fixed?.series));
  assert.equal(fixed.series.length, 20);
});
