import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveUsCatalogPlacement } from "@/lib/data/usCatalogTaxonomy";
import {
  RELEASE_PACKAGE_CATALOG,
  instrumentMatchesPackageMember,
} from "../releasePackageCatalog";
import {
  MBA_APPS_PACKAGE_ID,
  MBA_APPS_TE_SERIES,
  NAR_PHSI_PACKAGE_ID,
  NAR_PHSI_TE_SERIES,
  US_HOUSING_TE_SERIES,
} from "./catalog";
import { parseTeCalendarActuals, resolveReferenceObsDate } from "./parseTeCalendarTable";

describe("usHousingTe", () => {
  it("resolves monthly and weekly TE calendar references across year boundaries", () => {
    assert.equal(
      resolveReferenceObsDate("2026-12-17", "Nov", "monthly")?.toISOString().slice(0, 10),
      "2026-11-01",
    );
    assert.equal(
      resolveReferenceObsDate("2027-01-19", "Dec", "monthly")?.toISOString().slice(0, 10),
      "2026-12-01",
    );
    assert.equal(
      resolveReferenceObsDate("2026-12-16", "Dec/11", "weekly")?.toISOString().slice(0, 10),
      "2026-12-11",
    );
    assert.equal(
      resolveReferenceObsDate("2027-01-06", "Dec/30", "weekly")?.toISOString().slice(0, 10),
      "2026-12-30",
    );
  });

  it("parses monthly PHSI and weekly MBA TE #calendar tables and ignores future empty rows", () => {
    const monthlyHtml = `
      <table id="calendar">
        <tr><th>Calendar</th><th>GMT</th><th>Reference</th><th>Actual</th></tr>
        <tr><td>2026-11-18</td><td>03:00 PM</td><td>Pending Home Sales MoM</td><td>Oct</td><td>-4.7%</td><td>-7.2%</td></tr>
        <tr><td>2026-12-17</td><td>03:00 PM</td><td>Pending Home Sales MoM</td><td>Nov</td><td>-0.6%</td><td>-4.5%</td></tr>
        <tr><td>2027-01-19</td><td>03:00 PM</td><td>Pending Home Sales MoM</td><td>Dec</td><td></td><td>-0.6%</td></tr>
      </table>
    `;
    const mPts = parseTeCalendarActuals(monthlyHtml, "monthly");
    assert.equal(mPts.length, 2);
    assert.equal(mPts[0]!.obsDate.toISOString().slice(0, 10), "2026-10-01");
    assert.equal(mPts[0]!.value, -4.7);
    assert.equal(mPts[1]!.obsDate.toISOString().slice(0, 10), "2026-11-01");
    assert.equal(mPts[1]!.value, -0.6);

    const weeklyHtml = `
      <table id="calendar">
        <tr><th>Calendar</th><th>GMT</th><th>Reference</th><th>Actual</th></tr>
        <tr><td>2026-12-09</td><td>12:00 PM</td><td>MBA Purchase Index</td><td>Dec/04</td><td>149.0</td><td>155.0</td></tr>
        <tr><td>2026-12-16</td><td>12:00 PM</td><td>MBA Purchase Index</td><td>Dec/11</td><td>148.7</td><td>149.0</td></tr>
        <tr><td>2026-12-23</td><td>12:00 PM</td><td>MBA Purchase Index</td><td>Dec/18</td><td></td><td>148.7</td></tr>
      </table>
    `;
    const wPts = parseTeCalendarActuals(weeklyHtml, "weekly");
    assert.equal(wPts.length, 2);
    assert.equal(wPts[0]!.obsDate.toISOString().slice(0, 10), "2026-12-04");
    assert.equal(wPts[0]!.value, 149);
    assert.equal(wPts[1]!.obsDate.toISOString().slice(0, 10), "2026-12-11");
    assert.equal(wPts[1]!.value, 148.7);
  });

  it("maps every US housing TE series to taxonomy and release packages", () => {
    for (const row of US_HOUSING_TE_SERIES) {
      const place = resolveUsCatalogPlacement({
        key: `mds:${row.code}`,
        label: row.displayName,
        legacyCategory: row.catalogCategory,
      });
      assert.equal(place.category, "地产与建筑");
      assert.equal(place.subgroup, row.catalogSubcategory);

      const matched = RELEASE_PACKAGE_CATALOG.filter((p) =>
        instrumentMatchesPackageMember({ code: row.code, fredSeriesId: null }, p.members),
      );
      assert.deepEqual(matched.map((p) => p.id), [row.packageId]);
    }
    assert.ok(NAR_PHSI_TE_SERIES.every((r) => r.packageId === NAR_PHSI_PACKAGE_ID));
    assert.ok(MBA_APPS_TE_SERIES.every((r) => r.packageId === MBA_APPS_PACKAGE_ID));
  });
});
