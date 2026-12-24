import type { MacroSeriesCalcOp } from "@/lib/data/macroPresetTemplates";
import {
  isDailyMacroPeriodAxis,
  macroAlignPeriodKey,
  parseMacroDateLabelToUtcMs,
} from "@/lib/macroPeriodLabel";

const DAY_MS = 86_400_000;
const SUB_MONTHLY_YOY_TOLERANCE_DAYS = 4;

function previousYearKey(label: string): string | null {
  const key = macroAlignPeriodKey(label);
  const quarter = /^(\d{4})-Q([1-4])$/i.exec(key);
  if (quarter) return `${Number(quarter[1]) - 1}-Q${quarter[2]}`;
  if (/^\d{4}$/.test(key)) return String(Number(key) - 1);
  const time = parseMacroDateLabelToUtcMs(key);
  if (time == null) return null;
  const date = new Date(time);
  const year = date.getUTCFullYear() - 1;
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  // Clamp Feb 29 on leap years to Feb 28 of the prior non-leap year instead of overflowing to Mar 1.
  const lastDayOfMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const clamped = new Date(Date.UTC(year, month, Math.min(day, lastDayOfMonth)));
  return clamped.toISOString().slice(0, 10);
}

function findNearestSubMonthlyPrior(
  entries: ReadonlyArray<{ ms: number; value: number }>,
  targetMs: number,
  maxDiffMs: number,
): number | null {
  let lo = 0;
  let hi = entries.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const midMs = entries[mid]!.ms;
    if (midMs === targetMs) return entries[mid]!.value;
    if (midMs < targetMs) lo = mid + 1;
    else hi = mid - 1;
  }
  const before = hi >= 0 ? entries[hi]! : null;
  const after = lo < entries.length ? entries[lo]! : null;
  const beforeDiff = before ? targetMs - before.ms : Infinity;
  const afterDiff = after ? after.ms - targetMs : Infinity;
  // Prefer the nearest observation within tolerance; on a tie prefer the earlier date.
  if (beforeDiff <= afterDiff && beforeDiff <= maxDiffMs) return before!.value;
  if (afterDiff <= maxDiffMs) return after!.value;
  return null;
}

/** Apply a series transform with calendar-aware YoY matching. */
export function applyMacroSeriesOp(
  categories: string[],
  values: (number | null)[],
  op: MacroSeriesCalcOp,
): (number | null)[] {
  if (op === "none") return [...values];
  if (op === "cumsum") {
    let acc = 0;
    return values.map((value) => {
      if (value == null || !Number.isFinite(value)) return null;
      acc += value;
      return acc;
    });
  }
  const byCategory = new Map(categories.map((category, index) => [macroAlignPeriodKey(category), values[index] ?? null]));
  const subMonthly = op === "yoy" && isDailyMacroPeriodAxis(categories);
  const subMonthlyEntries = subMonthly
    ? categories
        .map((category, index) => {
          const val = values[index];
          const ms = parseMacroDateLabelToUtcMs(macroAlignPeriodKey(category));
          return val != null && Number.isFinite(val) && ms != null ? { ms, value: val } : null;
        })
        .filter((entry): entry is { ms: number; value: number } => entry != null)
        .sort((a, b) => a.ms - b.ms)
    : [];
  return values.map((value, index) => {
    if (value == null || !Number.isFinite(value)) return null;
    const previous = index > 0 ? values[index - 1] : null;
    if (op === "diff") return previous == null || !Number.isFinite(previous) ? null : value - previous;
    if (op === "pctChange") return previous == null || !Number.isFinite(previous) || previous === 0 ? null : ((value - previous) / Math.abs(previous)) * 100;
    if (op === "logReturn") {
      return previous == null || !Number.isFinite(previous) || previous <= 0 || value <= 0
        ? null
        : Math.log(value / previous) * 100;
    }
    if (op === "yoy") {
      const priorKey = previousYearKey(categories[index]!);
      let prior = priorKey ? byCategory.get(priorKey) ?? null : null;
      if ((prior == null || !Number.isFinite(prior)) && subMonthly && priorKey) {
        const targetMs = parseMacroDateLabelToUtcMs(priorKey);
        if (targetMs != null) {
          prior = findNearestSubMonthlyPrior(
            subMonthlyEntries,
            targetMs,
            SUB_MONTHLY_YOY_TOLERANCE_DAYS * DAY_MS,
          );
        }
      }
      return prior == null || !Number.isFinite(prior) || prior === 0 ? null : ((value - prior) / Math.abs(prior)) * 100;
    }
    return value;
  });
}
