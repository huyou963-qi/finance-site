import { test } from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import { parseZ1Csv, readFedZ1Archive } from "./fedZ1Adapter";
import { Z1_PRIVATE_CREDIT_SERIES } from "../usPrivateCreditCatalog";

test("Z.1 quarterly archive preserves stock, SAAR, growth precision, zeros and missing quarters", () => {
  const csv = [
    "date,FA154104005.Q,FG154104005.Q,LA154104005.Q,FA154104005.A",
    "1946,2,4,6,8",
    "2024:Q4,ND,NA,21100000,5",
    "2025:Q1,-14302,4.12345,0,6",
    "2025:Q2,274301,2.40588,21555617,7",
  ].join("\n");
  const archive = readFedZ1Archive(zipSync({ "csv/d3_t.csv": strToU8(csv) }));
  assert.deepEqual(archive.get("FA154104005"), { points: [
    { obsDate: new Date("2025-01-01"), value: -14302 }, { obsDate: new Date("2025-04-01"), value: 274301 },
  ], skippedInvalid: 1 });
  assert.equal(archive.get("FG154104005")?.points[0].value, 4.12345);
  assert.equal(archive.get("LA154104005")?.points[1].value, 0);
  assert.equal(new Set(Z1_PRIVATE_CREDIT_SERIES.map(row => row.id)).size, Z1_PRIVATE_CREDIT_SERIES.length);
});

test("Z.1 parser rejects malformed values and repeated quarters", () => {
  const ids = new Set(["FL764035005"]);
  assert.throws(() => parseZ1Csv("date,FL764035005.Q\n2026:Q1,7abc", ids), /数值无效/);
  assert.throws(() => parseZ1Csv("date,FL764035005.Q\n2026:Q1,7\n2026:Q1,7", ids), /日期无效或重复/);
});
