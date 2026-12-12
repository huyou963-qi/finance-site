import type { EChartsOption } from "echarts";
import {
  formatMacroDisplayNumber,
  formatMacroDisplayValue,
  normalizeMacroAxisExtent,
} from "@/lib/formatMacroValue";
import { CHART, SITE } from "@/lib/siteTheme";
import {
  DEFAULT_MACRO_CHART_DISPLAY_CONFIG,
  type SeasonalYearRange,
  MACRO_SERIES_COLOR_PALETTE,
  computePaddedValueExtent,
  defaultMacroSeriesColor,
  extractYearsFromCategories,
  lastCategoryIndexForYear,
  macroValueAxisLabel,
  resolveAppliedAxisExtent,
  type MacroChartDisplayConfig,
  type MacroChartSlice,
  type MacroSeriesVisualConfigMap,
  type MacroSlotAxisRanges,
} from "./shared";

type SeasonalFreq = "month" | "quarter";

function detectSeasonalFreq(categories: string[]): SeasonalFreq | null {
  let sawMonth = false;
  let sawDaily = false;
  let sawQuarter = false;
  for (const cat of categories) {
    const s = cat.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) sawDaily = true;
    else if (/^\d{4}-\d{2}$/.test(s)) sawMonth = true;
    else if (/^\d{4}-Q[1-4]$/i.test(s)) sawQuarter = true;
  }
  if (sawQuarter && !sawMonth && !sawDaily) return "quarter";
  if (sawMonth || sawDaily) return "month";
  return null;
}

function parseSeasonalPeriod(
  category: string,
  freq: SeasonalFreq,
): { year: string; period: number } | null {
  const s = category.trim();
  if (freq === "month") {
    const daily = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (daily) {
      const period = Number(daily[2]);
      if (period < 1 || period > 12) return null;
      return { year: daily[1]!, period };
    }
    const m = /^(\d{4})-(\d{2})$/.exec(s);
    if (!m) return null;
    const period = Number(m[2]);
    if (period < 1 || period > 12) return null;
    return { year: m[1]!, period };
  }
  const q = /^(\d{4})-Q([1-4])$/i.exec(s);
  if (!q) return null;
  return { year: q[1]!, period: Number(q[2]) };
}

/** 季节图无法渲染时的具体原因（用于 UI 提示，避免误报「请保留 1 个指标」） */
export function describeSeasonalChartEmptyReason(
  slice: MacroChartSlice | null | undefined,
  _yearCount?: number,
): string {
  if (!slice?.series?.length) {
    return "此图暂无序列，请拖入一个指标";
  }
  if (slice.series.length > 1) {
    return "季节图仅支持 1 个指标，请将其余指标移到待选集";
  }
  const freq = detectSeasonalFreq(slice.categories);
  if (!freq) {
    return "季节图需要月度或季度横轴（如 2024-01、2024-01-31、2024-Q1）；当前日期格式不支持";
  }
  const series0 = slice.series[0]!;
  let hasPoint = false;
  for (let i = 0; i < slice.categories.length; i++) {
    if (!parseSeasonalPeriod(slice.categories[i] ?? "", freq)) continue;
    const raw = series0.data[i];
    if (typeof raw === "number" && Number.isFinite(raw)) {
      hasPoint = true;
      break;
    }
  }
  if (!hasPoint) {
    return "当前指标无有效数值，请换指标或检查数据";
  }
  return "无法生成季节图，请检查数据";
}

function seasonalPeriodLabels(freq: SeasonalFreq): string[] {
  if (freq === "month") {
    return Array.from({ length: 12 }, (_, i) => `${i + 1}月`);
  }
  return ["Q1", "Q2", "Q3", "Q4"];
}

function collectFiniteSeriesValues(series: NonNullable<EChartsOption["series"]>): number[] {
  const values: number[] = [];
  const list = Array.isArray(series) ? series : [series];
  for (const s of list) {
    if (!s || typeof s !== "object" || !("data" in s)) continue;
    const data = (s as { data?: unknown }).data;
    if (!Array.isArray(data)) continue;
    for (const v of data) {
      if (typeof v === "number" && Number.isFinite(v)) values.push(v);
    }
  }
  return values;
}

/** 季节图 Y 轴：按实际数值留白，避免从 0 起算把波动压扁 */
function computeSeasonalYExtent(
  series: NonNullable<EChartsOption["series"]>,
): { min: number; max: number } | null {
  const values = collectFiniteSeriesValues(series);
  if (values.length === 0) return null;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo;
  const pad =
    span > 0
      ? span * 0.12
      : Math.max(Math.abs(hi) * 0.05, 1);
  return { min: lo - pad, max: hi + pad };
}

export const SEASONAL_YEAR_COLORS = [
  "#60a5fa",
  "#34d399",
  "#fbbf24",
  "#a78bfa",
  "#f472b6",
  "#fb923c",
  "#38bdf8",
  "#4ade80",
  "#e879f9",
  "#f87171",
  "#94a3b8",
  "#2dd4bf",
  "#c084fc",
  "#fcd34d",
  "#86efac",
];

