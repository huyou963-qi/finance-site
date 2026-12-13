import { strict as assert } from "node:assert";
import { test } from "node:test";
import { historicalQuarterRows, scaleAfterVersion, reconcileReportedYields } from "./historicalQuarterRows";
import type { Prisma } from "@prisma/client";

test("convert only post-filing splits into the price basis", () => {
  const exDate = new Date("2024-06-10");
  const events = [{ exDate, ratio: 10 }, { exDate: new Date("2025-06-01"), ratio: 0.5 }];
  assert.equal(scaleAfterVersion(new Date("2024-06-09"), events), 5);
  assert.equal(scaleAfterVersion(exDate, events), 0.5);
  assert.equal(scaleAfterVersion(new Date("2025-06-01"), events), 1);
});

test("replay requires a known open session for same-day admission", async () => {
  for (const [day, close] of [["2026-11-27", 780], ["2026-11-26", 0], ["2026-11-25", 960], ["2017-01-04", 0]] as const) {
    const db = { $queryRaw: async (_sql: TemplateStringsArray, ...params: unknown[]) => {
      assert.deepEqual(params.filter(x => typeof x === "number"), [close, close]);
      return [];
    }} as unknown as Prisma.TransactionClient;
    await historicalQuarterRows(db, ["APP"], day);
  }
});

test("reported yields use the same market cap and never pull missing new observations from later data", () => {
  const snapshot = { logMarketCap: 26, salesYield: 0.01747, bookYield: 0.4, turnover20d: 2 };
  const reported = { salesYield: 0.02183, earningsYield: -0.2 };
  const fresh = reconcileReportedYields(snapshot, reported, new Map());
  assert.deepEqual(fresh, { logMarketCap: 26, salesYield: 0.02183, earningsYield: -0.2, turnover20d: 2 });
  const prior = new Map([["salesYield", 0.02183], ["logMarketCap", 26]]);
  assert.equal(reconcileReportedYields(snapshot, reported, prior).salesYield, 0.02183);
  assert.equal(reconcileReportedYields(snapshot, { salesYield: 1.3 }, prior).salesYield, 0.02183);
});
