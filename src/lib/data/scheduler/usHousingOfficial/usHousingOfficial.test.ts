import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deflateRawSync } from "node:zlib";
import * as XLSX from "xlsx";
import { resolveUsCatalogPlacement } from "@/lib/data/usCatalogTaxonomy";
import {
  RELEASE_PACKAGE_CATALOG,
  instrumentMatchesPackageMember,
} from "../releasePackageCatalog";
import { fredReleaseIdsForPackage } from "../fredReleaseCalendar/catalog";
import {
  FHFA_NMDB_PACKAGE_ID,
  FHFA_NMDB_SERIES,
  HUD_EHS_PACKAGE_ID,
  HUD_EHS_SERIES,
  NAHB_HMI_PACKAGE_ID,
  NAHB_HMI_SERIES,
  US_HOUSING_OFFICIAL_SERIES,
} from "./catalog";
import {
  extractFirstCsvFromZip,
  parseFhfaNmdbOutstandingCsv,
  parseNmdbQuarter,
} from "./fhfaNmdb";
import {
  parseHudHousingDemandWorkbook,
  selectHudHistoricalBackfillPoints,
} from "./hudExistingHomeSales";
import {
  discoverNahbHmiUrls,
  parseNahbTable2Composite,
  parseNahbTable3Components,
} from "./nahbHmi";

