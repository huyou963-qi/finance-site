import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { EIA_PETROLEUM_MONTHLY_SERIES } from "./catalog";
import { parseEiaMonthlyWorkbook } from "./parseWorkbook";

const SERIES = EIA_PETROLEUM_MONTHLY_SERIES[0]!;

function workbook(latestLabel = "2/1920"): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["Workbook Contents", null, null, null, null],
      ["Data 1", SERIES.name, 1, "Monthly", latestLabel],
    ]),
    "Contents",
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["Back to Contents", `Data 1: ${SERIES.name}`],
      ["Sourcekey", SERIES.sourceSeriesKey],
      ["Date", SERIES.name],
      [7320, 1097], // 1920-01-15
      [7351, 1128], // 1920-02-15
    ]),
    "Data 1",
  );
  return wb;
}

test("parses monthly EIA workbook and normalizes obsDate to month-start UTC", () => {
  const parsed = parseEiaMonthlyWorkbook(workbook(), SERIES);
  assert.deepEqual(
    parsed.points.map((p) => [p.obsDate.toISOString().slice(0, 10), p.value]),
    [
      ["1920-01-01", 1097],
      ["1920-02-01", 1128],
    ],
  );
  assert.equal(parsed.latestObsDate.toISOString().slice(0, 10), "1920-02-01");
});

test("fails loudly when Contents latest month disagrees with final row", () => {
  assert.throws(() => parseEiaMonthlyWorkbook(workbook("3/1920"), SERIES), /不一致/);
});
