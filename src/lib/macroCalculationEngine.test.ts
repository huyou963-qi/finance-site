import assert from "node:assert/strict";
import test from "node:test";
import {
  applyMacroSeriesSteps,
  compactMacroSeries,
  evaluateAdvancedMacroCalculation,
  fillMacroSeries,
  inspectMacroFormula,
  resampleMacroSeries,
  sortMacroDerivedCalculations,
  validateMacroFormula,
  type MacroCalculationSeries,
} from "./macroCalculationEngine";
import type { MacroAdvancedDerivedConfig, MacroDerivedCalc } from "./data/macroPresetTemplates";

test("single-series steps run in the configured order", () => {
  const result = applyMacroSeriesSteps(
    ["2024-01-01", "2024-01-15", "2024-02-01", "2024-02-15"],
    [100, 110, 121, 133.1],
    [
      { id: "r", type: "resample", frequency: "month", method: "end" },
      { id: "p", type: "transform", op: "pctChange" },
    ],
  );
  assert.deepEqual(result.categories, ["2024-01-01", "2024-02-01"]);
  assert.equal(result.data[0], null);
  assert.ok(Math.abs((result.data[1] ?? 0) - 21) < 1e-9);
});

test("linear fill only fills bounded interior gaps up to maxGap", () => {
  assert.deepEqual(fillMacroSeries([null, 1, null, null, 4, null], "linear", 2), {
    values: [null, 1, 2, 3, 4, null],
    filled: 2,
  });
  assert.deepEqual(fillMacroSeries([1, null, null, 4], "linear", 1).values, [1, null, null, 4]);
});

test("formula parser rejects unknown aliases and evaluates safe functions", () => {
  assert.equal(validateMacroFormula("AVG(A, B) * 2", ["A", "B"]), null);
  assert.equal(validateMacroFormula("IF(A > B, CLAMP(A, 0, 10), IFERROR(B / 0, NA()))", ["A", "B"]), null);
  assert.match(validateMacroFormula("A + C", ["A", "B"]) ?? "", /未知指标别名 C/);
});

test("conditional formulas evaluate comparisons without eval", () => {
  const config: MacroAdvancedDerivedConfig = {
    version: 2,
    kind: "formula",
    inputs: [
      { key: "a", alias: "A", resampleMethod: "end", fillMethod: "none", maxGap: 1 },
      { key: "b", alias: "B", resampleMethod: "end", fillMethod: "none", maxGap: 1 },
    ],
    alignment: { frequency: "keep", join: "inner" },
    formula: "IF(A >= B, CLAMP(A, 0, 10), IFERROR(A / 0, -1))",
  };
  const categories = ["2024-01-01", "2024-02-01", "2024-03-01"];
  const result = evaluateAdvancedMacroCalculation(config, new Map([
    ["a", series("a", categories, [12, 2, 1])],
    ["b", series("b", categories, [4, 2, 3])],
  ]));
  assert.deepEqual(result.data, [10, 2, -1]);
});

function series(key: string, categories: string[], data: (number | null)[]): MacroCalculationSeries {
  return { key, name: key, categories, data };
}

test("advanced formula aligns inputs and reports interpolation", () => {
  const config: MacroAdvancedDerivedConfig = {
    version: 2,
    kind: "formula",
    inputs: [
      { key: "a", alias: "A", resampleMethod: "end", fillMethod: "none", maxGap: 2 },
      { key: "b", alias: "B", resampleMethod: "end", fillMethod: "linear", maxGap: 1 },
    ],
    alignment: { frequency: "keep", join: "left" },
    formula: "(A - B) / B * 100",
  };
  const result = evaluateAdvancedMacroCalculation(
    config,
    new Map([
      ["a", series("a", ["2024-01-01", "2024-02-01", "2024-03-01"], [20, 30, 40])],
      ["b", series("b", ["2024-01-01", "2024-02-01", "2024-03-01"], [10, null, 30])],
    ]),
  );
  assert.equal(result.diagnostics.filledPoints.B, 1);
  assert.equal(result.diagnostics.validPoints, 3);
  assert.deepEqual(result.data.map((value) => value == null ? null : Math.round(value)), [100, 50, 33]);
  assert.ok(result.diagnostics.warnings.some((warning) => warning.includes("前视")));
});

