import assert from "node:assert/strict";
import { test } from "node:test";
import { applyBatchPeriods, batchColumnCount, batchPeriodTargets, expandBatchPeriod } from "./batchPeriods";
import { parseColumns } from "./request";

const today = "2026-12-07";
const sample = parseColumns([
  { key: "name", indicatorId: "sec.name" },
  { key: "f1", indicatorId: "fs.revenue", groupId: "g", params: { period: { kind: "FQ", year: 2024, q: 3 }, scale: "b" } },
  { key: "f2", indicatorId: "fs.revenue", groupId: "g", params: { period: { kind: "FQ", year: 2024, q: 4 }, scale: "b" } },
  { key: "ttm", indicatorId: "fs.revenue", params: { period: { kind: "FQ", year: 2024, q: 4 }, basis: "ttm" } },
  { key: "pe", indicatorId: "val.pe" },
  { key: "rsi", indicatorId: "tech.rsi14", params: { adjust: "none" } },
  { key: "vol", indicatorId: "trend.vol60d" },
  { key: "insider", indicatorId: "insider.netShares" },
  { key: "return", indicatorId: "px.rangeReturn", params: { adjust: "none" } },
]);

test("a fiscal edit targets only selected template columns and expands an old multi-period group", () => {
  const targets = batchPeriodTargets(sample, "period", new Set(["f2", "name", "pe"]));
  assert.deepEqual(targets.map((target) => target.columns.map(({ key }) => key)), [["f1", "f2"]]);
  const periods = expandBatchPeriod({ mode: "period", from: { year: 2024, q: 3 }, to: { year: 2025, q: 2 } }, today);
  assert.deepEqual(periods.map(({ period }) => period), [
    { kind: "FQ", year: 2024, q: 3 }, { kind: "FQ", year: 2024, q: 4 },
    { kind: "FQ", year: 2025, q: 1 }, { kind: "FQ", year: 2025, q: 2 },
  ]);
  let seq = 0;
  const result = applyBatchPeriods(sample, targets, periods, () => `new${++seq}`);
  assert.deepEqual(result.slice(0, 6).map(({ key }) => key), ["name", "f1", "f2", "new1", "new2", "ttm"]);
  assert.ok(result.slice(1, 5).every(({ params }) => params.scale === "b" && params.basis === "single"));
  assert.equal(result[5], sample[3]);
  assert.deepEqual(parseColumns(result), result);
  assert.equal(batchPeriodTargets(result, "period").length, 2);
});

test("each snapshot mode creates calendar cutoffs without changing indicator input settings", () => {
  const ranges = [
    { frequency: "week", from: "2026-11-02", to: "2026-11-30", expected: ["2026-11-06", "2026-11-13", "2026-11-20", "2026-11-27"] },
    { frequency: "month", from: "2024-01-30", to: "2024-03-01", expected: ["2024-01-31", "2024-02-29"] },
    { frequency: "quarter", from: "2025-11-01", to: "2026-06-30", expected: ["2025-12-31", "2026-03-31", "2026-06-30"] },
  ] as const;
  const targets = batchPeriodTargets(sample, "asOf");
  assert.deepEqual(targets.map(({ columns }) => columns[0]!.key), ["pe", "rsi", "vol", "insider"]);
  for (const { expected, ...value } of ranges) {
    const periods = expandBatchPeriod({ mode: "asOf", value: { kind: "sample", ...value } }, today);
    assert.deepEqual(periods.map(({ asOf }) => asOf?.kind === "date" ? asOf.date : null), [...expected]);
    let seq = 0;
    const result = applyBatchPeriods(sample, targets, periods, () => `new${++seq}`);
    assert.ok(result.filter(({ indicatorId }) => indicatorId === "tech.rsi14").every(({ params }) => params.adjust === "none"));
    assert.equal(result.at(-1), sample.at(-1));
  }
  const range = expandBatchPeriod({ mode: "range", value: { kind: "preset", preset: "ytd" } }, today);
  const result = applyBatchPeriods(sample, batchPeriodTargets(sample, "range"), range, () => "changed-return");
  assert.deepEqual(result.at(-1)?.params, { range: { kind: "preset", preset: "ytd" }, adjust: "none" });
});

test("batch validation rejects empty periods, invalid boundaries and expansions over 50 columns", () => {
  assert.throws(() => expandBatchPeriod({ mode: "period", from: { year: 2025, q: 2 }, to: { year: 2025, q: 1 } }, today));
  assert.throws(() => expandBatchPeriod({
    mode: "asOf", value: { kind: "sample", frequency: "quarter", from: "2025-01-01", to: "2025-02-01" },
  }, today));
  assert.throws(() => expandBatchPeriod({ mode: "asOf", value: { kind: "date", date: "2025-02-29" } }, today));
  const periods = expandBatchPeriod({
    mode: "asOf", value: { kind: "sample", frequency: "week", from: "2025-01-01", to: "2025-12-31" },
  }, today);
  const targets = batchPeriodTargets(sample, "asOf");
  assert.equal(batchColumnCount(sample, targets, periods.length), 213);
  assert.throws(() => applyBatchPeriods(sample, targets, periods, () => { throw new Error("keys must not allocate"); }), /50/);
});
