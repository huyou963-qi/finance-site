import assert from "node:assert/strict";
import { test } from "node:test";
import {
  findSyncedCategoryIndex,
  stockCategoryAnchorIso,
  stockCategoryDateSpan,
} from "./chartCrosshairSync";

const MONTHLY_8Y = (() => {
  const out: string[] = [];
  for (let y = 2018; y <= 2026; y++) {
    for (let m = 1; m <= 12; m++) {
      if (y === 2018 && m < 12) continue;
      if (y === 2026 && m > 11) continue;
      const d = new Date(Date.UTC(y, m, 0));
      out.push(d.toISOString().slice(0, 10));
    }
  }
  return out;
})();

const QUARTERLY_8Y = (() => {
  const out: string[] = ["FY2018 Q4"];
  for (let y = 2019; y <= 2026; y++) {
    for (let q = 1; q <= 4; q++) {
      if (y === 2026 && q > 3) break;
      out.push(`FY${y} Q${q}`);
    }
  }
  return out;
})();

test("quarterly FY2026 Q3 syncs to 2026-09-30 on an 8-year monthly chart (never by raw index)", () => {
  assert.equal(QUARTERLY_8Y.length, 32);
  assert.equal(MONTHLY_8Y.length, 96);
  const idx = findSyncedCategoryIndex(MONTHLY_8Y, "month", "FY2026 Q3", "quarter");
  assert.equal(MONTHLY_8Y[idx], "2026-09-30");

  const idxStart = findSyncedCategoryIndex(MONTHLY_8Y, "month", "FY2018 Q4", "quarter");
  assert.equal(MONTHLY_8Y[idxStart], "2018-12-31");

  const idxMid = findSyncedCategoryIndex(MONTHLY_8Y, "month", "FY2024 Q3", "quarter");
  assert.equal(MONTHLY_8Y[idxMid], "2024-09-30");
});

test("monthly dates inside a quarter map to the enclosing fiscal quarter and later months fall back to latest quarter", () => {
  assert.equal(
    QUARTERLY_8Y[findSyncedCategoryIndex(QUARTERLY_8Y, "quarter", "2026-07-31", "month")],
    "FY2026 Q3",
  );
  assert.equal(
    QUARTERLY_8Y[findSyncedCategoryIndex(QUARTERLY_8Y, "quarter", "2026-08-31", "month")],
    "FY2026 Q3",
  );
  assert.equal(
    QUARTERLY_8Y[findSyncedCategoryIndex(QUARTERLY_8Y, "quarter", "2026-09-30", "month")],
    "FY2026 Q3",
  );
  assert.equal(
    QUARTERLY_8Y[findSyncedCategoryIndex(QUARTERLY_8Y, "quarter", "2026-06-30", "month")],
    "FY2026 Q2",
  );
  // Months after FY2026 Q3 (before FY2026 Q4 exists) fall back to latest completed quarter.
  assert.equal(
    QUARTERLY_8Y[findSyncedCategoryIndex(QUARTERLY_8Y, "quarter", "2026-11-30", "month")],
    "FY2026 Q3",
  );
});

test("daily, weekly, calendarQuarter, and annual frequencies align across period boundaries", () => {
  const daily = ["2023-09-28", "2023-09-29", "2023-10-02"]; // 2023-09-30 was Saturday
  assert.equal(
    daily[findSyncedCategoryIndex(daily, "day", "FY2023 Q3", "quarter")],
    "2023-09-29",
  );

  const weekly = ["2026-08-07", "2026-08-14", "2026-08-21"];
  assert.equal(
    weekly[findSyncedCategoryIndex(weekly, "week", "2026-08-11", "day")],
    "2026-08-14",
  );

  const calQuarter = ["2026-03-31", "2026-06-30", "2026-09-30"];
  assert.equal(
    calQuarter[findSyncedCategoryIndex(calQuarter, "calendarQuarter", "2026-08-11", "day")],
    "2026-09-30",
  );
  assert.equal(
    calQuarter[findSyncedCategoryIndex(calQuarter, "calendarQuarter", "FY2026 Q3", "quarter")],
    "2026-09-30",
  );

  const annual = ["FY2023", "FY2024", "FY2025"];
  assert.equal(
    annual[findSyncedCategoryIndex(annual, "year", "2025-05-31", "month")],
    "FY2025",
  );
  assert.equal(
    QUARTERLY_8Y[findSyncedCategoryIndex(QUARTERLY_8Y, "quarter", "FY2025", "year")],
    "FY2025 Q4",
  );
  assert.equal(
    MONTHLY_8Y[findSyncedCategoryIndex(MONTHLY_8Y, "month", "FY2025", "year")],
    "2025-12-31",
  );
});

test("dates before a shorter chart's earliest period return -1 instead of clamping to the first point", () => {
  const shortMonthly = MONTHLY_8Y.slice(-24); // starts 2024-12-31
  assert.equal(findSyncedCategoryIndex(shortMonthly, "month", "FY2020 Q2", "quarter"), -1);
  assert.equal(findSyncedCategoryIndex(shortMonthly, "month", "2024-11-30", "month"), -1);
  assert.equal(shortMonthly[findSyncedCategoryIndex(shortMonthly, "month", "2024-12-15", "day")], "2024-12-31");
});

test("supports remote macro labels (YYYY-Qn, YYYY-MM, YYYY-MM-01, YYYY) and leap years", () => {
  assert.deepEqual(stockCategoryDateSpan("2024-02"), {
    startIso: "2024-02-01",
    endIso: "2024-02-29",
    anchorIso: "2024-02-29",
  });
  assert.equal(stockCategoryAnchorIso("2026-Q3"), "2026-09-30");
  assert.equal(stockCategoryAnchorIso("2025"), "2025-12-31");

  assert.equal(
    MONTHLY_8Y[findSyncedCategoryIndex(MONTHLY_8Y, "month", "2026-09-01")],
    "2026-09-30",
  );
  assert.equal(
    QUARTERLY_8Y[findSyncedCategoryIndex(QUARTERLY_8Y, "quarter", "2026-09-01")],
    "FY2026 Q3",
  );
  assert.equal(
    QUARTERLY_8Y[findSyncedCategoryIndex(QUARTERLY_8Y, "quarter", "2026-Q3")],
    "FY2026 Q3",
  );
  assert.equal(findSyncedCategoryIndex(["NVDA", "AVGO", "MU"], undefined, "FY2026 Q3"), -1);
});
