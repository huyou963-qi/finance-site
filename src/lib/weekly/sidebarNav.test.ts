import assert from "node:assert/strict";
import test from "node:test";
import type { WeeklyReportListItem } from "@/lib/data/weeklyReports";
import {
  buildSidebarDisplayList,
  findLatestInPreviousMonth,
  findLatestInPreviousQuarter,
  findReportForIsoWeek,
  isoWeekValueToFriday,
  regimeShort,
  weekEndingToIsoWeekValue,
} from "./sidebarNav";

function item(id: string, weekEnding: string): WeeklyReportListItem {
  return {
    id,
    slug: id,
    meta: {
      title: id,
      weekEnding,
      regime: "Goldilocks / Risk-on",
    },
  } as unknown as WeeklyReportListItem;
}

test("regimeShort extracts leading regime label", () => {
  assert.equal(regimeShort("Goldilocks / Risk-on"), "Goldilocks");
  assert.equal(regimeShort("Stagflation"), "Stagflation");
});

test("weekEndingToIsoWeekValue and isoWeekValueToFriday round-trip across year boundaries", () => {
  assert.equal(weekEndingToIsoWeekValue("2026-01-02"), "2026-W01");
  assert.equal(isoWeekValueToFriday("2026-W01"), "2026-01-02");
  assert.equal(isoWeekValueToFriday("2026-W52"), "2026-12-25");
  assert.equal(isoWeekValueToFriday("invalid"), null);
  assert.equal(isoWeekValueToFriday("2026-W00"), null);
});

test("findReportForIsoWeek matches exact Friday or falls back to same ISO week", () => {
  const list = [item("w52-thu", "2026-12-24"), item("w51-fri", "2026-12-18")];
  assert.equal(findReportForIsoWeek(list, "2026-W51")?.id, "w51-fri");
  assert.equal(findReportForIsoWeek(list, "2026-W52")?.id, "w52-thu");
  assert.equal(findReportForIsoWeek(list, "2026-W40"), null);
});

test("findLatestInPreviousMonth and findLatestInPreviousQuarter handle January/Q1 rollovers", () => {
  const list = [
    item("jan", "2026-01-16"),
    item("dec", "2025-12-26"),
    item("nov", "2025-11-28"),
    item("sep", "2025-09-26"),
  ];
  const refJan = new Date("2026-01-20T00:00:00Z");
  assert.equal(findLatestInPreviousMonth(list, refJan)?.id, "dec");
  assert.equal(findLatestInPreviousQuarter(list, refJan)?.id, "dec");
  const refOct = new Date("2025-10-15T00:00:00Z");
  assert.equal(findLatestInPreviousQuarter(list, refOct)?.id, "sep");
});

test("buildSidebarDisplayList pins selected report when outside recent window", () => {
  const list = Array.from({ length: 10 }, (_, i) => item(`r${i}`, `2026-01-${String(28 - i).padStart(2, "0")}`));
  const pinned = buildSidebarDisplayList(list, "r9", 4);
  assert.equal(pinned.pinnedOutsideRecent, true);
  assert.deepEqual(
    pinned.items.map((r) => r.id),
    ["r9", "r0", "r1", "r2"],
  );
  const inWindow = buildSidebarDisplayList(list, "r1", 4);
  assert.equal(inWindow.pinnedOutsideRecent, false);
  assert.equal(inWindow.items.length, 4);
});
