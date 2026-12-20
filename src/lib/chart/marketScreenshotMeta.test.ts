import assert from "node:assert/strict";
import test from "node:test";
import { buildMarketScreenshotMeta } from "./marketScreenshotMeta";

test("buildMarketScreenshotMeta includes title, main indicators, main overlays, and sub-pane badges", () => {
  const meta = buildMarketScreenshotMeta({
    symbol: "spx",
    symbolName: "标普500指数",
    interval: "1d",
    cssWidth: 1200,
    tx: (s) => s,
    indicators: {
      bollOn: true,
      boll: { period: 20, mult: 2 },
      maOn: true,
      maPeriods: [5, 20],
      candleCount: 100,
    },
    placedLayers: [
      {
        layerId: "l1",
        label: "XLK / XLP",
        color: "#38bdf8",
        lastValue: 1.8884,
        paneIndex: 0,
        isDedicatedSubpane: false,
      },
      {
        layerId: "l2",
        label: "美国高收益债 OAS",
        unit: "%",
        color: "#f472b6",
        lastValue: 3.71,
        paneIndex: 0,
        isDedicatedSubpane: false,
      },
      {
        layerId: "l3",
        label: "滚动相关性 · ^GSPC / XAUUSD",
        unit: "相关系数",
        color: "#34d399",
        lastValue: 0.5177,
        paneIndex: 1,
        isDedicatedSubpane: true,
      },
    ],
    layerPaneGeom: {
      1: { top: 420, left: 48, right: 60 },
    },
    subPaneToolbarPx: 44,
    classicSubPanes: [],
  });

  assert.equal(meta.chartHeader?.title, "SPX · 标普500指数 · 日K");
  assert.deepEqual(
    meta.chartHeader?.layers.map((l) => l.label),
    [
      "BOLL(20,2)",
      "MA5",
      "MA20",
      "XLK / XLP 1.888",
      "美国高收益债 OAS · % 3.71%",
    ],
  );
  assert.equal(meta.paneBadges?.length, 1);
  assert.deepEqual(meta.paneBadges?.[0], {
    x: 56,
    y: 426,
    maxWidth: 1076,
    layout: "pill",
    items: [
      {
        label: "滚动相关性 · ^GSPC / XAUUSD · 相关系数",
        value: "0.5177",
        color: "#34d399",
        shape: "dot",
      },
    ],
  });
});

test("buildMarketScreenshotMeta falls back to chartHeader when sub-pane geometry is missing and adds classic sub-panes", () => {
  const meta = buildMarketScreenshotMeta({
    symbol: "AAPL",
    interval: "1w",
    cssWidth: 900,
    tx: (s) => s,
    indicators: {
      bollOn: false,
      boll: { period: 20, mult: 2 },
      maOn: false,
      maPeriods: [],
      candleCount: 50,
    },
    placedLayers: [
      {
        layerId: "l3",
        label: "滚动相关性",
        color: "#34d399",
        lastValue: 0.25,
        paneIndex: 2,
        isDedicatedSubpane: true,
      },
    ],
    layerPaneGeom: {},
    subPaneToolbarPx: 44,
    classicSubPanes: [
      {
        top: 360,
        title: "MACD(12, 26, 9)",
        items: [{ label: "DIF", value: "1.23", color: "#38bdf8" }],
      },
    ],
  });

  assert.equal(meta.chartHeader?.title, "AAPL · 周K");
  assert.deepEqual(meta.chartHeader?.layers, [
    { label: "滚动相关性 0.2500", color: "#34d399" },
  ]);
  assert.deepEqual(meta.paneBadges, [
    {
      x: 8,
      y: 370,
      maxWidth: 884,
      title: "MACD(12, 26, 9)",
      layout: "bar",
      items: [{ label: "DIF", value: "1.23", color: "#38bdf8", shape: "dot" }],
    },
  ]);
});
