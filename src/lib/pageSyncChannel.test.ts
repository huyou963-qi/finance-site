import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clampSyncRangePct,
  floorBarIndexForTime,
  isoDateToUnixSec,
  periodEndIsoFromTimeLabel,
  resolveKlineRemoteVisibleRange,
  resolveMacroRemoteRangePct,
} from "./pageSyncChannel";
import { indicesFromDataZoomPct } from "./timeRangeSlice";

const iso = (s: string) => isoDateToUnixSec(s)!;

test("isoDateToUnixSec: UTC midnight seconds", () => {
  assert.equal(isoDateToUnixSec("1970-01-01"), 0);
  assert.equal(isoDateToUnixSec("2026-03-18"), Date.UTC(2026, 2, 18) / 1000);
  assert.equal(isoDateToUnixSec("2026-03-18T12:00:00"), Date.UTC(2026, 2, 18) / 1000);
  assert.equal(isoDateToUnixSec(null), null);
  assert.equal(isoDateToUnixSec("not-a-date"), null);
});

test("floor to week start: mid-week daily date snaps to that week's Monday bar", () => {
  // 周频柱起始于周一：3/2、3/9、3/16、3/23（2026）
  const weeks = ["2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23"].map(iso);
  // 目标 3/18（周三）→ 应落到 3/16（本周周一），而不是最近的 3/23
  const idx = floorBarIndexForTime(weeks, iso("2026-03-18"));
  assert.equal(weeks[idx], iso("2026-03-16"));
});

test("floor to month start: late-in-month daily date snaps to month-start bar (not next month)", () => {
  // 月频柱起始于月初
  const months = ["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01"].map(iso);
  // 目标 3/28 → 3/1（当月），最近邻会误选 4/1，floor 必须选 3/1
  const idx = floorBarIndexForTime(months, iso("2026-03-28"));
  assert.equal(months[idx], iso("2026-03-01"));
});

test("exact match returns that bar", () => {
  const days = ["2026-03-16", "2026-03-17", "2026-03-18"].map(iso);
  const idx = floorBarIndexForTime(days, iso("2026-03-17"));
  assert.equal(days[idx], iso("2026-03-17"));
});

test("target before all bars falls back to first bar", () => {
  const months = ["2026-03-01", "2026-04-01"].map(iso);
  const idx = floorBarIndexForTime(months, iso("2026-01-15"));
  assert.equal(idx, 0);
});

test("empty bar list returns -1", () => {
  assert.equal(floorBarIndexForTime([], iso("2026-03-18")), -1);
});

test("periodEndIsoFromTimeLabel expands coarse macro periods to period end date", () => {
  assert.equal(periodEndIsoFromTimeLabel("2025-05-15"), "2025-05-15");
  assert.equal(periodEndIsoFromTimeLabel("2025-05"), "2025-05-31");
  assert.equal(periodEndIsoFromTimeLabel("2025-02"), "2025-02-28");
  assert.equal(periodEndIsoFromTimeLabel("2024-02"), "2024-02-29");
  assert.equal(periodEndIsoFromTimeLabel("2025-Q1"), "2025-03-31");
  assert.equal(periodEndIsoFromTimeLabel("2025-Q2"), "2025-06-30");
  assert.equal(periodEndIsoFromTimeLabel("FY2025 Q4"), "2025-12-31");
  assert.equal(periodEndIsoFromTimeLabel("2025"), "2025-12-31");
  assert.equal(periodEndIsoFromTimeLabel("FY2025"), "2025-12-31");
  assert.equal(periodEndIsoFromTimeLabel(null), null);
});

test("clampSyncRangePct preserves min span near right edge and indicesFromDataZoomPct stays in bounds", () => {
  assert.deepEqual(clampSyncRangePct(99.6, 100, 1), { start: 99, end: 100 });
  assert.deepEqual(clampSyncRangePct(100, 100, 1), { start: 99, end: 100 });
  assert.deepEqual(clampSyncRangePct(0, 0.2, 1), { start: 0, end: 1 });
  assert.deepEqual(clampSyncRangePct(80, 20, 1), { start: 20, end: 80 });
  assert.deepEqual(indicesFromDataZoomPct(100, 100, 120), { i0: 119, i1: 119 });
});

test("resolveMacroRemoteRangePct expands same-period cross-page zoom instead of resetting to 0-100%", () => {
  const months = Array.from({ length: 60 }, (_, i) => {
    const y = 2021 + Math.floor(i / 12);
    const m = (i % 12) + 1;
    return `${y}-${String(m).padStart(2, "0")}`;
  });
  // 行情页缩放到 2024-05 内两周 → 宏观月频图围绕 2024-05 展开前后各 1 个月，绝不弹回 0-100%
  const resolved = resolveMacroRemoteRangePct(months, {
    startPct: null,
    endPct: null,
    fromLabel: "2024-05-03",
    toLabel: "2024-05-18",
  });
  assert.ok(resolved);
  assert.ok(resolved.start > 0 && resolved.end < 100);
  const { i0, i1 } = indicesFromDataZoomPct(resolved.start, resolved.end, months.length);
  assert.equal(months[i0], "2024-04");
  assert.equal(months[i1], "2024-06");
});