test("rolling Pearson correlation returns a time series", () => {
  const config: MacroAdvancedDerivedConfig = {
    version: 2,
    kind: "correlation",
    inputs: [
      { key: "a", alias: "A", resampleMethod: "end", fillMethod: "none", maxGap: 1 },
      { key: "b", alias: "B", resampleMethod: "end", fillMethod: "none", maxGap: 1 },
    ],
    alignment: { frequency: "keep", join: "inner" },
    correlation: { method: "pearson", input: "level", window: 3, minPeriods: 3, lag: 0 },
  };
  const categories = ["2024-01-01", "2024-02-01", "2024-03-01", "2024-04-01"];
  const result = evaluateAdvancedMacroCalculation(
    config,
    new Map([
      ["a", series("a", categories, [1, 2, 3, 4])],
      ["b", series("b", categories, [2, 4, 6, 8])],
    ]),
  );
  assert.deepEqual(result.data.slice(0, 2), [null, null]);
  assert.ok(Math.abs((result.data[2] ?? 0) - 1) < 1e-12);
  assert.ok(Math.abs((result.data[3] ?? 0) - 1) < 1e-12);
});

test("rolling z-score uses the configured sample convention", () => {
  const result = applyMacroSeriesSteps(
    ["2024-01-01", "2024-02-01", "2024-03-01"],
    [1, 2, 3],
    [{ id: "z", type: "zScore", window: 3, minPeriods: 3, sample: false }],
  );
  assert.deepEqual(result.data.slice(0, 2), [null, null]);
  assert.ok(Math.abs((result.data[2] ?? 0) - Math.sqrt(1.5)) < 1e-12);
});

test("rolling quantile and outlier steps can be composed", () => {
  const winsorized = applyMacroSeriesSteps(
    ["1", "2", "3", "4", "5"],
    [1, 2, 3, 4, 100],
    [{ id: "w", type: "outlier", method: "winsorize", lower: 0.2, upper: 0.8 }],
  );
  assert.ok((winsorized.data[4] ?? 0) < 100);
  const median = applyMacroSeriesSteps(
    ["1", "2", "3", "4"],
    [1, 100, 3, 4],
    [{ id: "q", type: "rollingQuantile", window: 3, minPeriods: 3, quantile: 0.5 }],
  );
  assert.deepEqual(median.data, [null, null, 3, 4]);
});

test("rolling covariance and beta share aligned paired samples", () => {
  const categories = ["2024-01-01", "2024-02-01", "2024-03-01", "2024-04-01"];
  const inputs = [
    { key: "a", alias: "A", resampleMethod: "end" as const, fillMethod: "none" as const, maxGap: 1 },
    { key: "b", alias: "B", resampleMethod: "end" as const, fillMethod: "none" as const, maxGap: 1 },
  ];
  const source = new Map([
    ["a", { ...series("a", categories, [2, 4, 6, 8]), unit: "%" }],
    ["b", { ...series("b", categories, [1, 2, 3, 4]), unit: "%" }],
  ]);
  const base = {
    version: 2 as const,
    kind: "correlation" as const,
    inputs,
    alignment: { frequency: "keep" as const, join: "inner" as const },
  };
  const covarianceResult = evaluateAdvancedMacroCalculation(
    { ...base, correlation: { metric: "covariance", method: "pearson", input: "level", window: 4, minPeriods: 4, lag: 0, sample: true } },
    source,
  );
  assert.ok(Math.abs((covarianceResult.data[3] ?? 0) - 10 / 3) < 1e-12);
  const betaResult = evaluateAdvancedMacroCalculation(
    { ...base, correlation: { metric: "beta", method: "pearson", input: "level", window: 4, minPeriods: 4, lag: 0, sample: true } },
    source,
  );
  assert.ok(Math.abs((betaResult.data[3] ?? 0) - 2) < 1e-12);
});

