import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSecFundamentalVintages,
  listSecPeriodicFilings,
} from "./fundamentalVintages";

const facts = {
  entityName: "Vintage Test",
  facts: {
    "us-gaap": {
      Revenues: {
        units: {
          USD: [
            {
              start: "2023-01-01",
              end: "2023-03-31",
              val: 100,
              form: "10-Q",
              fp: "Q1",
              filed: "2023-05-01",
              accn: "0001-23-000001",
            },
            {
              start: "2023-01-01",
              end: "2023-03-31",
              val: 110,
              form: "10-Q/A",
              fp: "Q1",
              filed: "2023-06-01",
              accn: "0001-23-000002",
            },
          ],
        },
      },
    },
  },
};

test("listSecPeriodicFilings uses accession + filed date and ignores non-periodic facts", () => {
  assert.deepEqual(listSecPeriodicFilings(facts), [
    { accession: "0001-23-000001", form: "10-Q", filedAt: "2023-05-01" },
    { accession: "0001-23-000002", form: "10-Q/A", filedAt: "2023-06-01" },
  ]);
});

test("buildSecFundamentalVintages preserves the original and amended filing values", () => {
  const rows = buildSecFundamentalVintages(facts);
  const periodRows = rows.filter((row) => row.period === "2023Q1");
  assert.equal(periodRows.length, 2);
  assert.deepEqual(
    periodRows.map((row) => [row.accession, row.revenue, row.checkpoint]),
    [
      ["0001-23-000001", 100, true],
      ["0001-23-000002", 110, false],
    ],
  );
});

test("quarter replay admits supplemental cash flow only at its own filing", () => {
  const older = { ...facts.facts["us-gaap"].Revenues.units.USD[0]!, accn: "0000000001-23-000001" };
  const next = {
    ...older, accn: "0000000001-23-000002", filed: "2023-08-01", start: "2023-04-01", end: "2023-06-30", fp: "Q2",
  };
  const fixture = {
    cik: 1,
    facts: { "us-gaap": { Revenues: { units: { USD: [older, next] } } } },
    statementSupplement: [{
      ...next, cik: 1, statement: "CF", unit: "USD", coreg: "", segments: "", parenthetical: false,
      taxonomy: "us-gaap/2023", tag: "NetCashProvidedByUsedInOperatingActivities",
      label: "Net cash provided by operating activities", val: 42, sha256: "a".repeat(64),
      source: "https://www.sec.gov/files/dera/data/financial-statement-data-sets/2023q3.zip",
    }],
  };
  const rows = buildSecFundamentalVintages(fixture);
  assert.equal(rows.find(row => row.accession === older.accn)?.ocf, null);
  assert.ok(rows.every(row => row.period !== "2023Q2" || row.accession === next.accn));
  assert.equal(rows.find(row => row.period === "2023Q2")?.ocf, 42);
});
