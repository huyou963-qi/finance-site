import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyLayerTemplate,
  chartLayersStructKey,
  CHART_LAYER_MAX,
  createChartLayer,
  defaultAxisForSource,
  layerSeriesAxisTitle,
  resolveDerivedLayerPlacements,
  sanitizeChartLayersPrefs,
} from "./chartLayers";

describe("chartLayers", () => {
  it("defaults raw price to left axis", () => {
    const axis = defaultAxisForSource({
      kind: "price",
      symbol: "MSFT",
      field: "close",
    });
    assert.equal(axis.mode, "left");
  });

  it("caps at CHART_LAYER_MAX on sanitize", () => {
    const layers = Array.from({ length: 8 }, (_, i) =>
      createChartLayer({ kind: "price", symbol: `A${i}`, field: "close" }),
    );
    const prefs = sanitizeChartLayersPrefs({ layers, compareMode: false });
    assert.equal(prefs.layers.length, CHART_LAYER_MAX);
  });

  it("struct key ignores data but sees axis change", () => {
    const a = createChartLayer({ kind: "price", symbol: "SPY", field: "close" });
    const prefs1 = { layers: [a], compareMode: false };
    const prefs2 = {
      layers: [{ ...a, axis: { mode: "right" as const } }],
      compareMode: false,
    };
    assert.notEqual(chartLayersStructKey(prefs1), chartLayersStructKey(prefs2));
  });

  it("rebuilds series for every displayed style change instead of reapplying options during data refresh", () => {
    const layer = createChartLayer({ kind: "price", symbol: "SPY", field: "close" });
    const key = chartLayersStructKey({ layers: [layer], compareMode: false });
    for (const change of [{ label: "新名称" }, { color: "#123456" }, { lineWidth: 3 as const }]) {
      assert.notEqual(key, chartLayersStructKey({ layers: [{ ...layer, ...change }], compareMode: false }));
    }
  });

  it("vsSpy template adds SPY and ratio", () => {
    const layers = applyLayerTemplate("vsSpy", "AAPL", []);
    assert.ok(layers.length >= 2);
    assert.ok(layers.some((l) => l.source.kind === "price" && l.source.symbol === "SPY"));
    assert.ok(
      layers.some(
        (l) => l.source.kind === "expr" && /AAPL\s*\/\s*SPY/.test(l.source.expr),
      ),
    );
  });

  it("places dedicated subpane layers after visible technical subpanes and suppresses axis title on subpanes", () => {
    const placedHidden = resolveDerivedLayerPlacements(
      [
        { layerId: "main", axis: { mode: "left" } },
        { layerId: "corr", axis: { mode: "subpane" } },
        { layerId: "beta", axis: { mode: "subpane" } },
      ],
      false,
      false,
    );
    assert.deepEqual(
      placedHidden.map((p) => ({
        layerId: p.layerId,
        paneIndex: p.paneIndex,
        isDedicatedSubpane: p.isDedicatedSubpane,
      })),
      [
        { layerId: "main", paneIndex: 0, isDedicatedSubpane: false },
        { layerId: "corr", paneIndex: 1, isDedicatedSubpane: true },
        { layerId: "beta", paneIndex: 2, isDedicatedSubpane: true },
      ],
    );

    const placedWithSub1 = resolveDerivedLayerPlacements(
      [
        { layerId: "onSub1", axis: { mode: "pane", paneSlot: "sub1" } },
        { layerId: "corr", axis: { mode: "subpane" } },
      ],
      true,
      false,
    );
    assert.equal(placedWithSub1[0]?.paneIndex, 1);
    assert.equal(placedWithSub1[0]?.isDedicatedSubpane, false);
    assert.equal(placedWithSub1[1]?.paneIndex, 2);
    assert.equal(placedWithSub1[1]?.isDedicatedSubpane, true);

    assert.equal(layerSeriesAxisTitle(0, "XAUUSD · USD/盎司"), "XAUUSD · USD/盎司");
    assert.equal(layerSeriesAxisTitle(1, "滚动相关性 · 相关系数"), "");
    assert.equal(layerSeriesAxisTitle(2, "滚动 Beta"), "");
  });
});
