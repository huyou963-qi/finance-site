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

  it("handles a large template with variant ops, derived calcs, order and null gaps", () => {
    const categories = [
      "2022-01-01",
      "2022-02-01",
      "2023-01-01",
      "2023-02-01",
      "2024-01-01",
      "2024-02-01",
    ];
    const baseKeys = Array.from({ length: 16 }, (_, i) => `fred:SERIES_${i}`);
    const selectedKeys = [
      ...baseKeys.slice(0, 10),
      ...baseKeys.slice(10).map((key) => `${key}::yoy`),
      ...baseKeys.slice(0, 8).map((key) => `${key}::mom`),
    ];
    // 10 base + 6 ::yoy + 8 ::mom = 24 selected keys (large-template regression band).
    assert.equal(selectedKeys.length, 24);

    const rawPayload: MacroPayload = {
      title: "large",
      source: "unified",
      categories,
      series: baseKeys.map((key, i) => ({
        key,
        name: `S${i}`,
        // Leave a hole in the middle so alignment must preserve nulls.
        data: [100 + i, null, 110 + i, 111 + i, 121 + i, 122 + i],
      })),
    };

    const derivedCalcs = [
      {
        id: "spread-0-1",
        name: "S0-S1",
        leftKey: "fred:SERIES_0",
        rightKey: "fred:SERIES_1",
        op: "sub" as const,
      },
      {
        id: "ratio-2-3",
        name: "S2/S3",
        leftKey: "fred:SERIES_2",
        rightKey: "fred:SERIES_3",
        op: "div" as const,
      },
      {
        id: "sum-4-5",
        name: "S4+S5",
        leftKey: "fred:SERIES_4",
        rightKey: "fred:SERIES_5",
        op: "add" as const,
      },
    ];
    const derivedKeys = derivedCalcs.map((calc) => `calc:${calc.id}`);
    const orderedDisplayKeys = [...derivedKeys, ...selectedKeys.slice().reverse()];

    const out = buildMacroDisplayPayload({
      rawPayload,
      selectedKeys,
      seriesCalcConfigMap: {},
      derivedCalcs,
      catalogLabelByKey: new Map(),
      mdsUnitByKey: new Map(),
      orderedDisplayKeys,
      resolveSeriesLabel: (key) => key,
      effectiveSeriesVisualMap: {},
    });

    assert.ok(out);
    const keys = out.series.map((series) => series.key);
    for (const key of [...selectedKeys, ...derivedKeys]) {
      assert.ok(keys.includes(key), `missing display key ${key}`);
    }

    const orderedPresent = orderedDisplayKeys.filter((key) => keys.includes(key));
    assert.deepEqual(
      keys.filter((key) => orderedPresent.includes(key)),
      orderedPresent,
    );

    const yoy = out.series.find((series) => series.key === "fred:SERIES_10::yoy");
    assert.ok(yoy);
    assert.equal(yoy.data.length, out.categories.length);
    assert.ok(yoy.data.some((value) => value == null), "null gaps must be preserved");

    const spread = out.series.find((series) => series.key === "calc:spread-0-1");
    assert.ok(spread);
    assert.equal(spread.data.length, out.categories.length);
  });
});
