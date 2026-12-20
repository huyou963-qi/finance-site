import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { findWbCmoCrudeByCode } from "./catalog";
import { parseWbCmoWorkbook } from "./parseWorkbook";

const AVG = findWbCmoCrudeByCode("wb_cmo_crude_avg")!;
const WTI = findWbCmoCrudeByCode("wb_cmo_crude_wti")!;

function sampleWorkbook(): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["World Bank Commodity Price Data (The Pink Sheet)"],
      ["monthly prices in nominal US dollars, 1960 to present"],
      [null],
      ["Updated on December 02, 2026"],
      [null, "Crude oil, average", "Crude oil, Brent", "Crude oil, Dubai", "Crude oil, WTI"],
      [null, "($/bbl)", "($/bbl)", "($/bbl)", "($/bbl)"],
      ["1960M01", 1.63000011444, 1.63, 1.63, "…"],
      ["1982M01", 33.4, 33.8, 32.9, 33.5],
      ["2026M11", 90.8, 95.3, 90.2, 86.9],
    ]),
    "Monthly Prices",
  );
  return wb;
}

test("parses WB CMO Pink Sheet monthly crude columns and skips ellipsis missing cells", () => {
  const avg = parseWbCmoWorkbook(sampleWorkbook(), AVG);
  assert.deepEqual(
    avg.points.map((p) => [p.obsDate.toISOString().slice(0, 10), p.value]),
    [
      ["1960-01-01", 1.63],
      ["1982-01-01", 33.4],
      ["2026-11-01", 90.8],
    ],
  );
  assert.equal(avg.skippedInvalid, 0);

  const wti = parseWbCmoWorkbook(sampleWorkbook(), WTI);
  assert.deepEqual(
    wti.points.map((p) => [p.obsDate.toISOString().slice(0, 10), p.value]),
    [
      ["1982-01-01", 33.5],
      ["2026-11-01", 86.9],
    ],
  );
  assert.equal(wti.skippedInvalid, 1);
});

test("fails loudly when unit row changes away from ($/bbl)", () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      [null, "Crude oil, average"],
      [null, "($/mt)"],
      ["1960M01", 10],
    ]),
    "Monthly Prices",
  );
  assert.throws(() => parseWbCmoWorkbook(wb, AVG), /单位/);
});