function seasonalRows(categories: string[], data: (number | null)[], freq: SeasonalFreq) {
  const periodCount = freq === "month" ? 12 : 4;
  const byYear = new Map<string, Array<number | null>>();

  for (let i = 0; i < categories.length; i++) {
    const parsed = parseSeasonalPeriod(categories[i] ?? "", freq);
    if (!parsed) continue;
    const raw = data[i];
    // 对齐其他指标时补出的空日期不能覆盖本月最后一个有效值。
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    let row = byYear.get(parsed.year);
    if (!row) {
      row = Array.from({ length: periodCount }, () => null);
      byYear.set(parsed.year, row);
    }
    row[parsed.period - 1] = raw;
  }

  return byYear;
}

export function seasonalDataYears(categories: string[], data: (number | null)[]): string[] {
  const freq = detectSeasonalFreq(categories);
  return freq ? [...seasonalRows(categories, data, freq).keys()].sort() : [];
}

export function selectSeasonalYears(years: string[], count: number, range?: SeasonalYearRange) {
  const sorted = [...years].sort();
  return range
    ? sorted.filter((year) => year >= range.start && year <= range.end)
    : sorted.slice(-Math.max(2, Math.min(15, Math.floor(count))));
}

export function macroSliceToSeasonalChartOption(
  slice: MacroChartSlice,
  yearCount: number,
  opts?: {
    yearRange?: SeasonalYearRange;
    compact?: boolean;
    seriesVisualMap?: MacroSeriesVisualConfigMap;
    displayConfig?: MacroChartDisplayConfig;
    axisRanges?: MacroSlotAxisRanges;
  },
): EChartsOption | null {
  const series0 = slice.series[0];
  if (!series0) return null;

  const freq = detectSeasonalFreq(slice.categories);
  if (!freq) return null;

  const periodCount = freq === "month" ? 12 : 4;
  const periodLabels = seasonalPeriodLabels(freq);
  const byYear = seasonalRows(slice.categories, series0.data, freq);
  const selectedYears = selectSeasonalYears([...byYear.keys()], yearCount, opts?.yearRange);
  if (!selectedYears.length) return null;
  const avgYears = selectedYears.slice(0, -1);

  const visualMap = opts?.seriesVisualMap ?? {};
  const display = { ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG, ...(opts?.displayConfig ?? {}) };
  const compact = opts?.compact ?? false;
  const cfg = visualMap[series0.key ?? series0.name] ?? {};
  const baseColor = cfg.color ?? CHART.seriesDefault;
  const lineWidth = Math.max(0.5, cfg.lineWidth ?? display.lineWidth);

  const chartSeries: NonNullable<EChartsOption["series"]> = selectedYears.map((year, yi) => {
    const row = byYear.get(year) ?? Array.from({ length: periodCount }, () => null);
    const isLatest = yi === selectedYears.length - 1;
    const color = SEASONAL_YEAR_COLORS[yi % SEASONAL_YEAR_COLORS.length] ?? baseColor;
    return {
      name: `${year}年`,
      type: "line" as const,
      connectNulls: true,
      showSymbol: display.showSymbols,
      symbolSize: Math.max(2, cfg.symbolSize ?? display.symbolSize),
      smooth: display.lineSmooth,
      lineStyle: {
        color,
        width: isLatest ? Math.max(lineWidth, 2.2) : lineWidth,
      },
      itemStyle: { color },
      data: row,
    };
  });

  if (avgYears.length > 0) {
    const avgData = Array.from({ length: periodCount }, (_, pi) => {
      const vals: number[] = [];
      for (const year of avgYears) {
        const v = byYear.get(year)?.[pi];
        if (typeof v === "number" && Number.isFinite(v)) vals.push(v);
      }
      if (vals.length === 0) return null;
      return vals.reduce((a, b) => a + b, 0) / vals.length;
    });
    chartSeries.push({
      name: `前${avgYears.length}年均值`,
      type: "line",
      connectNulls: true,
      showSymbol: false,
      smooth: display.lineSmooth,
      lineStyle: {
        color: "#f59e0b",
        width: Math.max(lineWidth, 2),
        type: "dashed",
      },
      itemStyle: { color: "#f59e0b" },
      data: avgData,
    });
  }

  const axisRanges = opts?.axisRanges;
  const autoLeftExtent = computeSeasonalYExtent(chartSeries);
  const leftExtent =
    resolveAppliedAxisExtent(axisRanges?.left, autoLeftExtent) ??
    (autoLeftExtent
      ? { ...normalizeMacroAxisExtent(autoLeftExtent), scale: true as const }
      : null);
  const titleText = slice.title?.trim() || undefined;

  return {
    title: titleText
      ? {
          text: titleText,
          left: "center",
          textStyle: {
            color: CHART.text,
            fontSize: compact ? 11 : 13,
            fontWeight: "normal",
          },
        }
      : undefined,
    backgroundColor: "transparent",
    color: [...MACRO_SERIES_COLOR_PALETTE],
    textStyle: { color: CHART.text, fontSize: compact ? 11 : 12 },
    tooltip: display.showTooltip
      ? {
          trigger: "axis",
          textStyle: { fontSize: compact ? 10 : 12 },
          valueFormatter: (value) => formatMacroDisplayValue(value),
        }
      : { show: false },
    legend: display.showLegend
      ? {
          type: chartSeries.length > 6 ? "scroll" : "plain",
          data: chartSeries.map((s) => (typeof s === "object" && s && "name" in s ? String(s.name) : "")),
          textStyle: { color: CHART.muted, fontSize: compact ? 10 : 11 },
          ...(display.legendPosition === "top"
            ? { top: compact ? 2 : 4 }
            : { bottom: compact ? 2 : 4 }),
          width: "92%",
          left: "center",
        }
      : { show: false },
    grid: {
      left: compact ? 44 : 56,
      right: compact ? 26 : 32,
      top: compact ? 40 : 56,
      bottom: compact ? 48 : 62,
    },
    xAxis: {
      type: "category",
      data: periodLabels,
      boundaryGap: false,
      axisLabel: { color: CHART.muted, fontSize: display.xLabelFontSize },
    },
    yAxis: {
      type: "value",
      ...(leftExtent ? { min: leftExtent.min, max: leftExtent.max, scale: true } : { scale: true }),
      splitLine: display.showGridLines ? { lineStyle: { color: CHART.grid } } : { show: false },
      axisLabel: macroValueAxisLabel(display.yLabelFontSize),
    },
    series: chartSeries,
  };
}