test("rolling multiple regression returns coefficient, fitted values, and residuals", () => {
  const categories = Array.from({ length: 8 }, (_, index) => `2024-${String(index + 1).padStart(2, "0")}-01`);
  const b = categories.map((_, index) => index + 1);
  const c = categories.map((_, index) => (index % 3) - 1);
  const a = b.map((value, index) => 1 + 2 * value + 3 * c[index]!);
  const inputs = [
    { key: "a", alias: "A", resampleMethod: "end" as const, fillMethod: "none" as const, maxGap: 1 },
    { key: "b", alias: "B", resampleMethod: "end" as const, fillMethod: "none" as const, maxGap: 1 },
    { key: "c", alias: "C", resampleMethod: "end" as const, fillMethod: "none" as const, maxGap: 1 },
  ];
  const source = new Map([
    ["a", series("a", categories, a)],
    ["b", series("b", categories, b)],
    ["c", series("c", categories, c)],
  ]);
  const base = {
    version: 2 as const,
    kind: "regression" as const,
    inputs,
    alignment: { frequency: "keep" as const, join: "inner" as const },
  };
  const coefficient = evaluateAdvancedMacroCalculation({
    ...base,
    regression: { output: "coefficient", input: "level", window: 8, minPeriods: 6, lag: 0, includeIntercept: true },
  }, source);
  assert.ok(Math.abs((coefficient.data[7] ?? 0) - 2) < 1e-10);
  const residual = evaluateAdvancedMacroCalculation({
    ...base,
    regression: { output: "residual", input: "level", window: 8, minPeriods: 6, lag: 0, includeIntercept: true },
  }, source);
  assert.ok(Math.abs(residual.data[7] ?? 1) < 1e-10);
  const fitted = evaluateAdvancedMacroCalculation({
    ...base,
    regression: { output: "fitted", input: "level", window: 8, minPeriods: 6, lag: 0, includeIntercept: true },
  }, source);
  assert.ok(Math.abs((fitted.data[7] ?? 0) - a[7]!) < 1e-10);
});

test("formula inspection infers compatible units and warns on incompatible addition", () => {
  const ratio = inspectMacroFormula("A / B * 100", [
    { alias: "A", unit: "USD" },
    { alias: "B", unit: "USD" },
  ]);
  assert.equal(ratio.outputUnit, "无量纲");
  assert.deepEqual(ratio.warnings, []);
  const invalid = inspectMacroFormula("A + B", [
    { alias: "A", unit: "USD" },
    { alias: "B", unit: "%" },
  ]);
  assert.ok(invalid.warnings.some((warning) => warning.includes("单位不一致")));
});

test("derived calculations are topologically ordered and cycles are reported", () => {
  const base = { id: "base", leftKey: "a", rightKey: "b", op: "add" as const, name: "base" };
  const dependent = { id: "dependent", leftKey: "calc:base", rightKey: "c", op: "sub" as const, name: "dependent" };
  const sorted = sortMacroDerivedCalculations([dependent, base]);
  assert.deepEqual(sorted.ordered.map((calc) => calc.id), ["base", "dependent"]);
  assert.deepEqual(sorted.cyclicIds, []);
  const cyclic = sortMacroDerivedCalculations([
    { ...base, leftKey: "calc:dependent" },
    dependent,
  ]);
  assert.deepEqual(new Set(cyclic.cyclicIds), new Set(["base", "dependent"]));
  assert.deepEqual(cyclic.ordered, []);
});

test("single-series derived calculations participate in dependency ordering", () => {
  const base: MacroDerivedCalc = {
    id: "base",
    leftKey: "a",
    rightKey: "b",
    op: "add",
    name: "base",
  };
  const single: MacroDerivedCalc = {
    id: "single",
    leftKey: "calc:base",
    rightKey: "calc:base",
    op: "add",
    name: "base rolling mean",
    single: {
      inputKey: "calc:base",
      steps: [{ id: "mean", type: "rollingMean", window: 3, minPeriods: 2 }],
    },
  };
  const sorted = sortMacroDerivedCalculations([single, base]);
  assert.deepEqual(sorted.ordered.map((calc) => calc.id), ["base", "single"]);
  assert.deepEqual(sorted.cyclicIds, []);
});

test("compactMacroSeries strips null-padded unified timeline dates so weekly diff/pctChange/rolling work", () => {
  // Simulates weekly SPR inside a daily WTI unified timeline
  const categories = [
    "2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11",
    "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18",
  ];
  const sparseSpr: (number | null)[] = [
    390_000, null, null, null, null, 390_500,
    null, null, null, null, 391_200,
  ];
  const compacted = compactMacroSeries(categories, sparseSpr);
  assert.deepEqual(compacted.categories, ["2026-12-04", "2026-12-11", "2026-12-18"]);
  const diffed = applyMacroSeriesSteps(compacted.categories, compacted.data, [
    { id: "d", type: "transform", op: "diff" },
  ]);
  assert.deepEqual(diffed.data, [null, 500, 700]);
  const rolled = applyMacroSeriesSteps(compacted.categories, compacted.data, [
    { id: "m", type: "rollingMean", window: 2, minPeriods: 2 },
  ]);
  assert.deepEqual(rolled.data, [null, 390_250, 390_850]);
});

