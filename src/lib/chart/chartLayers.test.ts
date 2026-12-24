import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyLayerTemplate,
  chartLayersStructKey,
  chartLayerUnit,
  CHART_LAYER_MAX,
  collectFundamentalRequests,
  collectPriceSymbolsFromLayers,
  createChartLayer,
  defaultAxisForSource,
  defaultStyleForSource,
  effectiveTransform,
  layerAxisConflict,
  layerNeedsLeftScale,
  layerSeriesAxisTitle,
  resolveDerivedLayerPlacements,
  resolveLayerPlacement,
  sanitizeChartLayersPrefs,
  storageKeyForLayers,
} from "./chartLayers";
import { listSymbolsInExpression } from "./layerExpression";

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

  it("assigns default axes and styles across expr, fundamental, series, and calculation sources", () => {
    assert.equal(defaultAxisForSource({ kind: "expr", expr: "AAPL / SPY" }).mode, "left");
    assert.equal(defaultAxisForSource({ kind: "expr", expr: "AAPL - MSFT" }).mode, "scale");
    assert.equal(defaultAxisForSource({ kind: "fundamental", symbol: "AAPL", metric: "ttmPe" }).mode, "scale");
    assert.deepEqual(defaultAxisForSource({ kind: "fundamental", symbol: "AAPL", metric: "eps" }), { mode: "pane", paneSlot: "sub2" });
    assert.deepEqual(defaultAxisForSource({ kind: "fundamental", symbol: "AAPL", metric: "grossMargin" }), { mode: "pane", paneSlot: "sub1" });
    assert.equal(defaultStyleForSource({ kind: "fundamental", symbol: "AAPL", metric: "eps" }), "step");
    assert.equal(defaultStyleForSource({ kind: "fundamental", symbol: "AAPL", metric: "ttmPe" }), "line");
    assert.equal(defaultStyleForSource({ kind: "price", symbol: "AAPL", field: "close" }), "line");
  });

  it("collects price symbols and fundamental metrics only from visible layers", () => {
    const l1 = createChartLayer({ kind: "price", symbol: "QQQ", field: "close" });
    const l2 = createChartLayer({ kind: "expr", expr: "AAPL / SPY" }, [l1]);
    const l3 = createChartLayer({ kind: "price", symbol: "HIDDEN", field: "close" }, [l1, l2], { visible: false });
    const l4 = createChartLayer({ kind: "fundamental", symbol: "AAPL", metric: "ttmPe" }, [l1, l2, l3]);
    const l5 = createChartLayer({ kind: "fundamental", symbol: "AAPL", metric: "eps" }, [l1, l2, l3, l4]);

    const syms = collectPriceSymbolsFromLayers([l1, l2, l3, l4, l5], listSymbolsInExpression).sort();
    assert.deepEqual(syms, ["AAPL", "QQQ", "SPY"]);

    const funds = collectFundamentalRequests([l1, l2, l3, l4, l5]);
    assert.deepEqual(funds, [{ symbol: "AAPL", metrics: ["ttmPe", "eps"] }]);
  });

  it("supports peOnChart and spreadVsPeer templates and guards same-symbol peer", () => {
    const pe = applyLayerTemplate("peOnChart", "AAPL", []);
    assert.equal(pe.length, 1);
    assert.equal(pe[0]!.source.kind, "fundamental");

    const spread = applyLayerTemplate("spreadVsPeer", "AAPL", [], "MSFT");
    assert.equal(spread.length, 2);
    assert.equal(spread[0]!.source.kind, "price");
    assert.equal(spread[1]!.source.kind, "expr");

    // Same peer as primary should be a no-op
    assert.deepEqual(applyLayerTemplate("spreadVsPeer", "MSFT", [], "MSFT"), []);
  });

  it("falls back pane placement to main chart when sub1/sub2 are hidden", () => {
    const fb = resolveLayerPlacement({ mode: "pane", paneSlot: "sub1" }, false, false);
    assert.equal(fb.paneIndex, 0);
    assert.equal(fb.priceScaleId, "pane_fb_sub1");

    const sub2Only = resolveLayerPlacement({ mode: "pane", paneSlot: "sub2" }, false, true);
    assert.equal(sub2Only.paneIndex, 1);
  });

  it("computes effectiveTransform, units, axis conflicts, left scale need, and storage key", () => {
    const price = createChartLayer({ kind: "price", symbol: "SPY", field: "close" });
    const vol = createChartLayer({ kind: "series", series: { kind: "market", symbol: "SPY", field: "volume" } });
    const pct = createChartLayer({ kind: "price", symbol: "QQQ", field: "close" }, [], { transform: "pctChange" });
    assert.equal(effectiveTransform(price, true), "index100");
    assert.equal(effectiveTransform(vol, true), "raw");
    assert.equal(effectiveTransform(pct, true), "pctChange");

    assert.equal(chartLayerUnit({ ...price, transform: "index100" }), "基期 100");
    assert.equal(chartLayerUnit(pct), "%");
    assert.equal(layerNeedsLeftScale([price]), true);
    assert.equal(layerNeedsLeftScale([{ ...price, visible: false }]), false);
    assert.equal(storageKeyForLayers(" aapl "), "markets:chartLayers:v1:AAPL");

    // Advanced series with non-matching unit conflicts on right axis
    assert.equal(
      layerAxisConflict({ ...vol, axis: { mode: "right" } }, [], "USD", "AAPL"),
      "right",
    );
  });
});
