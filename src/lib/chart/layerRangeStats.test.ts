import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeAllLayerRangeStats,
  computeLayerRangeStats,
} from "./layerRangeStats";

describe("layerRangeStats", () => {
  const bars = [
    { time: 100 },
    { time: 200 },
    { time: 300 },
    { time: 400 },
  ];

  it("stats overlay line over bar index range", () => {
    const s = computeLayerRangeStats(bars, 1, 3, {
      label: "MSFT",
      color: "#38bdf8",
      points: [
        { time: 100, value: 50 },
        { time: 200, value: 60 },
        { time: 300, value: 55 },
        { time: 400, value: 70 },
      ],
    });
    assert.ok(s);
    assert.equal(s!.count, 3);
    assert.equal(s!.first, 60);
    assert.equal(s!.last, 70);
    assert.equal(s!.max, 70);
    assert.equal(s!.min, 55);
    assert.ok(Math.abs(s!.changePct - ((70 - 60) / 60) * 100) < 1e-9);
  });

  it("skips missing join days for expression-like sparse series", () => {
    const s = computeLayerRangeStats(bars, 0, 3, {
      label: "AAPL/SPY",
      color: "#f472b6",
      points: [
        { time: 100, value: 1 },
        { time: 300, value: 1.2 },
      ],
    });
    assert.ok(s);
    assert.equal(s!.count, 2);
    assert.equal(s!.first, 1);
    assert.equal(s!.last, 1.2);
  });

  it("batch skips empty layers", () => {
    const all = computeAllLayerRangeStats(bars, 0, 2, [
      { label: "empty", color: "#fff", points: [] },
      {
        label: "ok",
        color: "#0f0",
        points: [
          { time: 100, value: 2 },
          { time: 200, value: 4 },
        ],
      },
    ]);
    assert.equal(all.length, 1);
    assert.equal(all[0]!.label, "ok");
    assert.equal(all[0]!.changePct, 100);
  });

  it("handles invalid bounds, negative bases, zero bases, and single-point ranges", () => {
    assert.equal(computeLayerRangeStats(bars, -1, 2, { label: "x", color: "#fff", points: [{ time: 100, value: 1 }] }), null);
    assert.equal(computeLayerRangeStats(bars, 3, 1, { label: "x", color: "#fff", points: [{ time: 100, value: 1 }] }), null);
    assert.equal(computeLayerRangeStats(bars, 0, 10, { label: "x", color: "#fff", points: [{ time: 100, value: 1 }] }), null);

    // Negative base: -10 -> -5 => +50%
    const neg = computeLayerRangeStats(bars, 0, 1, {
      label: "spread",
      color: "#fff",
      points: [{ time: 100, value: -10 }, { time: 200, value: -5 }],
    });
    assert.ok(neg);
    assert.equal(neg!.changePct, 50);
    assert.equal(neg!.amplitudePct, 50);

    // Zero base: changePct = 0, amplitudePct = 0
    const zero = computeLayerRangeStats(bars, 0, 1, {
      label: "z",
      color: "#fff",
      points: [{ time: 100, value: 0 }, { time: 200, value: 5 }],
    });
    assert.ok(zero);
    assert.equal(zero!.changePct, 0);
    assert.equal(zero!.amplitudePct, 0);
  });
});