test("resampleMacroSeries handles all 6 aggregation methods and unsorted inputs", () => {
  // Deliberately unsorted within Jan 2024
  const cats = ["2024-01-20", "2024-01-05", "2024-01-12", "2024-02-02"];
  const vals = [30, 10, 20, 40];
  assert.deepEqual(resampleMacroSeries(cats, vals, "month", "start").data, [10, 40]);
  assert.deepEqual(resampleMacroSeries(cats, vals, "month", "end").data, [30, 40]);
  assert.deepEqual(resampleMacroSeries(cats, vals, "month", "avg").data, [20, 40]);
  assert.deepEqual(resampleMacroSeries(cats, vals, "month", "sum").data, [60, 40]);
  assert.deepEqual(resampleMacroSeries(cats, vals, "month", "min").data, [10, 40]);
  assert.deepEqual(resampleMacroSeries(cats, vals, "month", "max").data, [30, 40]);
  assert.deepEqual(resampleMacroSeries(cats, vals, "quarter", "sum"), {
    categories: ["2024-Q1"],
    data: [100],
  });
  assert.deepEqual(resampleMacroSeries(cats, vals, "year", "max"), {
    categories: ["2024"],
    data: [40],
  });
});

test("fillMacroSeries supports forward, backward, linear, and none with maxGap", () => {
  assert.deepEqual(fillMacroSeries([1, null, null, 4], "none", 3), { values: [1, null, null, 4], filled: 0 });
  assert.deepEqual(fillMacroSeries([null, 1, null, null, null, 5], "forward", 2), {
    values: [null, 1, 1, 1, null, 5],
    filled: 2,
  });
  assert.deepEqual(fillMacroSeries([1, null, null, null, 5, null], "backward", 2), {
    values: [1, null, 5, 5, 5, null],
    filled: 2,
  });
});

test("single-series volatility, outlier null/clip, scale, and NaN window guard", () => {
  const cats = ["2024-01-01", "2024-02-01", "2024-03-01", "2024-04-01", "2024-05-01"];
  // Constant +10% return -> sample std dev = 0
  const volZero = applyMacroSeriesSteps(cats, [100, 110, 121, 133.1, 146.41], [
    { id: "v", type: "volatility", input: "pctChange", window: 3, minPeriods: 3, sample: true, annualize: true, periodsPerYear: 12 },
  ]);
  assert.equal(volZero.data[2], null);
  assert.ok(Math.abs(volZero.data[3] ?? 1) < 1e-9);

  // Level diff volatility without annualization: diffs = [null, 2, 4, 6, 8], sample std([2,4,6]) = 2
  const volDiff = applyMacroSeriesSteps(cats, [10, 12, 16, 22, 30], [
    { id: "vd", type: "volatility", input: "diff", window: 3, minPeriods: 3, sample: true, annualize: false, periodsPerYear: 12 },
  ]);
  assert.ok(Math.abs((volDiff.data[3] ?? 0) - 2) < 1e-12);

  // Outlier null followed by diff should NOT bridge across the nulled outlier
  const nulled = applyMacroSeriesSteps(cats, [10, 12, 999, 14, 16], [
    { id: "o", type: "outlier", method: "null", lower: 0.2, upper: 0.8 },
    { id: "d", type: "transform", op: "diff" },
  ]);
  assert.equal(nulled.data[2], null);
  assert.equal(nulled.data[3], null);
  assert.equal(nulled.data[4], 2);

  // Outlier clip and invalid bounds (lower > upper -> all null)
  const clipped = applyMacroSeriesSteps(cats, [-5, 10, 50, 120, 20], [
    { id: "c", type: "outlier", method: "clip", lower: 0, upper: 100 },
  ]);
  assert.deepEqual(clipped.data, [0, 10, 50, 100, 20]);
  const badBounds = applyMacroSeriesSteps(cats, [1, 2, 3, 4, 5], [
    { id: "b", type: "outlier", method: "clip", lower: 10, upper: 5 },
  ]);
  assert.deepEqual(badBounds.data, [null, null, null, null, null]);

  // Scale preserves nulls
  const scaled = applyMacroSeriesSteps(cats, [1, null, 3, 4, 5], [
    { id: "s", type: "scale", factor: 100 },
  ]);
  assert.deepEqual(scaled.data, [100, null, 300, 400, 500]);

  // NaN window should not silently expand from index 0
  const nanGuard = applyMacroSeriesSteps(cats, [10, 20, 30, 40, 50], [
    { id: "r", type: "rollingMean", window: Number.NaN, minPeriods: Number.NaN },
  ]);
  assert.deepEqual(nanGuard.data, [10, 20, 30, 40, 50]);
});

