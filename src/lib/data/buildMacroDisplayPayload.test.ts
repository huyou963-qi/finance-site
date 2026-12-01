import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildMacroDisplayPayload } from "@/lib/data/buildMacroDisplayPayload";
import type { MacroPayload } from "@/lib/data/types";

describe("buildMacroDisplayPayload", () => {
  it("returns null when rawPayload is null", () => {
    assert.equal(
      buildMacroDisplayPayload({
        rawPayload: null,
        selectedKeys: [],
        seriesCalcConfigMap: {},
        derivedCalcs: [],
        catalogLabelByKey: new Map(),
        mdsUnitByKey: new Map(),
        orderedDisplayKeys: [],
        resolveSeriesLabel: (key) => key,
        effectiveSeriesVisualMap: {},
      }),
      null,
    );
  });

  it("clones base series onto selected variant keys and applies ops", () => {
    const rawPayload: MacroPayload = {
      title: "t",
      source: "unified",
      categories: ["2023-01-01", "2024-01-01", "2025-01-01"],
      series: [
        {
          key: "fred:CPIAUCSL",
          name: "CPI",
          data: [100, 110, 121],
        },
      ],
    };

    const out = buildMacroDisplayPayload({
      rawPayload,
      selectedKeys: ["fred:CPIAUCSL::yoy"],
      seriesCalcConfigMap: {},
      derivedCalcs: [],
      catalogLabelByKey: new Map([["fred:CPIAUCSL::yoy", "CPI YoY"]]),
      mdsUnitByKey: new Map(),
      orderedDisplayKeys: ["fred:CPIAUCSL::yoy"],
      resolveSeriesLabel: (key) => (key === "fred:CPIAUCSL::yoy" ? "CPI YoY" : key),
      effectiveSeriesVisualMap: {},
    });

    assert.ok(out);
    const variant = out.series.find((s) => s.key === "fred:CPIAUCSL::yoy");
    assert.ok(variant, "selected ::yoy key should be cloned from base series");
    // Infer yoy + month resample: first period null, then +10% YoY
    assert.deepEqual(variant.data, [null, 10, 10]);
    assert.ok(out.series.some((s) => s.key === "fred:CPIAUCSL"));
  });

  it("orders series by orderedDisplayKeys including derived calcs", () => {
    const rawPayload: MacroPayload = {
      title: "t",
      source: "unified",
      categories: ["2024-01", "2024-02"],
      series: [
        { key: "a", name: "A", data: [10, 20] },
        { key: "b", name: "B", data: [1, 2] },
      ],
    };

    const out = buildMacroDisplayPayload({
      rawPayload,
      selectedKeys: ["a", "b"],
      seriesCalcConfigMap: {},
      derivedCalcs: [
        {
          id: "diff",
          name: "A-B",
          leftKey: "a",
          rightKey: "b",
          op: "sub",
        },
      ],
      catalogLabelByKey: new Map(),
      mdsUnitByKey: new Map(),
      orderedDisplayKeys: ["calc:diff", "b", "a"],
      resolveSeriesLabel: (key) => key,
      effectiveSeriesVisualMap: {},
    });

    assert.ok(out);
    assert.deepEqual(
      out.series.map((s) => s.key),
      ["calc:diff", "b", "a"],
    );
    assert.deepEqual(out.series[0]?.data, [9, 18]);
  });
});
