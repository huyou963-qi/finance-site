import type { MacroPayload } from "@/lib/data/types";
import { MACRO_MAX_SERIES, serializeUnifiedKeys } from "@/lib/data/macroCatalog";
import type { BuiltinTemplateOverride } from "@/lib/data/macroChartPrefs";
import type {
  MacroChartTemplate,
  MacroDerivedCalcOp,
  MacroFrequencyAdjust,
  MacroResampleMethod,
  MacroSeriesCalcConfig,
  MacroSeriesCalcConfigMap,
  MacroUnitAdjust,
} from "@/lib/data/macroPresetTemplates";
import { applyMacroDerivedValue } from "@/lib/macroDerivedCalc";
import { formatMacroDisplayNumber } from "@/lib/formatMacroValue";
import {
  macroAlignPeriodKey,
  macroPeriodKeyFromDateLabel,
  sortMacroPeriodLabels,
} from "@/lib/macroPeriodLabel";

export type MainTab = "selected" | "charts" | "templates";

export type ChartRangeCache = {
  datasetKey: string;
  range: { start: number; end: number };
};

export type ChartSidePanelTab = "settings" | "events" | "intro";

export const INTRO_WORKSPACE_TEMPLATE_ID = "__workspace__";

export const CHART_SETTINGS_MIN_PX = 200;
export const CHART_SETTINGS_MAX_FRAC = 0.65;

export const SIDEBAR_DEFAULT_PX = 320;
export const SIDEBAR_MIN_PX = 200;
export const SIDEBAR_MAX_PX = 520;

/** 已选指标 / 提取数据 上下分栏 */
export const SELECTED_PANE_DEFAULT_FRAC = 0.5;
export const SELECTED_PANE_MIN_PX = 120;
export const EXTRACT_PANE_MIN_PX = 120;
export const SELECTED_EXTRACT_SPLITTER_PX = 6;

export const EMPTY_MACRO_PAYLOAD: MacroPayload = {
  title: "",
  source: "unified",
  categories: [],
  series: [],
};

export type MdsIndicatorAttrs = {
  country: string;
  unit: string;
  frequency: string;
  source: string;
  updatedAt: string;
  range: string;
};

export const COUNTRY_ZH_BY_CODE: Record<string, string> = {
  CN: "中国",
  US: "美国",
  JP: "日本",
  DE: "德国",
  GB: "英国",
  FR: "法国",
  IN: "印度",
  BR: "巴西",
  KR: "韩国",
  RU: "俄罗斯",
  IT: "意大利",
  CA: "加拿大",
  AU: "澳大利亚",
  ES: "西班牙",
  MX: "墨西哥",
};

export const DEFAULT_SERIES_CALC_CONFIG: MacroSeriesCalcConfig = {
  op: "none",
  frequency: "keep",
  unit: "keep",
  resampleMethod: "end",
};

export type SeriesWorking = {
  key: string;
  name: string;
  categories: string[];
  data: (number | null)[];
  unit?: string | null;
};

export function buildBuiltinOverrideFromTemplate(
  tpl: MacroChartTemplate,
  patch: Partial<BuiltinTemplateOverride> = {},
): BuiltinTemplateOverride {
  return {
    name: tpl.name,
    description: tpl.description,
    introText: tpl.introText,
    introHtml: tpl.introHtml,
    selectedKeys: [...tpl.selectedKeys],
    selectedListItems: tpl.selectedListItems,
    layoutMode: tpl.layoutMode,
    slotAssignment: { ...tpl.slotAssignment },
    seriesVisualMap: { ...tpl.seriesVisualMap },
    displayConfig: tpl.displayConfig,
    seriesCalcConfigMap: tpl.seriesCalcConfigMap,
    derivedCalcs: tpl.derivedCalcs,
    chartIntroNotes: tpl.chartIntroNotes,
    indicatorIntroNotes: tpl.indicatorIntroNotes,
    updatedAtIso: new Date().toISOString(),
    ...patch,
  };
}

