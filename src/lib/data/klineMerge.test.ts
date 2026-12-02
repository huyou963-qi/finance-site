import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CandlestickData } from "lightweight-charts";
import { KLINE_PAGE_SIZE } from "@/lib/data/klineShared";
import { mergeCandlesOlderFirst, mergeKlinePayload } from "@/lib/data/klineMerge";
import type { KlinePayload } from "@/lib/data/types";

function candle(time: number, close: number): CandlestickData {
  return { time: time as CandlestickData["time"], open: close, high: close, low: close, close };
}

function payload(
  candles: CandlestickData[],
  volumes?: number[],
  extra: Partial<KlinePayload> = {},
): KlinePayload {
  return {
    source: "yahoo",
    symbol: "AAPL",
    interval: "1d",
    candles,
    volumes,
    ...extra,
  };
}

describe("klineMerge", () => {
  it("merges older+newer candles sorted ascending and dedupes by time", () => {
    const older = [candle(1, 10), candle(3, 12), candle(2, 11)];
    const newer = [candle(3, 30), candle(4, 40)];
    const merged = mergeCandlesOlderFirst(older, newer, "newer");
    assert.deepEqual(
      merged.map((c) => [c.time, c.close]),
      [
        [1, 10],
        [2, 11],
        [3, 30],
        [4, 40],
      ],
    );
  });

  it("overlapPrefer=older keeps the older overlapping bar", () => {
    const older = [candle(1, 10), candle(2, 11)];
    const newer = [candle(2, 99), candle(3, 12)];
    const merged = mergeCandlesOlderFirst(older, newer, "older");
    assert.equal(merged.find((c) => c.time === 2)?.close, 11);
  });

  it("mergeKlinePayload prefers newer overlap and aligns volumes", () => {
    const prev = payload(
      [candle(3, 30), candle(4, 40)],
      [300, 400],
      { hasMoreOlder: true },
    );
    const olderChunk = payload(
      [candle(1, 10), candle(2, 20), candle(3, 999)],
      [100, 200, 333],
      { hasMoreOlder: true },
    );

    const merged = mergeKlinePayload(prev, olderChunk);
    assert.deepEqual(
      merged.candles.map((c) => [c.time, c.close]),
      [
        [1, 10],
        [2, 20],
        [3, 30],
        [4, 40],
      ],
    );
    assert.deepEqual(merged.volumes, [100, 200, 300, 400]);
    assert.equal(merged.hasMoreOlder, true);
  });

  it("empty older chunk forces hasMoreOlder=false", () => {
    const prev = payload([candle(10, 1)], [1], { hasMoreOlder: true });
    const olderChunk = payload([], [], { hasMoreOlder: true });
    const merged = mergeKlinePayload(prev, olderChunk);
    assert.equal(merged.hasMoreOlder, false);
    assert.equal(merged.candles.length, 1);
  });

  it("infers hasMoreOlder from page size when older chunk omits the flag", () => {
    const prev = payload([candle(1000, 1)], [1]);
    const fullPage = Array.from({ length: KLINE_PAGE_SIZE }, (_, i) => candle(i + 1, i));
    const volumes = fullPage.map((_, i) => i);
    const withMore = mergeKlinePayload(prev, payload(fullPage, volumes));
    assert.equal(withMore.hasMoreOlder, true);

    const shortOlder = fullPage.slice(0, 3);
    const withoutMore = mergeKlinePayload(prev, payload(shortOlder, volumes.slice(0, 3)));
    assert.equal(withoutMore.hasMoreOlder, false);
  });

  it("drops volumes when older/newer volume lengths disagree with candles", () => {
    const prev = payload([candle(2, 2), candle(3, 3)], [20]);
    const olderChunk = payload([candle(1, 1)], [10, 11]);
    const merged = mergeKlinePayload(prev, olderChunk);
    assert.equal(merged.volumes, undefined);
  });
});