test("resolveMacroRemoteRangePct ignores disjoint cross-page range and round-trips normal range", () => {
  const months = ["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06"];
  assert.equal(
    resolveMacroRemoteRangePct(months, {
      startPct: null,
      endPct: null,
      fromLabel: "2010-01-01",
      toLabel: "2015-12-31",
    }),
    null,
  );
  assert.equal(
    resolveMacroRemoteRangePct(months, {
      startPct: null,
      endPct: null,
      fromLabel: "2026-01-01",
      toLabel: "2026-06-01",
    }),
    null,
  );

  const normal = resolveMacroRemoteRangePct(months, {
    startPct: null,
    endPct: null,
    fromLabel: "2024-02-10",
    toLabel: "2024-05-20",
  });
  assert.ok(normal);
  const { i0, i1 } = indicesFromDataZoomPct(normal.start, normal.end, months.length);
  assert.equal(months[i0], "2024-02");
  assert.equal(months[i1], "2024-05");
});

test("resolveKlineRemoteVisibleRange prevents collapsing to a few bars on out-of-bounds or narrow sync", () => {
  // 连续 30 个交易日（跳过周末的简单升序时间戳）
  const bars: number[] = [];
  const base = iso("2025-05-05"); // Monday
  for (let d = 0; bars.length < 30; d++) {
    const t = base + d * 86_400;
    const dow = new Date(t * 1000).getUTCDay();
    if (dow !== 0 && dow !== 6) bars.push(t);
  }
  const oldest = bars[0]!;
  const newest = bars[bars.length - 1]!;

  // 1. 单日（from === to）必须忽略
  assert.deepEqual(
    resolveKlineRemoteVisibleRange({
      sortedTimes: bars,
      from: bars[10]!,
      to: bars[10]!,
      historyExhausted: false,
    }),
    { action: "ignore" },
  );

  // 2. 周六到周日映射到同一根周一 K 线 → 忽略
  assert.deepEqual(
    resolveKlineRemoteVisibleRange({
      sortedTimes: bars,
      from: iso("2025-05-10"), // Sat
      to: iso("2025-05-11"), // Sun
      historyExhausted: false,
    }),
    { action: "ignore" },
  );

  // 3. 宏观页拖到全部早于已加载 K 线，且还有历史 → 仅请求补历史，不压成最左端 1 根柱
  assert.deepEqual(
    resolveKlineRemoteVisibleRange({
      sortedTimes: bars,
      from: iso("2020-01-01"),
      to: iso("2024-12-31"),
      historyExhausted: false,
    }),
    { action: "need-history", range: null },
  );

  // 4. 宏观页跨过最早 K 线但仅重叠 3 根柱，且还有历史 → 不临时压扁成 3 天，先补历史
  assert.deepEqual(
    resolveKlineRemoteVisibleRange({
      sortedTimes: bars,
      from: iso("2024-01-01"),
      to: bars[2]!,
      historyExhausted: false,
      minClampedBars: 10,
    }),
    { action: "need-history", range: null },
  );

  // 5. 宏观页跨过最早 K 线且重叠已有 >= 10 根柱，还有历史 → 先安全展示重叠段并继续追补
  assert.deepEqual(
    resolveKlineRemoteVisibleRange({
      sortedTimes: bars,
      from: iso("2024-01-01"),
      to: bars[15]!,
      historyExhausted: false,
      minClampedBars: 10,
    }),
    { action: "need-history", range: { from: oldest, to: bars[15]! } },
  );

  // 6. 历史已耗尽：完全早于上市日 → 忽略；仅重叠 2 根 → 保底扩展到 minClampedBars
  assert.deepEqual(
    resolveKlineRemoteVisibleRange({
      sortedTimes: bars,
      from: iso("2020-01-01"),
      to: iso("2024-12-31"),
      historyExhausted: true,
    }),
    { action: "ignore" },
  );
  assert.deepEqual(
    resolveKlineRemoteVisibleRange({
      sortedTimes: bars,
      from: iso("2024-01-01"),
      to: bars[1]!,
      historyExhausted: true,
      minClampedBars: 10,
    }),
    { action: "apply", range: { from: oldest, to: bars[9]! } },
  );

  // 7. 右侧越界：完全晚于最新柱 → 忽略；仅重叠 2 根 → 向左保底扩展到 minClampedBars
  assert.deepEqual(
    resolveKlineRemoteVisibleRange({
      sortedTimes: bars,
      from: newest + 86_400,
      to: newest + 86_400 * 10,
      historyExhausted: true,
    }),
    { action: "ignore" },
  );
  assert.deepEqual(
    resolveKlineRemoteVisibleRange({
      sortedTimes: bars,
      from: bars[bars.length - 2]!,
      to: newest + 86_400 * 30,
      historyExhausted: true,
      minClampedBars: 10,
    }),
    { action: "apply", range: { from: bars[bars.length - 10]!, to: newest } },
  );

  // 8. 正常落在已加载数据内 → 原样应用
  assert.deepEqual(
    resolveKlineRemoteVisibleRange({
      sortedTimes: bars,
      from: bars[5]!,
      to: bars[20]!,
      historyExhausted: false,
    }),
    { action: "apply", range: { from: bars[5]!, to: bars[20]! } },
  );
});