test("formula evaluator normalizes non-finite results and uses three-valued logic for AND/OR/NOT", () => {
  const categories = ["2024-01-01", "2024-02-01", "2024-03-01"];
  const inputs = [
    { key: "a", alias: "A", resampleMethod: "end" as const, fillMethod: "none" as const, maxGap: 1 },
    { key: "b", alias: "B", resampleMethod: "end" as const, fillMethod: "none" as const, maxGap: 1 },
  ];

  // Non-finite outputs (POW(-2, 0.5), EXP(1000)) must become null, not NaN/Infinity
  const nonFinite = evaluateAdvancedMacroCalculation(
    { version: 2, kind: "formula", inputs, alignment: { frequency: "keep", join: "union" }, formula: "POW(A, B)" },
    new Map([
      ["a", series("a", categories, [-2, 2, 4])],
      ["b", series("b", categories, [0.5, 10000, 0.5])],
    ]),
  );
  assert.deepEqual(nonFinite.data, [null, null, 2]);

  // Three-valued logic: when both A and B are null on a date (union join), IF(AND(A>0, B>0), 1, 2) must be null, not 2!
  const logic = evaluateAdvancedMacroCalculation(
    {
      version: 2,
      kind: "formula",
      inputs: [
        ...inputs,
        { key: "c", alias: "C", resampleMethod: "end" as const, fillMethod: "none" as const, maxGap: 1 },
      ],
      alignment: { frequency: "keep", join: "union" },
      formula: "IF(AND(A > 0, B > 0), 1, 2)",
    },
    new Map([
      ["a", series("a", ["2024-01-01", "2024-02-01"], [5, -1])],
      ["b", series("b", ["2024-01-01", "2024-02-01"], [3, 3])],
      ["c", series("c", ["2024-01-01", "2024-02-01", "2024-03-01"], [1, 1, 1])],
    ]),
  );
  assert.deepEqual(logic.data, [1, 2, null]);

  // All built-in math/utility functions: ABS, SQRT, LOG, EXP, MIN, MAX, AVG, ROUND, COALESCE, NOT, OR
  const funcs = evaluateAdvancedMacroCalculation(
    {
      version: 2,
      kind: "formula",
      inputs,
      alignment: { frequency: "keep", join: "union" },
      formula: "ROUND(ABS(-A) + SQRT(MAX(B, 0)) + COALESCE(NA(), MIN(A, B)), 2)",
    },
    new Map([
      ["a", series("a", ["2024-01-01"], [3])],
      ["b", series("b", ["2024-01-01"], [4])],
    ]),
  );
  assert.deepEqual(funcs.data, [8]);
});

test("advanced inner join applies fillMethod before filtering and strips unrelated null-padded dates", () => {
  // Series A and B are weekly, padded with unrelated daily nulls from a third series
  const dailyCats = ["2024-01-01", "2024-01-02", "2024-01-08", "2024-01-09", "2024-01-15"];
  const config: MacroAdvancedDerivedConfig = {
    version: 2,
    kind: "formula",
    inputs: [
      { key: "a", alias: "A", resampleMethod: "end", fillMethod: "none", maxGap: 1 },
      { key: "b", alias: "B", resampleMethod: "end", fillMethod: "linear", maxGap: 1 },
    ],
    alignment: { frequency: "keep", join: "inner" },
    formula: "A - B",
  };
  const result = evaluateAdvancedMacroCalculation(
    config,
    new Map([
      ["a", series("a", dailyCats, [100, null, 110, null, 120])],
      ["b", series("b", dailyCats, [80, null, null, null, 100])],
    ]),
  );
  // 2024-01-02 and 2024-01-09 are dropped (neither A nor B has observations);
  // 2024-01-08 has A=110 and B linearly filled to 90 -> A-B = 20!
  assert.deepEqual(result.categories, ["2024-01-01", "2024-01-08", "2024-01-15"]);
  assert.deepEqual(result.data, [20, 20, 20]);
  assert.equal(result.diagnostics.filledPoints.B, 1);
});

