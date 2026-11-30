import assert from "node:assert/strict";
import test from "node:test";
import { valueAuditedAnnualAds } from "./issuerValuationHistory";

test("annual ADS valuation uses the listed share basis and only published annual filings", () => {
  const bars = ["2025-06-16", "2025-06-17", "2025-06-18", "2025-06-19", "2025-06-20"].map(date => ({ date, close: 150 }));
  const rates = [{ date: "2025-06-17", localPerUsd: 140 }, { date: "2025-06-21", localPerUsd: 160 }];
  const filings = [
    { fiscalDate: "2025-03-31", filed: "2025-06-17", eps: 300, book: 2500 },
    { fiscalDate: "2026-03-31", filed: "2026-06-17", eps: 400, book: 2700 },
  ];
  const history = valueAuditedAnnualAds(bars, rates, filings, 10);
  assert.equal(history.points.length, 1);
  assert.equal(history.peCurrent, 7);
  assert.equal(history.pbCurrent, 0.84);
});

test("annual ADS valuation with stale FX leaves the current multiples empty", () => {
  const history = valueAuditedAnnualAds(
    [{ date: "2025-06-30", close: 150 }],
    [{ date: "2025-06-22", localPerUsd: 140 }],
    [{ fiscalDate: "2025-03-31", filed: "2025-06-17", eps: 300, book: 2500 }],
    10,
  );
  assert.equal(history.peCurrent, null);
  assert.equal(history.pbCurrent, null);
});