function buildSingleFileZip(fileName: string, content: string): Uint8Array {
  const data = Buffer.from(content, "utf8");
  const compressed = deflateRawSync(data);
  const nameBuf = Buffer.from(fileName, "utf8");

  const localHeader = Buffer.alloc(30 + nameBuf.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(8, 8); // deflate
  localHeader.writeUInt32LE(compressed.length, 18);
  localHeader.writeUInt32LE(data.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(localHeader, 30);

  const centralHeader = Buffer.alloc(46 + nameBuf.length);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt16LE(8, 10);
  centralHeader.writeUInt32LE(compressed.length, 20);
  centralHeader.writeUInt32LE(data.length, 24);
  centralHeader.writeUInt16LE(nameBuf.length, 28);
  centralHeader.writeUInt32LE(0, 42); // local header offset
  nameBuf.copy(centralHeader, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralHeader.length, 12);
  eocd.writeUInt32LE(localHeader.length + compressed.length, 16);

  return Buffer.concat([localHeader, compressed, centralHeader, eocd]);
}

describe("usHousingOfficial", () => {
  it("discovers latest NAHB Table 2 and Table 3 URLs from landing page HTML", () => {
    const html = `
      <a href="/-/media/NAHB/docs/hmi/2026-10/t2-national-hmi-history-202610.xls">old</a>
      <a href="/-/media/NAHB/docs/hmi/2026-11/t2-national-hmi-history-202611.xls?rev=1&amp;hash=A">new t2</a>
      <a href="/-/media/NAHB/docs/hmi/2026-11/t3-national-hmi-components-history-202611.xls?rev=2&amp;hash=B">new t3</a>
    `;
    const urls = discoverNahbHmiUrls(html);
    assert.equal(
      urls.t2Url,
      "https://www.nahb.org/-/media/NAHB/docs/hmi/2026-11/t2-national-hmi-history-202611.xls?rev=1&hash=A",
    );
    assert.equal(
      urls.t3Url,
      "https://www.nahb.org/-/media/NAHB/docs/hmi/2026-11/t3-national-hmi-components-history-202611.xls?rev=2&hash=B",
    );
  });

  it("parses NAHB Table 2 composite and Table 3 components workbooks", () => {
    const t2Rows: unknown[][] = [
      ["Table 2. NAHB/Wells Fargo National HMI - History"],
      ["(Seasonally Adjusted)"],
      ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    ];
    for (let y = 1985; y <= 2026; y++) {
      const row: unknown[] = [y];
      for (let m = 1; m <= 12; m++) {
        row.push(y === 2026 && m === 12 ? "" : 30 + ((y + m) % 40));
      }
      t2Rows.push(row);
    }
    const wb2 = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb2, XLSX.utils.aoa_to_sheet(t2Rows), "Table2 HMI(History)");
    const t2Points = parseNahbTable2Composite(XLSX.write(wb2, { type: "buffer", bookType: "xlsx" }));
    assert.equal(t2Points[0]!.obsDate.toISOString().slice(0, 10), "1985-01-01");
    assert.equal(t2Points.at(-1)!.obsDate.toISOString().slice(0, 10), "2026-11-01");
    assert.equal(t2Points.length, 41 * 12 + 11);

    const years = Array.from({ length: 42 }, (_, idx) => 1985 + idx);
    const months = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "Jun.", "Jul.", "Aug.", "Sep.", "Oct.", "Nov.", "Dec."];
    const block = (title: string, offset: number): unknown[][] => [
      [title],
      ["", ...years],
      ...months.map((label, mIdx) => [
        label,
        ...years.map((y) => (y === 2026 && mIdx === 11 ? "" : 20 + ((y + mIdx + offset) % 50))),
      ]),
      [""],
    ];
    const t3Rows = [
      ["Table 3. NAHB/Wells Fargo National HMI Components - History"],
      ["(Seasonally Adjusted)"],
      ...block("Single-Family:  Present", 1),
      ...block("Single-Family: Next Six Months", 5),
      ...block("Traffic of Prospective Buyers ", 9),
    ];
    const wb3 = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb3, XLSX.utils.aoa_to_sheet(t3Rows), "Table3 HMIComponents(History)");
    const comp = parseNahbTable3Components(XLSX.write(wb3, { type: "buffer", bookType: "xlsx" }));
    assert.equal(comp.hmi_present.length, 503);
    assert.equal(comp.hmi_future_6m.length, 503);
    assert.equal(comp.hmi_traffic.length, 503);
    assert.equal(comp.hmi_traffic.at(-1)!.obsDate.toISOString().slice(0, 10), "2026-11-01");
  });

  it("extracts and parses FHFA NMDB ZIP/CSV for USA All Mortgages", () => {
    assert.equal(parseNmdbQuarter("2013Q1")?.toISOString().slice(0, 10), "2013-01-01");
    assert.equal(parseNmdbQuarter("2026Q2")?.toISOString().slice(0, 10), "2026-04-01");

    const lines = [
      "SOURCE,FREQUENCY,GEOLEVEL,GEOID,GEONAME,MARKET,PERIOD,YEAR,QUARTER,MONTH,SUPPRESSED,SERIESID,VALUE1,VALUE2",
    ];
    const seriesIds = [
      "AVE_INTRATE",
      "PCT_INTRATE_LT_3",
      "PCT_INTRATE_3_4",
      "PCT_INTRATE_4_5",
      "PCT_INTRATE_5_6",
      "PCT_INTRATE_GE_6",
    ];
    for (let y = 2013; y <= 2025; y++) {
      for (let q = 1; q <= 4; q++) {
        for (const sid of seriesIds) {
          const v1 = sid === "AVE_INTRATE" ? "4.4" : "20.0";
          const v2 = sid === "AVE_INTRATE" ? "4.5" : "21.5";
          lines.push(`NMDB,Quarterly,National,USA,United States,All Mortgages,${y}Q${q},${y},${q},${q * 3},0,${sid},${v1},${v2}`);
        }
      }
    }
    const zip = buildSingleFileZip("nmdb.csv", lines.join("\n"));
    const csv = extractFirstCsvFromZip(zip);
    const parsed = parseFhfaNmdbOutstandingCsv(csv);
    assert.equal(parsed.get("AVE_INTRATE|VALUE2")?.length, 52);
    assert.equal(parsed.get("AVE_INTRATE|VALUE2")?.[0]?.value, 4.5);
    assert.equal(parsed.get("AVE_INTRATE|VALUE1")?.[0]?.value, 4.4);
    assert.equal(parsed.get("PCT_INTRATE_LT_3|VALUE2")?.at(-1)?.value, 21.5);
  });

  it("parses HUD HousingDemand workbook and validates FRED overlap before historical backfill", () => {
    const monthlyRows: unknown[][] = [["Month", "NewSold_US", "ExSold_US"]];
    for (let y = 2012; y <= 2026; y++) {
      for (let m = 1; m <= 12; m++) {
        if (y === 2026 && m > 6) break;
        const iso = `${y}-${String(m).padStart(2, "0")}-01`;
        monthlyRows.push([iso, 600, 4100]);
      }
    }
    const annualRows: unknown[][] = [["Year", "NewSold_US", "ExSold_US"]];
    for (let y = 1968; y <= 2025; y++) {
      annualRows.push([y, 650, 4060]);
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(monthlyRows), "Sales_Monthly");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(annualRows), "Sales_Annual");
    const parsed = parseHudHousingDemandWorkbook(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
    assert.equal(parsed.monthlyUnits[0]!.obsDate.toISOString().slice(0, 10), "2012-01-01");
    assert.equal(parsed.monthlyUnits[0]!.value, 4_100_000);
    assert.equal(parsed.annualUnits[0]!.obsDate.toISOString().slice(0, 10), "1968-01-01");
    assert.equal(parsed.annualUnits[0]!.value, 4_060_000);

    const fredRecent = [
      { obsDate: new Date("2025-11-01T00:00:00Z"), value: 4_100_000 },
      { obsDate: new Date("2026-06-01T00:00:00Z"), value: 4_100_000 },
    ];
    const backfill = selectHudHistoricalBackfillPoints(parsed.monthlyUnits, fredRecent);
    assert.equal(backfill.overlapChecked, 2);
    assert.equal(backfill.maxOverlapDiffRatio, 0);
    assert.equal(backfill.pointsToUpsert.at(-1)!.obsDate.toISOString().slice(0, 10), "2025-10-01");

    assert.throws(() =>
      selectHudHistoricalBackfillPoints(parsed.monthlyUnits, [
        { obsDate: new Date("2025-11-01T00:00:00Z"), value: 5_000_000 },
      ]),
    );
  });

  it("wires taxonomy, release packages, and FRED FHFA HPI release calendar cleanly", () => {
    for (const row of US_HOUSING_OFFICIAL_SERIES) {
      const place = resolveUsCatalogPlacement({ key: `mds:${row.code}`, label: row.name });
      assert.equal(place.category, "地产与建筑", row.code);
      assert.equal(place.subgroup, row.catalogSubcategory, row.code);

      const pkgs = RELEASE_PACKAGE_CATALOG.filter((p) =>
        instrumentMatchesPackageMember({ code: row.code, fredSeriesId: null }, p.members),
      );
      assert.deepEqual(pkgs.map((p) => p.id), [row.packageId], row.code);
    }
    assert.equal(NAHB_HMI_SERIES.length, 4);
    assert.equal(FHFA_NMDB_SERIES.length, 7);
    assert.equal(HUD_EHS_SERIES.length, 3);
    assert.ok(RELEASE_PACKAGE_CATALOG.some((p) => p.id === NAHB_HMI_PACKAGE_ID));
    assert.ok(RELEASE_PACKAGE_CATALOG.some((p) => p.id === FHFA_NMDB_PACKAGE_ID));
    assert.ok(RELEASE_PACKAGE_CATALOG.some((p) => p.id === HUD_EHS_PACKAGE_ID));
    assert.deepEqual(fredReleaseIdsForPackage("us.fhfa.hpi"), [171]);
  });
});
