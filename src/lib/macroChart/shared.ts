import type { MacroPayload } from "@/lib/data/types";
import { formatMacroDisplayValue, normalizeMacroAxisExtent } from "@/lib/formatMacroValue";
import { CHART } from "@/lib/siteTheme";
import type { UsFiscalViewId } from "@/lib/data/usFiscalViewTypes";

export type SeasonalYearRange = { start: string; end: string };

export type MacroChartSlice = Pick<MacroPayload, "categories" | "series"> & {
  title?: string;
};

export type MacroSeriesAxis = "left" | "right";
export type MacroSeriesChartType =
  | "line"
  | "bar"
  | "area"
  | "stackArea"
  | "stackBar"
  | "stepLine"
  | "scatter"
  | "dashedLine";

export type MacroSeriesVisualConfig = {
  axis?: MacroSeriesAxis;
  /** 显示时将该指标取相反数，与同侧指标共用数值轴；不修改源数据 */
  inverse?: boolean;
  chartType?: MacroSeriesChartType;
  color?: string;
  showEndLabel?: boolean;
  stackGroup?: string;
  /** Keep missing observations visibly discontinuous when the source requires it. */
  connectNulls?: boolean;
  smooth?: boolean;
  showSymbol?: boolean;
  lineWidth?: number;
  /** 单条柱状/堆叠柱状序列的显式柱宽（像素，2–40）；未设时按全局柱宽与有效密度自动计算 */
  barWidth?: number;
  opacity?: number;
  symbolSize?: number;
};

export type MacroSeriesVisualConfigMap = Record<string, MacroSeriesVisualConfig>;

/**
 * 宏观时序图的稳定默认调色板。
 *
 * 不依赖 ECharts 的隐式主题默认值：图表渲染和「单图设置」色块必须共同使用
 * 这一映射，否则未显式配置颜色的指标会在设置面板中显示成错误的灰色。
 */
export const MACRO_SERIES_COLOR_PALETTE = [
  "#5470c6",
  "#91cc75",
  "#fac858",
  "#ee6666",
  "#73c0de",
  "#3ba272",
  "#fc8452",
  "#9a60b4",
  "#ea7ccc",
] as const;

export function defaultMacroSeriesColor(seriesIndex: number): string {
  const safeIndex = Number.isFinite(seriesIndex) ? Math.max(0, Math.floor(seriesIndex)) : 0;
  return MACRO_SERIES_COLOR_PALETTE[safeIndex % MACRO_SERIES_COLOR_PALETTE.length]!;
}

export type MacroLegendPosition = "bottom" | "top";
export type MacroChartSlotMode =
  | "timeSeries"
  | "pie"
  | "seasonal"
  | "waterfall"
  | "heatmap"
  | "xyScatter"
  | "boxplot"
  | "radar"
  | "cpiMomMatrix"
  | "cnCpiMomMatrix"
  | "cotReport"
  | "usFiscal";

/** 自带数据源的表格槽位（CPI 环比表 / 期货持仓表）：不需要拖入指标 */
export function isSelfFetchingSlotMode(mode: MacroChartSlotMode | undefined): boolean {
  return (
    mode === "cpiMomMatrix" ||
    mode === "cnCpiMomMatrix" ||
    mode === "cotReport" ||
    mode === "usFiscal"
  );
}

export const DEFAULT_SEASONAL_YEAR_COUNT = 5;

/** 非时序槽位：禁用画线、十字准星联动，并使用全样本（非缩放窗口） */
export function isAltMacroSlotMode(mode: MacroChartSlotMode): boolean {
  return mode !== "timeSeries";
}

export type MacroAxisRangeMode = "auto" | "manual";

export type MacroAxisRange = {
  mode?: MacroAxisRangeMode;
  min?: number;
  max?: number;
};

export type MacroSlotAxisRanges = {
  left?: MacroAxisRange;
  right?: MacroAxisRange;
};

