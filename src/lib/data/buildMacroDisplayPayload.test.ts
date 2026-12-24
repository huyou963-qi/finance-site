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

  it("computes weekly diff/pctChange/rolling single-series derived calcs accurately alongside daily series", () => {
    const rawPayload: MacroPayload = {
      title: "energy",
      source: "unified",
      categories: [
        "2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11",
        "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18",
      ],
      series: [
        {
          key: "fred:DCOILWTICO",
          name: "WTI",
          data: [70, 71, 72, 71.5, 73, 74, 73.5, 74.2, 75, 74.8, 76],
        },
        {
          key: "mds:us_spr",
          name: "SPR",
          data: [390_000, null, null, null, null, 390_500, null, null, null, null, 391_200],
        },
      ],
    };

    const out = buildMacroDisplayPayload({
      rawPayload,
      selectedKeys: ["fred:DCOILWTICO", "mds:us_spr"],
      seriesCalcConfigMap: {},
      derivedCalcs: [
        {
          id: "spr-diff",
          name: "SPR 差分",
          leftKey: "mds:us_spr",
          rightKey: "mds:us_spr",
          op: "add",
          single: {
            inputKey: "mds:us_spr",
            steps: [{ id: "s1", type: "transform", op: "diff" }],
          },
        },
        {
          id: "spr-vol-diff",
          name: "SPR 差分波动率",
          leftKey: "mds:us_spr",
          rightKey: "mds:us_spr",
          op: "add",
          single: {
            inputKey: "mds:us_spr",
            steps: [{ id: "s2", type: "volatility", input: "diff", window: 2, minPeriods: 2, sample: true, annualize: false, periodsPerYear: 52 }],
          },
        },
      ],
      catalogLabelByKey: new Map(),
      mdsUnitByKey: new Map([["mds:us_spr", "千桶"]]),
      orderedDisplayKeys: ["fred:DCOILWTICO", "mds:us_spr", "calc:spr-diff", "calc:spr-vol-diff"],
      resolveSeriesLabel: (key) => key,
      effectiveSeriesVisualMap: {},
    });

    assert.ok(out);
    const sprDiff = out.series.find((s) => s.key === "calc:spr-diff");
    assert.ok(sprDiff);
    const idx11 = out.categories.indexOf("2026-12-11");
    const idx18 = out.categories.indexOf("2026-12-18");
    assert.equal(sprDiff.data[0], null);
    assert.equal(sprDiff.data[idx11], 500);
    assert.equal(sprDiff.data[idx18], 700);

    // Volatility on level diff should keep original unit ("千桶"), not force "%"
    const sprVol = out.series.find((s) => s.key === "calc:spr-vol-diff");
    assert.ok(sprVol);
    assert.ok(sprVol.name.includes("千桶"));
    assert.ok(!sprVol.name.includes("%"));
    assert.ok(Math.abs((sprVol.data[idx18] ?? 0) - Math.sqrt(20_000)) < 1e-9);
  });
});