export function parseDateLabelToUtcMs(label: string): number | null {
  if (/^\d{4}$/.test(label)) return Date.UTC(Number(label), 0, 1);
  if (/^\d{4}-\d{2}$/.test(label)) {
    const y = Number(label.slice(0, 4));
    const m = Number(label.slice(5, 7)) - 1;
    return Date.UTC(y, m, 1);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(label)) {
    const y = Number(label.slice(0, 4));
    const m = Number(label.slice(5, 7)) - 1;
    const d = Number(label.slice(8, 10));
    return Date.UTC(y, m, d);
  }
  return null;
}

export function inferFrequencyFromLabels(labels: string[]): "日" | "周" | "月" | "季度" | "年" {
  if (labels.length < 2) return "月";
  const stamps = labels
    .map(parseDateLabelToUtcMs)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  if (stamps.length < 2) return "月";
  const days: number[] = [];
  for (let i = 1; i < stamps.length; i++) {
    days.push((stamps[i] - stamps[i - 1]) / 86_400_000);
  }
  if (days.length === 0) return "月";
  const median = days[Math.floor(days.length / 2)];
  if (median <= 2) return "日";
  if (median <= 10) return "周";
  if (median <= 45) return "月";
  if (median <= 135) return "季度";
  return "年";
}

export function buildExtractQueryFromKeys(
  keys: string[],
  allowlist: Set<string> | null,
): string {
  const fromAllowlist = serializeUnifiedKeys(new Set(keys), allowlist);
  if (fromAllowlist) return fromAllowlist;
  const prefixed = [
    ...new Set(
      keys
        .map((k) => k.trim())
        .filter((k) => /^(fred:|wb:|mds:)/.test(k)),
    ),
  ].slice(0, MACRO_MAX_SERIES);
  return prefixed.join(",");
}

export function seriesRange(categories: string[], values: (number | null)[]): string {
  let first = -1;
  let last = -1;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v !== null && Number.isFinite(v)) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0 || last < 0) return "-";
  const start = categories[first] ?? "-";
  const end = categories[last] ?? "-";
  return `${start} ~ ${end}`;
}

export function fmtIsoDate(input: string | null | undefined): string {
  if (!input) return "-";
  const t = Date.parse(input);
  if (!Number.isFinite(t)) return input.slice(0, 10);
  return new Date(t).toLocaleDateString("zh-CN");
}

export function countryNameByCode(code: string | null | undefined): string {
  if (!code) return "-";
  const normalized = code.trim().toUpperCase();
  return COUNTRY_ZH_BY_CODE[normalized] ?? normalized;
}

export function mdsRangeTextFromMetadata(meta: Record<string, unknown>): string {
  const tr = meta.timeRange;
  if (tr && typeof tr === "object" && !Array.isArray(tr)) {
    const start =
      typeof (tr as { start?: unknown }).start === "string"
        ? (tr as { start: string }).start
        : "";
    const end =
      typeof (tr as { end?: unknown }).end === "string"
        ? (tr as { end: string }).end
        : "";
    if (start || end) return `${start || "-"} ~ ${end || "-"}`;
  }
  return "-";
}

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

/** 估算文本在 12px 表格中的显示宽度（CJK 计 2 单位，其余 1 单位） */
export function estimateTableTextWidthUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    units += /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch) ? 2 : 1;
  }
  return units;
}

export function tableCellDisplayText(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "";
  return formatMacroDisplayNumber(value);
}

export function tableColumnWidthPx(units: number, minPx = 72, maxPx = 360): number {
  const px = Math.ceil(units * 6.5) + 16;
  return Math.min(maxPx, Math.max(minPx, px));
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

export function readMacroReplaceKey(): string | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  if (params.get("replace") !== "1") return null;
  const key = params.get("key")?.trim();
  return key || null;
}