export type MacroChartDisplayConfig = {
  showLegend: boolean;
  legendPosition: MacroLegendPosition;
  showGridLines: boolean;
  showTooltip: boolean;
  xLabelRotate: number;
  xLabelFontSize: number;
  yLabelFontSize: number;
  lineSmooth: boolean;
  showSymbols: boolean;
  lineWidth: number;
  areaOpacity: number;
  barMaxWidth: number;
  symbolSize: number;
  endLabelDecimals: number;
  /** FRED 风格：叠加美国 NBER 衰退灰带（时序图） */
  showRecessionShading?: boolean;
  /** 量化 Regime 的 Dalio 四象限色带（直接读取 mds.MacroRegime） */
  showRegimeShading?: boolean;
  /** 各图槽展示模式，默认时序图 */
  slotModes?: Partial<Record<number, MacroChartSlotMode>>;
  slotFiscalViews?: Partial<Record<number, UsFiscalViewId>>;
  /** 饼图各槽使用的年份（如 "2024"） */
  slotPieYears?: Partial<Record<number, string>>;
  /** 瀑布图各槽使用的年份 */
  slotWaterfallYears?: Partial<Record<number, string>>;
  /** 雷达图各槽使用的年份 */
  slotRadarYears?: Partial<Record<number, string>>;
  /** 固定起止年份（含两端），未设置时沿用旧模板的近年数量 */
  slotSeasonalYearRanges?: Partial<Record<number, SeasonalYearRange>>;
  slotSeasonalYearCount?: Partial<Record<number, number>>;
  /** 各图槽自定义标题（留空则用默认「图 N」或单图时的数据标题） */
  slotTitles?: Partial<Record<number, string>>;
  /** 各图槽是否在图表上显示标题，默认 true */
  slotShowTitles?: Partial<Record<number, boolean>>;
  /** 各图槽是否为全部指标显示最新值标签；未设置时沿用各指标配置 */
  slotShowEndLabels?: Partial<Record<number, boolean>>;
  /** 各图槽是否隐藏（不绘制），默认 false；隐藏后图表区按剩余图数自动收敛布局 */
  slotHidden?: Partial<Record<number, boolean>>;
  /** 各图槽左右 Y 轴范围（时序图 / 季节图） */
  slotAxisRanges?: Partial<Record<number, MacroSlotAxisRanges>>;
  /** 各图槽内的指标展示顺序（同时控制曲线、图例及顺序敏感图形） */
  slotSeriesOrder?: Partial<Record<number, string[]>>;
};

export function resolveSlotAxisRanges(
  displayConfig: MacroChartDisplayConfig | undefined,
  slot: number,
): MacroSlotAxisRanges | undefined {
  return displayConfig?.slotAxisRanges?.[slot];
}

export function computePaddedValueExtent(
  values: number[],
  padRatio = 0.06,
): { min: number; max: number } | null {
  if (values.length === 0) return null;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo;
  const pad = span > 0 ? span * padRatio : Math.max(Math.abs(hi) * 0.05, 1);
  let min = lo - pad;
  let max = hi + pad;
  // 全非负 / 全非正时不要把轴跨过 0（堆叠柱尤其需要从 0 起）
  if (lo >= 0) min = Math.max(0, min);
  if (hi <= 0) max = Math.min(0, max);
  return { min, max };
}

export function macroSeriesDisplayData(
  data: MacroChartSlice["series"][number]["data"],
  cfg: MacroSeriesVisualConfig | undefined,
) {
  return cfg?.inverse
    ? data.map((value) =>
        typeof value === "number" && Number.isFinite(value)
          ? (value === 0 ? 0 : -value)
          : value,
      )
    : data;
}

export const STACK_CHART_TYPES = new Set<MacroSeriesChartType>(["stackBar", "stackArea"]);