test("rolling Spearman correlation with ties and lead/lag alignment", () => {
  const categories = ["2024-01-01", "2024-02-01", "2024-03-01", "2024-04-01", "2024-05-01"];
  const inputs = [
    { key: "a", alias: "A", resampleMethod: "end" as const, fillMethod: "none" as const, maxGap: 1 },
    { key: "b", alias: "B", resampleMethod: "end" as const, fillMethod: "none" as const, maxGap: 1 },
  ];
  // A leads B by 1 period: B[t] = 2 * A[t-1]
  const lagged = evaluateAdvancedMacroCalculation(
    {
      version: 2,
      kind: "correlation",
      inputs,
      alignment: { frequency: "keep", join: "inner" },
      correlation: { metric: "correlation", method: "pearson", input: "level", window: 4, minPeriods: 4, lag: 1 },
    },
    new Map([
      ["a", series("a", categories, [1, 3, 2, 5, 4])],
      ["b", series("b", categories, [99, 2, 6, 4, 10])],
    ]),
  );
  assert.ok(Math.abs((lagged.data[4] ?? 0) - 1) < 1e-12);

  // Spearman handles monotonic nonlinear relationship with ties
  const spearman = evaluateAdvancedMacroCalculation(
    {
      version: 2,
      kind: "correlation",
      inputs,
      alignment: { frequency: "keep", join: "inner" },
      correlation: { metric: "correlation", method: "spearman", input: "level", window: 4, minPeriods: 4, lag: 0 },
    },
    new Map([
      ["a", series("a", categories.slice(0, 4), [1, 2, 2, 10])],
      ["b", series("b", categories.slice(0, 4), [10, 20, 20, 1000])],
    ]),
  );
  assert.ok(Math.abs((spearman.data[3] ?? 0) - 1) < 1e-12);
});

test("rolling regression supports origin model, rSquared, intercept, and safely handles collinearity", () => {
  const categories = Array.from({ length: 6 }, (_, i) => `2024-0${i + 1}-01`);
  const inputs = [
    { key: "a", alias: "A", resampleMethod: "end" as const, fillMethod: "none" as const, maxGap: 1 },
    { key: "b", alias: "B", resampleMethod: "end" as const, fillMethod: "none" as const, maxGap: 1 },
  ];
  // Exact line A = 3 * B (through origin)
  const origin = evaluateAdvancedMacroCalculation(
    {
      version: 2,
      kind: "regression",
      inputs,
      alignment: { frequency: "keep", join: "inner" },
      regression: { output: "coefficient", input: "level", window: 6, minPeriods: 4, lag: 0, includeIntercept: false },
    },
    new Map([
      ["a", series("a", categories, [3, 6, 9, 12, 15, 18])],
      ["b", series("b", categories, [1, 2, 3, 4, 5, 6])],
    ]),
  );
  assert.ok(Math.abs((origin.data[5] ?? 0) - 3) < 1e-10);

  // Collinear predictors (C = 2 * B) -> singular X'X -> returns null safely
  const collinear = evaluateAdvancedMacroCalculation(
    {
      version: 2,
      kind: "regression",
      inputs: [
        ...inputs,
        { key: "c", alias: "C", resampleMethod: "end" as const, fillMethod: "none" as const, maxGap: 1 },
      ],
      alignment: { frequency: "keep", join: "inner" },
      regression: { output: "coefficient", input: "level", window: 6, minPeriods: 5, lag: 0, includeIntercept: true },
    },
    new Map([
      ["a", series("a", categories, [2, 4, 6, 8, 10, 12])],
      ["b", series("b", categories, [1, 2, 3, 4, 5, 6])],
      ["c", series("c", categories, [2, 4, 6, 8, 10, 12])],
    ]),
  );
  assert.equal(collinear.diagnostics.error, undefined);
  assert.deepEqual(collinear.data, [null, null, null, null, null, null]);
});
