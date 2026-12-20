import assert from "node:assert/strict";
import test from "node:test";
import { OWID_OIL_SERIES, findOwidOilSeriesByCode } from "./catalog";
import { parseOwidOilCsv } from "./parseCsv";

const SAMPLE_CSV = [
  "country,year,iso_code,oil_production,oil_consumption,oil_share_energy",
  "World,1965,OWID_WRL,18231.082,18011.457,41.23",
  "World,2024,OWID_WRL,52831.051,55292.082,31.65",
  "OPEC (EI),1965,,7991.169,,",
  "OPEC (EI),2024,,17949.852,,",
  "United States,1965,USA,4680.1,6414.477,42.0",
].join("\n");

test("catalog defines all 15 OWID oil production, consumption, and share series", () => {
  assert.equal(OWID_OIL_SERIES.length, 15);
  const codes = new Set(OWID_OIL_SERIES.map((s) => s.code));
  assert.equal(codes.size, 15);
});

test("parses World, OPEC (EI), and oil_share_energy cleanly from OWID CSV", () => {
  const worldProd = parseOwidOilCsv(SAMPLE_CSV, findOwidOilSeriesByCode("owid_oil_prod_world")!);
  assert.deepEqual(
    worldProd.points.map((p) => [p.obsDate.toISOString().slice(0, 10), p.value]),
    [
      ["1965-01-01", 18231.082],
      ["2024-01-01", 52831.051],
    ],
  );

  const opecProd = parseOwidOilCsv(SAMPLE_CSV, findOwidOilSeriesByCode("owid_oil_prod_opec")!);
  assert.deepEqual(
    opecProd.points.map((p) => [p.obsDate.toISOString().slice(0, 10), p.value]),
    [
      ["1965-01-01", 7991.169],
      ["2024-01-01", 17949.852],
    ],
  );

  const share = parseOwidOilCsv(SAMPLE_CSV, findOwidOilSeriesByCode("owid_oil_share_energy_world")!);
  assert.equal(share.points[1]!.value, 31.65);
});

test("fails loudly when target column disappears", () => {
  assert.throws(
    () => parseOwidOilCsv("country,year\nWorld,2024\n", findOwidOilSeriesByCode("owid_oil_prod_world")!),
    /缺少必需列/,
  );
});