export function macroSliceToPieChartOption(
  slice: MacroChartSlice,
  year: string,
  opts?: {
    compact?: boolean;
    seriesVisualMap?: MacroSeriesVisualConfigMap;
    displayConfig?: MacroChartDisplayConfig;
  },
): EChartsOption | null {
  const idx = lastCategoryIndexForYear(slice.categories, year);
  if (idx < 0) return null;

  const visualMap = opts?.seriesVisualMap ?? {};
  const display = { ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG, ...(opts?.displayConfig ?? {}) };
  const compact = opts?.compact ?? false;

  const data = slice.series
    .map((s) => {
      const k = s.key ?? s.name;
      const raw = s.data[idx];
      const value = typeof raw === "number" && Number.isFinite(raw) ? raw : null;
      if (value === null || value === 0) return null;
      const cfg = visualMap[k];
      return {
        name: s.name,
        value: Math.abs(value),
        ...(cfg?.color ? { itemStyle: { color: cfg.color } } : {}),
      };
    })
    .filter((x): x is { name: string; value: number; itemStyle?: { color: string } } => x !== null);

  if (data.length === 0) return null;

  const titleText = slice.title ? `${slice.title}（${year}年）` : null;

  return {
    title: titleText
      ? {
          text: titleText,
          left: "center",
          textStyle: {
            color: CHART.text,
            fontSize: compact ? 11 : 13,
            fontWeight: "normal",
          },
        }
      : undefined,
    backgroundColor: "transparent",
    color: [...MACRO_SERIES_COLOR_PALETTE],
    textStyle: { color: CHART.text, fontSize: compact ? 11 : 12 },
    tooltip: display.showTooltip
      ? {
          trigger: "item",
          textStyle: { fontSize: compact ? 10 : 12 },
          formatter: (params) => {
            const p = params as { name?: string; value?: number; percent?: number };
            const v = formatMacroDisplayValue(p.value);
            const pct =
              typeof p.percent === "number" && Number.isFinite(p.percent)
                ? p.percent.toFixed(1)
                : "";
            return pct ? `${p.name ?? ""}: ${v} (${pct}%)` : `${p.name ?? ""}: ${v}`;
          },
        }
      : { show: false },
    legend: display.showLegend
      ? {
          type: data.length > 6 ? "scroll" : "plain",
          orient: "vertical",
          left: compact ? 4 : 8,
          top: "middle",
          textStyle: { color: CHART.muted, fontSize: compact ? 10 : 11 },
        }
      : { show: false },
    series: [
      {
        name: titleText ?? `${year}年`,
        type: "pie",
        radius: compact ? ["32%", "58%"] : ["38%", "66%"],
        center: display.showLegend ? ["58%", "52%"] : ["50%", "52%"],
        avoidLabelOverlap: true,
        itemStyle: {
          borderRadius: 4,
          borderColor: SITE.bg,
          borderWidth: 1,
        },
        label: {
          color: "#cbd5e1",
          fontSize: compact ? 10 : 11,
          formatter: "{b}\n{d}%",
        },
        emphasis: {
          label: { fontSize: compact ? 11 : 12, fontWeight: "bold" },
        },
        data,
      },
    ],
  };
}

