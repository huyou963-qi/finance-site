import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_SERIES_CALC_CONFIG,
  deriveSeries,
  inferVariantCalc,
  resolveSeriesCalcConfig,
  resampleSeries,
  applyUnitAdjust,
} from "@/lib/data/macroSeriesWorking";

describe("macroSeriesWorking", () => {
  it("infers yoy/mom variant calc for :: suffixes", () => {
    assert.deepEqual(inferVariantCalc("fred:CPIAUCSL::yoy"), {
      op: "yoy",
      frequency: "month",
    });
    assert.deepEqual(inferVariantCalc("fred:CPIAUCSL::mom"), {
      op: "pctChange",
      frequency: "month",
    });
    assert.equal(inferVariantCalc("fred:CPIAUCSL"), null);
  });

  it("prefers explicit calc over inferred variant", () => {
    const cfg = resolveSeriesCalcConfig("fred:X::yoy", {
      "fred:X::yoy": { op: "none", frequency: "keep", unit: "x100", resampleMethod: "avg" },
    });
    assert.equal(cfg.op, "none");
    assert.equal(cfg.unit, "x100");
    assert.equal(cfg.resampleMethod, "avg");
  });

  it("applies unit adjust and resamples to month end", () => {
    assert.equal(applyUnitAdjust(2, "x100"), 200);
    assert.equal(applyUnitAdjust(null, "x100"), null);
    const sampled = resampleSeries(
      ["2024-01-10", "2024-01-20", "2024-02-05"],
      [1, 2, 3],
      "month",
      "end",
    );
    assert.deepEqual(sampled.categories, ["2024-01-01", "2024-02-01"]);
    assert.deepEqual(sampled.data, [2, 3]);
  });

  it("derives aligned binary series", () => {
    const left = {
      key: "a",
      name: "A",
      categories: ["2024-01", "2024-02"],
      data: [10, 20],
    };
    const right = {
      key: "b",
      name: "B",
      categories: ["2024-01", "2024-03"],
      data: [1, 5],
    };
    const out = deriveSeries(left, right, "sub", "A-B", "calc:1");
    assert.deepEqual(out.categories, ["2024-01-01", "2024-02-01", "2024-03-01"]);
    assert.deepEqual(out.data, [9, null, null]);
    assert.equal(out.key, "calc:1");
    assert.equal(DEFAULT_SERIES_CALC_CONFIG.op, "none");
  });
});
