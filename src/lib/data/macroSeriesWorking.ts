import type {
  MacroDerivedCalcOp,
  MacroFrequencyAdjust,
  MacroResampleMethod,
  MacroSeriesCalcConfig,
  MacroSeriesCalcConfigMap,
  MacroUnitAdjust,
} from "@/lib/data/macroPresetTemplates";
import { applyMacroDerivedValue } from "@/lib/macroDerivedCalc";
import {
  macroAlignPeriodKey,
  macroPeriodKeyFromDateLabel,
  sortMacroPeriodLabels,
} from "@/lib/macroPeriodLabel";

export const DEFAULT_SERIES_CALC_CONFIG: MacroSeriesCalcConfig = {
  op: "none",
  frequency: "keep",
  unit: "keep",
  resampleMethod: "end",
};

/**
 * `fred:<ID>::yoy` / `::mom` 变体键在 **无显式 calc** 时的默认变换。
 * 目录里以「同比 / 环比」形态呈现的条目（如 CPI 分项）靠此在选中后即算同比，
 * 而非退回原始指数。模板里显式配置了 calc 的键不受影响（显式优先）。
 */
export function inferVariantCalc(key: string): Partial<MacroSeriesCalcConfig> | null {
  if (!key.includes("::")) return null;
  const variant = key.split("::").pop()?.trim().toLowerCase();
  if (variant === "yoy") return { op: "yoy", frequency: "month" };
  if (variant === "mom" || variant === "pct" || variant === "pctchange") {
    return { op: "pctChange", frequency: "month" };
  }
  return null;
}

export function resolveSeriesCalcConfig(
  key: string,
  map: MacroSeriesCalcConfigMap,
): MacroSeriesCalcConfig {
  const explicit = map[key];
  if (explicit) return { ...DEFAULT_SERIES_CALC_CONFIG, ...explicit };
  const inferred = inferVariantCalc(key);
  if (inferred) return { ...DEFAULT_SERIES_CALC_CONFIG, ...inferred };
  return { ...DEFAULT_SERIES_CALC_CONFIG };
}

export function applyUnitAdjust(value: number | null, unit: MacroUnitAdjust): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  if (unit === "x0.01") return value * 0.01;
  if (unit === "x100") return value * 100;
  return value;
}

export function resampleSeries(
  categories: string[],
  data: (number | null)[],
  target: MacroFrequencyAdjust,
  method: MacroResampleMethod,
): { categories: string[]; data: (number | null)[] } {
  if (target === "keep") return { categories: [...categories], data: [...data] };
  const buckets = new Map<string, number[]>();
  for (let i = 0; i < categories.length; i++) {
    const v = data[i];
    if (v == null || !Number.isFinite(v)) continue;
    const bucket = macroPeriodKeyFromDateLabel(categories[i]!, target);
    const arr = buckets.get(bucket) ?? [];
    arr.push(v);
    buckets.set(bucket, arr);
  }
  const outCats = sortMacroPeriodLabels([...buckets.keys()]);
  return {
    categories: outCats,
    data: outCats.map((x) => {
      const vals = buckets.get(x) ?? [];
      if (vals.length === 0) return null;
      if (method === "start") return vals[0] ?? null;
      if (method === "end") return vals[vals.length - 1] ?? null;
      if (method === "sum") return vals.reduce((acc, n) => acc + n, 0);
      if (method === "min") return Math.min(...vals);
      if (method === "max") return Math.max(...vals);
      if (method === "avg") {
        const sum = vals.reduce((acc, n) => acc + n, 0);
        return sum / vals.length;
      }
      return vals[vals.length - 1] ?? null;
    }),
  };
}

export function seriesToAlignedValueMap(
  categories: string[],
  data: (number | null)[],
): Map<string, number | null> {
  const m = new Map<string, number | null>();
  for (let i = 0; i < categories.length; i++) {
    const v = data[i];
    if (v == null || !Number.isFinite(v)) continue;
    m.set(macroAlignPeriodKey(categories[i]!), v);
  }
  return m;
}

export type SeriesWorking = {
  key: string;
  name: string;
  categories: string[];
  data: (number | null)[];
  unit?: string | null;
};

export function collectAlignedPeriodKeys(seriesList: SeriesWorking[]): string[] {
  const keys = new Set<string>();
  for (const s of seriesList) {
    for (let i = 0; i < s.categories.length; i++) {
      const v = s.data[i];
      if (v == null || !Number.isFinite(v)) continue;
      keys.add(macroAlignPeriodKey(s.categories[i]!));
    }
  }
  return sortMacroPeriodLabels([...keys]);
}

export function deriveSeries(
  left: SeriesWorking,
  right: SeriesWorking,
  op: MacroDerivedCalcOp,
  name: string,
  key: string,
  options?: { leftScale?: number; rightScale?: number; scale?: number },
): SeriesWorking {
  const leftMap = seriesToAlignedValueMap(left.categories, left.data);
  const rightMap = seriesToAlignedValueMap(right.categories, right.data);
  const cats = collectAlignedPeriodKeys([left, right]);
  const vals = cats.map((c) => {
    const a = leftMap.get(c) ?? null;
    const b = rightMap.get(c) ?? null;
    if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return null;
    return applyMacroDerivedValue(a, b, op, options);
  });
  return { key, name, categories: cats, data: vals };
}
