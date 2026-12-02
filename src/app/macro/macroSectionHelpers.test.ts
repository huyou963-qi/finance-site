import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyUnitAdjust,
  countryNameByCode,
  deriveSeries,
  estimateTableTextWidthUnits,
  inferFrequencyFromLabels,
  inferVariantCalc,
  mdsRangeTextFromMetadata,
  parseDateLabelToUtcMs,
  resampleSeries,
  resolveSeriesCalcConfig,
  seriesRange,
  tableColumnWidthPx,
} from "./macroSectionHelpers";

describe("macroSectionHelpers", () => {
  it("parses date labels and infers frequency accurately", () => {
    assert.equal(parseDateLabelToUtcMs("2025"), Date.UTC(2025, 0, 1));
    assert.equal(parseDateLabelToUtcMs("2025-03"), Date.UTC(2025, 2, 1));
    assert.equal(parseDateLabelToUtcMs("2025-03-15"), Date.UTC(2025, 2, 15));
    assert.equal(parseDateLabelToUtcMs("invalid"), null);

    assert.equal(inferFrequencyFromLabels(["2025-01-01", "2025-01-02", "2025-01-03"]), "日");
    assert.equal(inferFrequencyFromLabels(["2025-01-01", "2025-01-08", "2025-01-15"]), "周");
    assert.equal(inferFrequencyFromLabels(["2025-01", "2025-02", "2025-03"]), "月");
    assert.equal(inferFrequencyFromLabels(["2025-01", "2025-04", "2025-07"]), "季度");
    assert.equal(inferFrequencyFromLabels(["2023", "2024", "2025"]), "年");
  });

  it("infers variant calc and honors explicit overrides", () => {
    assert.deepEqual(inferVariantCalc("fred:CPIAUCSL::yoy"), { op: "yoy", frequency: "month" });
    assert.deepEqual(inferVariantCalc("fred:CPIAUCSL::mom"), {
      op: "pctChange",
      frequency: "month",
    });
    assert.equal(inferVariantCalc("fred:CPIAUCSL"), null);

    const resolved = resolveSeriesCalcConfig("fred:CPIAUCSL::yoy", {
      "fred:CPIAUCSL::yoy": { op: "diff", frequency: "keep", unit: "keep", resampleMethod: "end" },
    });
    assert.equal(resolved.op, "diff");
    assert.equal(resolveSeriesCalcConfig("fred:CPIAUCSL::yoy", {}).op, "yoy");
  });

  it("resamples and derives aligned series cleanly", () => {
    const resampled = resampleSeries(
      ["2025-01-05", "2025-01-20", "2025-02-10"],
      [10, 20, 30],
      "month",
      "avg",
    );
    assert.deepEqual(resampled, { categories: ["2025-01-01", "2025-02-01"], data: [15, 30] });

    const spread = deriveSeries(
      { key: "a", name: "A", categories: ["2025-01", "2025-02"], data: [5, 6] },
      { key: "b", name: "B", categories: ["2025-01", "2025-03"], data: [2, 1] },
      "sub",
      "A-B",
      "calc:spread",
    );
    assert.deepEqual(spread.categories, ["2025-01-01", "2025-02-01", "2025-03-01"]);
    assert.deepEqual(spread.data, [3, null, null]);
  });

  it("formats metadata helpers, unit adjustments, and table widths", () => {
    assert.equal(applyUnitAdjust(2, "x100"), 200);
    assert.equal(applyUnitAdjust(200, "x0.01"), 2);
    assert.equal(applyUnitAdjust(null, "x100"), null);
    assert.equal(countryNameByCode("us"), "美国");
    assert.equal(seriesRange(["2024-01", "2024-02", "2024-03"], [null, 1, 2]), "2024-02 ~ 2024-03");
    assert.equal(
      mdsRangeTextFromMetadata({ timeRange: { start: "2000-01", end: "2025-01" } }),
      "2000-01 ~ 2025-01",
    );
    assert.equal(estimateTableTextWidthUnits("中国US"), 6);
    assert.equal(tableColumnWidthPx(1), 72);
    assert.equal(tableColumnWidthPx(100), 360);
  });
});
