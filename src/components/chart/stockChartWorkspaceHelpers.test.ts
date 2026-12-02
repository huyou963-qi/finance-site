import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CandlestickData, LineData, UTCTimestamp } from "lightweight-charts";
import {
  buildRangeStatEntry,
  chartTimeFormatter,
  fmtPriceCompact,
  fmtVolumeZh,
  formatBarTimeLabel,
  horzTimeToUnixSec,
  mapTimePairToBarIndices,
  rangePanelTitle,
  resolveLayerPlacement,
  serializeRangeEntriesToWire,
  valueAtTime,
  wireSpecsToRangeEntries,
} from "./stockChartWorkspaceHelpers";

describe("stockChartWorkspaceHelpers", () => {
  it("normalizes Time variants and formats bar labels/volumes/prices", () => {
    const ts = Math.floor(Date.UTC(2025, 2, 15, 14, 30) / 1000) as UTCTimestamp;
    assert.equal(horzTimeToUnixSec(ts), ts);
    assert.equal(horzTimeToUnixSec({ year: 2025, month: 3, day: 15 }), Math.floor(Date.UTC(2025, 2, 15) / 1000));
    assert.equal(chartTimeFormatter(ts), "2025/03/15");
    assert.equal(formatBarTimeLabel(ts, "1d"), "2025/03/15");
    assert.equal(formatBarTimeLabel(ts, "1h", 0), "2025/03/15 14:30");

    assert.equal(fmtPriceCompact(Number.NaN), "—");
    assert.equal(fmtVolumeZh(250_000_000), "2.50 亿");
    assert.equal(fmtVolumeZh(50_000), "5.00 万");
    assert.equal(fmtVolumeZh(-1), "—");
    assert.equal(rangePanelTitle(0), "区间统计");
    assert.equal(rangePanelTitle(2), "区间统计3");
  });

  it("resolves pane placement and nearest point lookup", () => {
    assert.deepEqual(resolveLayerPlacement({ mode: "pane", paneSlot: "sub1" }, true, true), {
      paneIndex: 1,
      priceScaleId: "right",
    });
    assert.deepEqual(resolveLayerPlacement({ mode: "pane", paneSlot: "sub2" }, false, true), {
      paneIndex: 1,
      priceScaleId: "right",
    });
    assert.deepEqual(resolveLayerPlacement({ mode: "pane", paneSlot: "sub2" }, true, true), {
      paneIndex: 2,
      priceScaleId: "right",
    });

    const pts: LineData[] = [
      { time: 100 as UTCTimestamp, value: 10 },
      { time: 200 as UTCTimestamp, value: 20 },
    ];
    assert.equal(valueAtTime(pts, 150 as UTCTimestamp), 10);
    assert.equal(valueAtTime(pts, 200 as UTCTimestamp), 20);
    assert.equal(valueAtTime(pts, 50 as UTCTimestamp), null);
  });

  it("maps time pairs and round-trips range stat wire segments", () => {
    const candles: CandlestickData[] = [
      { time: 1_700_000_000 as UTCTimestamp, open: 100, high: 105, low: 98, close: 102 },
      { time: 1_700_086_400 as UTCTimestamp, open: 102, high: 110, low: 101, close: 108 },
      { time: 1_700_172_800 as UTCTimestamp, open: 108, high: 112, low: 106, close: 111 },
    ];
    const volumes = [1000, 2000, 1500];

    assert.deepEqual(mapTimePairToBarIndices(candles, 1_700_172_800, 1_700_000_000), {
      i0: 0,
      i1: 2,
    });
    const entry = buildRangeStatEntry(candles, volumes, 0, 2, "1d", "#f59e0b", [], "seg-1");
    assert.ok(entry);
    const wire = serializeRangeEntriesToWire([entry], candles);
    assert.deepEqual(wire, [{ color: "#f59e0b", fromTime: 1_700_000_000, toTime: 1_700_172_800 }]);

    const restored = wireSpecsToRangeEntries(wire, candles, volumes, "1d");
    assert.equal(restored.length, 1);
    assert.equal(restored[0]!.i0, 0);
    assert.equal(restored[0]!.i1, 2);
  });
});
