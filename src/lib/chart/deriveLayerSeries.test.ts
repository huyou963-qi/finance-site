import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createChartLayer } from "./chartLayers";
import { deriveLayerSeries, type FundamentalSeriesBundle } from "./deriveLayerSeries";
import { layerSeriesKey, type LayerData, type LayerSeriesRef } from "./layerCalculation";

const day = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 1000);

describe("deriveLayerSeries", () => {
  const t1 = day("2025-01-02");
  const t2 = day("2025-01-03");
  const t3 = day("2025-01-06");
  const t4 = day("2025-01-07");
  const primaryCloses = [
    { time: t1, close: 100 },
    { time: t2, close: 102 },
    { time: t3, close: 104 },
    { time: t4, close: 110 },
  ];

  it("derives price layers, skips hidden layers, and surfaces missing-price error", () => {
    const visible = createChartLayer({ kind: "price", symbol: "MSFT", field: "close" });
    const hidden = createChartLayer({ kind: "price", symbol: "NVDA", field: "close" }, [visible], { visible: false });
    const missing = createChartLayer({ kind: "price", symbol: "AMD", field: "close" }, [visible, hidden]);

    const derived = deriveLayerSeries(
      { layers: [visible, hidden, missing], compareMode: false },
      {
        primaryCloses,
        priceBySymbol: {
          MSFT: [
            { time: t1, close: 400 },
            { time: t2, close: 420 },
          ],
        },
        fundamentalsBySymbol: {},
      },
    );

    assert.equal(derived.length, 2);
    assert.equal(derived[0]!.layerId, visible.id);
    assert.equal(derived[0]!.lastValue, 420);
    assert.equal(derived[0]!.error, undefined);
    assert.equal(derived[1]!.layerId, missing.id);
    assert.equal(derived[1]!.points.length, 0);
    assert.match(derived[1]!.error ?? "", /AMD/);
  });

  it("applies compareMode index100 to price and non-volume market series only, honoring indexFromSec", () => {
    const spyRef: LayerSeriesRef = { kind: "market", symbol: "SPY", field: "close" };
    const volRef: LayerSeriesRef = { kind: "market", symbol: "SPY", field: "volume" };
    const priceLayer = createChartLayer({ kind: "price", symbol: "QQQ", field: "close" });
    const marketSeriesLayer = createChartLayer({ kind: "series", series: spyRef }, [priceLayer], { axis: { mode: "left" } });
    const volumeLayer = createChartLayer({ kind: "series", series: volRef }, [priceLayer, marketSeriesLayer], { axis: { mode: "subpane" } });

    const seriesByKey = new Map<string, LayerData>([
      [layerSeriesKey(spyRef), { points: [{ time: t1, value: 500 }, { time: t2, value: 500 }, { time: t3, value: 550 }] }],
      [layerSeriesKey(volRef), { points: [{ time: t1, value: 1000 }, { time: t2, value: 2000 }, { time: t3, value: 1500 }] }],
    ]);

    const derived = deriveLayerSeries(
      { layers: [priceLayer, marketSeriesLayer, volumeLayer], compareMode: true },
      {
        primaryCloses,
        priceBySymbol: {
          QQQ: [{ time: t1, close: 200 }, { time: t2, close: 250 }, { time: t3, close: 300 }],
        },
        fundamentalsBySymbol: {},
        indexFromSec: t2,
        seriesByKey,
        primaryUnit: "USD",
        primarySymbol: "AAPL",
      },
    );

    // QQQ anchored at t2=250 -> [100, 120]
    assert.deepEqual(derived[0]!.points.map((p) => p.value), [100, 120]);
    // SPY close anchored at t2=500 -> [100, 110]
    assert.equal(derived[1]!.points[0]!.value, 100);
    assert.ok(Math.abs((derived[1]!.points[1]!.value as number) - 110) < 1e-12);
    assert.equal(derived[1]!.unit, "基期 100");
    // Volume stays raw (not indexed to 100)
    assert.deepEqual(derived[2]!.points.map((p) => p.value), [1000, 2000, 1500]);
  });

  it("derives expr layers, reports parse errors, and supports pctChange transform", () => {
    const spread = createChartLayer({ kind: "expr", expr: "AAPL - MSFT" }, [], { transform: "pctChange" });
    const bad = createChartLayer({ kind: "expr", expr: "AAPL + * MSFT" }, [spread]);

    const derived = deriveLayerSeries(
      { layers: [spread, bad], compareMode: false },
      {
        primaryCloses,
        priceBySymbol: {
          AAPL: [{ time: t1, close: 100 }, { time: t2, close: 105 }],
          MSFT: [{ time: t1, close: 110 }, { time: t2, close: 110 }],
        },
        fundamentalsBySymbol: {},
      },
    );

    // Spread is -10 -> -5, improvement of +5 on |-10| => +50%
    assert.deepEqual(derived[0]!.points.map((p) => p.value), [0, 50]);
    assert.equal(derived[0]!.alignedCount, 2);
    assert.equal(derived[1]!.points.length, 0);
    assert.ok(derived[1]!.error);
  });

  it("derives daily valuation and quarterly step-filled fundamental layers", () => {
    const pe = createChartLayer({ kind: "fundamental", symbol: "AAPL", metric: "ttmPe" });
    const eps = createChartLayer({ kind: "fundamental", symbol: "AAPL", metric: "eps" }, [pe]);
    const missing = createChartLayer({ kind: "fundamental", symbol: "AAPL", metric: "pb" }, [pe, eps]);

    const bundle: FundamentalSeriesBundle = {
      daily: { ttmPe: [{ time: t1, value: 28.5 }, { time: t2, value: 29.0 }] },
      quarterly: { eps: [{ fiscalDate: "2024-09-30", value: 1.64 }] },
    };

    const derived = deriveLayerSeries(
      { layers: [pe, eps, missing], compareMode: false },
      {
        primaryCloses,
        priceBySymbol: {},
        fundamentalsBySymbol: { AAPL: bundle },
      },
    );

    assert.deepEqual(derived[0]!.points.map((p) => p.value), [28.5, 29.0]);
    // 2024-09-30 + 40d < 2025-01-02 -> step-filled across all 4 primary bars
    assert.equal(derived[1]!.points.length, 4);
    assert.ok(derived[1]!.points.every((p) => p.value === 1.64));
    assert.equal(derived[2]!.points.length, 0);
    assert.match(derived[2]!.error ?? "", /pb/);
  });

  it("preserves interior whitespace gaps in renderPoints while keeping numeric points for calculations", () => {
    const spy: LayerSeriesRef = { kind: "market", symbol: "SPY", field: "close" };
    const cpi: LayerSeriesRef = { kind: "macro", id: "f50a4383-18ff-459f-bb26-3039537fd226", label: "CPI", unit: "Index", frequency: "month" };
    const calcLayer = createChartLayer({
      kind: "calculation",
      calculation: {
        operation: "formula",
        inputs: [{ series: spy, transform: "none" }, { series: cpi, transform: "none" }],
        frequency: "month",
        window: 12,
        minPeriods: 12,
        formula: "A / B",
        method: "pearson",
      },
    });

    const m1 = day("2025-01-31");
    const m2 = day("2025-02-28");
    const m3 = day("2025-03-31");
    const seriesByKey = new Map<string, LayerData>([
      [layerSeriesKey(spy), { points: [{ time: m1, value: 500 }, { time: m2, value: 510 }, { time: m3, value: 520 }] }],
      // Missing Feb CPI creates an interior gap at m2
      [layerSeriesKey(cpi), { points: [], available: [{ time: m1, value: 100 }, { time: m3, value: 104 }], timingEstimated: true }],
    ]);

    const [out] = deriveLayerSeries(
      { layers: [calcLayer], compareMode: false },
      {
        primaryCloses: [{ time: day("2025-01-01"), close: 100 }],
        priceBySymbol: {},
        fundamentalsBySymbol: {},
        seriesByKey,
        nowSec: day("2025-04-15"),
      },
    );

    assert.ok(out);
    assert.equal(out.points.length, 2);
    assert.equal(out.timingEstimated, true);
    assert.ok(out.renderPoints && out.renderPoints.length === 3, "renderPoints should include interior whitespace gap");
    assert.equal("value" in out.renderPoints[1]!, false);
  });
});
