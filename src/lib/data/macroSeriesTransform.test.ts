import assert from "node:assert/strict";
import test from "node:test";
import { applyMacroSeriesOp } from "./macroSeriesTransform";

test("none returns a copy of values unchanged", () => {
  const input: (number | null)[] = [10, null, 20];
  const out = applyMacroSeriesOp(["2024-01-01", "2024-02-01", "2024-03-01"], input, "none");
  assert.deepEqual(out, [10, null, 20]);
  assert.notEqual(out, input);
});

test("diff computes period-over-period difference and respects nulls", () => {
  const categories = ["2024-01-01", "2024-02-01", "2024-03-01", "2024-04-01", "2024-05-01"];
  assert.deepEqual(
    applyMacroSeriesOp(categories, [100, 115, null, 120, 110], "diff"),
    [null, 15, null, null, -10],
  );
});

test("pctChange handles positive, negative, zero, and null bases", () => {
  const categories = ["2024-01-01", "2024-02-01", "2024-03-01", "2024-04-01", "2024-05-01"];
  assert.deepEqual(
    applyMacroSeriesOp(categories, [100, 120, 0, 50, -50], "pctChange"),
    [null, 20, -100, null, -200],
  );
  // Negative base uses |previous| so moving from -10 to -5 is +50%
  assert.deepEqual(
    applyMacroSeriesOp(["2024-01-01", "2024-02-01"], [-10, -5], "pctChange"),
    [null, 50],
  );
});

test("logReturn computes 100 * ln(v_t / v_{t-1}) and returns null for non-positive values", () => {
  const categories = ["2024-01-01", "2024-02-01", "2024-03-01", "2024-04-01"];
  const out = applyMacroSeriesOp(categories, [100, 100 * Math.E, 0, 10], "logReturn");
  assert.equal(out[0], null);
  assert.ok(Math.abs((out[1] ?? 0) - 100) < 1e-12);
  assert.equal(out[2], null);
  assert.equal(out[3], null);
});

test("cumsum accumulates finite values while preserving nulls", () => {
  const categories = ["2024-01-01", "2024-02-01", "2024-03-01", "2024-04-01"];
  assert.deepEqual(
    applyMacroSeriesOp(categories, [10, null, 20, -5], "cumsum"),
    [10, null, 30, 25],
  );
});

test("annual and quarterly YoY match the exact prior-year period", () => {
  assert.deepEqual(
    applyMacroSeriesOp(["2022", "2023", "2024"], [100, 120, 150], "yoy"),
    [null, 20, 25],
  );
  const categories = ["2024-Q1", "2024-Q2", "2024-Q4", "2025-Q1", "2025-Q2", "2025-Q4"];
  assert.deepEqual(applyMacroSeriesOp(categories, [100, 110, 120, 105, 121, 108], "yoy"), [null, null, null, 5, 10, -10]);
});

test("monthly YoY does not bridge a missing same-month observation", () => {
  const categories = ["2024-01-01", "2024-03-01", "2025-01-01", "2025-02-01", "2025-03-01"];
  assert.deepEqual(applyMacroSeriesOp(categories, [100, 120, 110, 115, 132], "yoy"), [null, null, 10, null, 10]);
});

test("leap-day YoY compares Feb 29 against Feb 28 of the prior year rather than Mar 1", () => {
  const categories = ["2023-02-28", "2023-03-01", "2024-02-29"];
  const out = applyMacroSeriesOp(categories, [100, 200, 110], "yoy");
  assert.deepEqual(out, [null, null, 10]);
});

test("weekly YoY matches nearest observation 52 weeks earlier within tolerance", () => {
  // Friday weekly observations (e.g. EIA SPR): 2025-12-19 -> 2026-12-18 (364 days = 52 weeks)
  const categories = ["2025-12-12", "2025-12-19", "2026-12-11", "2026-12-18"];
  const out = applyMacroSeriesOp(categories, [400, 500, 440, 550], "yoy");
  assert.deepEqual(out, [null, null, 10, 10]);
});

test("daily trading-day YoY falls back to nearest prior trading day when prior year date is a weekend", () => {
  // 2025-12-22 is Monday; 2024-12-22 was Sunday, so prior trading day is Friday 2024-12-20
  const categories = ["2024-12-20", "2025-12-22"];
  const out = applyMacroSeriesOp(categories, [200, 220], "yoy");
  assert.deepEqual(out, [null, 10]);
});