/** 从图内序列收集某侧 Y 轴上的有效数值（堆叠序列按类目求和） */
export function collectSeriesValuesOnAxis(
  slice: MacroChartSlice,
  visualMap: MacroSeriesVisualConfigMap,
  axis: "left" | "right",
): number[] {
  const values: number[] = [];
  const stackGroups = new Map<string, Array<Array<number | null | undefined>>>();

  for (const s of slice.series) {
    const k = s.key ?? s.name;
    const cfg = visualMap[k];
    const onRight = cfg?.axis === "right";
    if (axis === "left" ? onRight : !onRight) continue;

    const data = macroSeriesDisplayData(s.data, cfg);
    const chartType = cfg?.chartType ?? "line";
    if (STACK_CHART_TYPES.has(chartType)) {
      const group = cfg?.stackGroup ?? `stack-${axis}`;
      const list = stackGroups.get(group) ?? [];
      list.push(data);
      stackGroups.set(group, list);
      continue;
    }

    for (const v of data) {
      if (typeof v === "number" && Number.isFinite(v)) values.push(v);
    }
  }

  for (const seriesList of stackGroups.values()) {
    const len = seriesList.reduce((m, d) => Math.max(m, d.length), 0);
    for (let i = 0; i < len; i++) {
      let positive = 0;
      let negative = 0;
      let any = false;
      for (const data of seriesList) {
        const v = data[i];
        if (typeof v === "number" && Number.isFinite(v)) {
          if (v >= 0) positive += v;
          else negative += v;
          any = true;
        }
      }
      if (any) {
        // ECharts 默认同号堆叠，正负值不能相互抵消。
        values.push(positive, negative);
      }
    }
  }

  return values;
}

export function computeAxisExtentFromSlice(
  slice: MacroChartSlice,
  visualMap: MacroSeriesVisualConfigMap,
  axis: "left" | "right",
): { min: number; max: number } | null {
  const extent = computePaddedValueExtent(collectSeriesValuesOnAxis(slice, visualMap, axis));
  const hasInverse = slice.series.some((s) => {
    const cfg = visualMap[s.key ?? s.name];
    return (cfg?.axis ?? "left") === axis && cfg?.inverse;
  });
  if (extent && hasInverse && extent.min < 0 && extent.max > 0) {
    const bound = Math.max(Math.abs(extent.min), Math.abs(extent.max));
    return { min: -bound, max: bound };
  }
  return extent;
}

export function resolveAppliedAxisExtent(
  range: MacroAxisRange | undefined,
  autoExtent: { min: number; max: number } | null,
): { min: number; max: number; scale: true } | null {
  const mode = range?.mode ?? "auto";
  if (mode === "manual") {
    const min = range?.min;
    const max = range?.max;
    if (typeof min === "number" && Number.isFinite(min) && typeof max === "number" && Number.isFinite(max)) {
      if (min < max) return { min, max, scale: true as const };
    }
    return null;
  }
  if (autoExtent) {
    const { min, max } = normalizeMacroAxisExtent(autoExtent);
    return { min, max, scale: true as const };
  }
  return null;
}

export function macroValueAxisLabel(fontSize: number) {
  return {
    color: CHART.muted,
    fontSize,
    formatter: (value: number) => formatMacroDisplayValue(value),
  };
}

/** 该图槽是否被用户关闭显示 */
export function isMacroSlotHidden(
  displayConfig: MacroChartDisplayConfig | undefined,
  slot: number,
): boolean {
  return displayConfig?.slotHidden?.[slot] === true;
}

/** 当前布局下实际要绘制的图槽下标（升序） */
export function visibleMacroSlots(
  layoutMode: number,
  displayConfig?: MacroChartDisplayConfig,
): number[] {
  const slots: number[] = [];
  for (let slot = 0; slot < layoutMode; slot += 1) {
    if (!isMacroSlotHidden(displayConfig, slot)) slots.push(slot);
  }
  return slots;
}

/**
 * 按「实际绘制的图数」收敛网格布局：
 * 6→6、5→6（保持 2x3 不塌陷）、4→4、3→3、2→2、1→1。
 */
