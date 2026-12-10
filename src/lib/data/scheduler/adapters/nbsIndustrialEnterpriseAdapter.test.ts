import assert from "node:assert/strict";
import test from "node:test";
import { NBS_IE_SERIES } from "../nbsIndustrialEnterprise/catalog";
import { fetchNbsIndustrialEnterpriseIncremental } from "./nbsIndustrialEnterpriseAdapter";

test("first run requests industrial profit history only from its configured start year", async (t) => {
  const series = NBS_IE_SERIES.find((row) => row.code === "nbs_cn_ie_profit_headline_cyoy")!;
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const { dts } = JSON.parse(String(init.body)) as { dts: string[] };
    assert.match(dts[0], /^201201MM-/);
    return Response.json({
      data: [{ code: "201202MM", values: [{ _id: series.indicatorId, value: "-5.2" }] }],
    });
  });

  const result = await fetchNbsIndustrialEnterpriseIncremental(null, series.code, "1900-01-01");
  assert.deepEqual(result.points, [{ obsDate: new Date("2012-02-01"), value: -5.2 }]);
  assert.equal(result.sourceLatestObsDate?.toISOString().slice(0, 10), "2012-02-01");
});