export function effectiveMacroLayoutMode(
  layoutMode: 1 | 2 | 3 | 4 | 5 | 6,
  visibleCount: number,
): 1 | 2 | 3 | 4 | 5 | 6 {
  if (visibleCount >= layoutMode) return layoutMode;
  if (visibleCount <= 1) return 1;
  if (visibleCount === 5) return 6;
  return visibleCount as 1 | 2 | 3 | 4 | 5 | 6;
}

/** 解析图槽在图表上显示的标题；返回 undefined 表示不显示 */
export function resolveMacroSlotTitle(
  slot: number,
  layoutMode: number,
  displayConfig?: MacroChartDisplayConfig,
  options?: { seriesLabel?: string },
): string | undefined {
  const cfg = { ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG, ...(displayConfig ?? {}) };
  const show = cfg.slotShowTitles?.[slot] ?? true;
  if (!show) return undefined;
  const custom = cfg.slotTitles?.[slot]?.trim();
  if (custom) return custom;
  if (layoutMode === 1 && slot === 0) {
    const label = options?.seriesLabel?.trim();
    return label || undefined;
  }
  if (layoutMode > 1) return `图 ${slot + 1}`;
  return undefined;
}

export const DEFAULT_MACRO_CHART_DISPLAY_CONFIG: MacroChartDisplayConfig = {
  showLegend: true,
  legendPosition: "bottom",
  showGridLines: true,
  showTooltip: true,
  xLabelRotate: 30,
  xLabelFontSize: 11,
  yLabelFontSize: 11,
  lineSmooth: true,
  showSymbols: false,
  lineWidth: 1.8,
  areaOpacity: 0.22,
  barMaxWidth: 22,
  symbolSize: 7,
  endLabelDecimals: 2,
  showRecessionShading: false,
  showRegimeShading: false,
};

export function yearFromCategoryLabel(label: string): string | null {
  const m = /^(\d{4})/.exec(label.trim());
  return m ? m[1]! : null;
}

export function extractYearsFromCategories(categories: string[]): string[] {
  const years = new Set<string>();
  for (const cat of categories) {
    const y = yearFromCategoryLabel(cat);
    if (y) years.add(y);
  }
  return [...years].sort((a, b) => b.localeCompare(a));
}

export function lastCategoryIndexForYear(categories: string[], year: string): number {
  let last = -1;
  for (let i = 0; i < categories.length; i++) {
    if (yearFromCategoryLabel(categories[i] ?? "") === year) last = i;
  }
  return last;
}

export function resolveSlotSnapshotYear(
  categories: string[],
  slotYears: Partial<Record<number, string>> | undefined,
  slot: number,
): string | null {
  const years = extractYearsFromCategories(categories);
  if (years.length === 0) return null;
  const picked = slotYears?.[slot]?.trim();
  if (picked && years.includes(picked)) return picked;
  return years[0] ?? null;
}

export function resolveSlotPieYear(
  categories: string[],
  slotPieYears: Partial<Record<number, string>> | undefined,
  slot: number,
): string | null {
  return resolveSlotSnapshotYear(categories, slotPieYears, slot);
}

export function resolveSlotWaterfallYear(
  categories: string[],
  slotWaterfallYears: Partial<Record<number, string>> | undefined,
  slot: number,
): string | null {
  return resolveSlotSnapshotYear(categories, slotWaterfallYears, slot);
}

export function resolveSlotRadarYear(
  categories: string[],
  slotRadarYears: Partial<Record<number, string>> | undefined,
  slot: number,
): string | null {
  return resolveSlotSnapshotYear(categories, slotRadarYears, slot);
}

export function resolveSlotSeasonalYearCount(
  slotSeasonalYearCount: Partial<Record<number, number>> | undefined,
  slot: number,
): number {
  const raw = slotSeasonalYearCount?.[slot];
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.max(2, Math.min(15, Math.floor(raw)));
  }
  return DEFAULT_SEASONAL_YEAR_COUNT;
}

