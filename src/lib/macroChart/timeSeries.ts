import type { EChartsOption } from "echarts";
import {
  markAreaDataForCategories,
  NBER_RECESSION_MARK_AREA_STYLE,
  type NberRecessionBand,
} from "@/lib/data/nberRecessionBands";
import {
  macroRegimeMarkAreaData,
  MACRO_REGIME_MARK_AREA_STYLE,
  MACRO_REGIME_VISUALS,
  type MacroRegimeBand,
} from "@/lib/data/macroRegimeBands";
import { formatMacroDisplayNumber, formatMacroDisplayValue } from "@/lib/formatMacroValue";
import { CHART, SITE } from "@/lib/siteTheme";
import {
  DEFAULT_MACRO_CHART_DISPLAY_CONFIG,
  MACRO_SERIES_COLOR_PALETTE,
  computeAxisExtentFromSlice,
  defaultMacroSeriesColor,
  macroSeriesDisplayData,
  macroValueAxisLabel,
  resolveAppliedAxisExtent,
  type MacroChartDisplayConfig,
  type MacroChartSlice,
  type MacroSeriesAxis,
  type MacroSeriesChartType,
  type MacroSeriesVisualConfig,
  type MacroSeriesVisualConfigMap,
  type MacroSlotAxisRanges,
} from "./shared";

export function macroPayloadToChartOption(
  slice: MacroChartSlice,
  opts?: {
    compact?: boolean;
    seriesVisualMap?: MacroSeriesVisualConfigMap;
    displayConfig?: MacroChartDisplayConfig;
    /** 用于应用单图的最新值标签开关 */
    slotIndex?: number;
    axisRanges?: MacroSlotAxisRanges;
    /** NBER 衰退区间；与 displayConfig.showRecessionShading 同时启用时叠加 markArea */
    recessionBands?: readonly NberRecessionBand[];
    /** Dalio 四象限区间；与 displayConfig.showRegimeShading 同时启用时叠加 markArea */
    regimeBands?: readonly MacroRegimeBand[];
  },
): EChartsOption {
  const compact = opts?.compact ?? false;
  const baseVisualMap = opts?.seriesVisualMap ?? {};
  const display = { ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG, ...(opts?.displayConfig ?? {}) };
  const slotShowEndLabels =
    opts?.slotIndex === undefined ? undefined : display.slotShowEndLabels?.[opts.slotIndex];
  const visualMap: MacroSeriesVisualConfigMap =
    typeof slotShowEndLabels !== "boolean"
      ? baseVisualMap
      : Object.fromEntries(
          slice.series.map((series) => {
            const key = series.key ?? series.name;
            return [key, { ...(baseVisualMap[key] ?? {}), showEndLabel: slotShowEndLabels }];
          }),
        );
  const recessionMarkAreaData =
    display.showRecessionShading && opts?.recessionBands?.length
      ? markAreaDataForCategories(slice.categories, opts.recessionBands)
      : [];
  const regimeMarkAreaData =
    display.showRegimeShading && opts?.regimeBands?.length
      ? macroRegimeMarkAreaData(slice.categories, opts.regimeBands)
      : [];
  const regimeLegendItems = display.showRegimeShading
    ? MACRO_REGIME_VISUALS.map((item) => ({
        name: `${item.label}：${item.description}`,
        icon: "roundRect" as const,
        itemStyle: { color: item.color },
      }))
    : [];
  const many = slice.series.length + regimeLegendItems.length >= 5;
  const titleSize = compact ? 11 : 13;
  const legendSize = compact ? 10 : 11;
  const gridTop = compact ? 40 : 56;

  const firstCat = slice.categories[0] ?? "";
  const dailyAxis = /^\d{4}-\d{2}-\d{2}$/.test(firstCat);
  const monthlyAxis = /^\d{4}-\d{2}$/.test(firstCat);
  const quarterlyAxis = /^\d{4}-Q[1-4]$/i.test(firstCat);
  const hasEndLabels = slice.series.some((s) => {
    const k = s.key ?? s.name;
    return Boolean(visualMap[k]?.showEndLabel);
  });
  /** 仅预留「旋转日期 + 图例」必要高度；不设 containLabel，避免底部被算两次、图例离轴过远 */
  const gridBottom = (() => {
    if (compact) {
      if (dailyAxis) return many ? 104 : 86;
      if (monthlyAxis || quarterlyAxis) return many ? 96 : 78;
      return many ? 88 : 66;
    }
    if (dailyAxis) return many ? 110 : 86;
    if (monthlyAxis || quarterlyAxis) return many ? 98 : 74;
    return many ? 90 : 62;
  })();

  const longMonthlyAxis =
    slice.categories.length > 48 &&
    /^\d{4}-\d{2}$/.test(slice.categories[0] ?? "") &&
    /^\d{4}-\d{2}$/.test(slice.categories[slice.categories.length - 1] ?? "");
  const longQuarterlyAxis =
    slice.categories.length > 48 &&
    /^\d{4}-Q[1-4]$/i.test(slice.categories[0] ?? "") &&
    /^\d{4}-Q[1-4]$/i.test(slice.categories[slice.categories.length - 1] ?? "");
  const monthAxisLabelInterval = longMonthlyAxis
    ? Math.max(1, Math.floor(slice.categories.length / 18))
    : undefined;
  const quarterAxisLabelInterval = longQuarterlyAxis
    ? Math.max(1, Math.floor(slice.categories.length / 16))
    : undefined;

  const hasRightAxis = slice.series.some((s) => {
    const k = s.key ?? s.name;
    return visualMap[k]?.axis === "right";
  });
  const barGroups = new Set<string>();
  const barActiveIndexSet = new Set<number>();
  slice.series.forEach((s, seriesIndex) => {
    const k = s.key ?? s.name;
    const cfg = visualMap[k] ?? {};
    const t = cfg.chartType;
    if (t !== "bar" && t !== "stackBar") return;
    const yAxisIndex = cfg.axis === "right" ? 1 : 0;
    barGroups.add(
      t === "stackBar"
        ? `stack:${cfg.stackGroup ?? `stack-${yAxisIndex}`}`
        : `bar:${seriesIndex}`,
    );
    for (let i = 0; i < s.data.length; i++) {
      const v = s.data[i];
      if (typeof v === "number" && Number.isFinite(v)) {
        barActiveIndexSet.add(i);
      }
    }
  });
  const hasBarSeries = barGroups.size > 0;
  const barGroupCount = barGroups.size;
  const barIndexStep = (() => {
    if (!hasBarSeries || slice.categories.length === 0) return 1;
    const active = Array.from(barActiveIndexSet).sort((a, b) => a - b);
    if (active.length === 0) return 1;
    if (active.length === 1) return Math.max(1, slice.categories.length);
    const diffs: number[] = [];
    for (let i = 1; i < active.length; i++) {
      const d = active[i]! - active[i - 1]!;
      if (d > 0) diffs.push(d);
    }
    if (diffs.length === 0) return 1;
    diffs.sort((a, b) => a - b);
    return diffs[Math.floor((diffs.length - 1) * 0.25)] ?? 1;
  })();
  const sparseBarFitWidth = (() => {
    if (!hasBarSeries || barIndexStep <= 1) return undefined;
    const estPlotWidth = compact ? 520 : 900;
    const effectiveSlots = Math.max(1, slice.categories.length / barIndexStep);
    const slotPx = estPlotWidth / effectiveSlots;
    const groupFactor = barGroupCount + Math.max(0, barGroupCount - 1) * 0.2;
    return Math.max(2, Math.floor((slotPx * 0.78) / Math.max(1, groupFactor)));
  })();
  const sharedBarGap = barGroupCount > 1 ? "20%" : undefined;
  const axisRanges = opts?.axisRanges;
  const yAxis: NonNullable<EChartsOption["yAxis"]> = [];
  const addValueAxis = (side: MacroSeriesAxis) => {
    const autoExtent = computeAxisExtentFromSlice(slice, visualMap, side);
    const applied = resolveAppliedAxisExtent(axisRanges?.[side], autoExtent);
    yAxis.push({
      type: "value",
      position: side,
      ...(applied ? { min: applied.min, max: applied.max, scale: true } : {}),
      splitLine:
        side === "left" && display.showGridLines
          ? { lineStyle: { color: CHART.grid } }
          : { show: false },
      axisLabel: macroValueAxisLabel(display.yLabelFontSize),
    });
  };
  addValueAxis("left");
  if (hasRightAxis) addValueAxis("right");

  function endLabelFor(cfg: MacroSeriesVisualConfig, seriesColor: string) {
    if (!cfg.showEndLabel) return undefined;
    return {
      show: true,
      formatter: (params: { value?: unknown }) => formatMacroDisplayValue(params?.value),
      color: seriesColor,
      backgroundColor: CHART.endLabelBg,
      borderColor: seriesColor,
      borderWidth: 1,
      padding: [1, 4, 1, 4],
      borderRadius: 2,
    };
  }

  return {
    animation: false,
    title: slice.title
      ? {
          text: slice.title,
          left: "center",
          textStyle: {
            color: CHART.text,
            fontSize: titleSize,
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
          textStyle: {
            fontSize: compact ? 10 : 12,
          },
          padding: compact ? [4, 6] : [7, 10],
          valueFormatter: (value) => formatMacroDisplayValue(value),
          axisPointer: {
            type: "cross",
            crossStyle: { color: CHART.crosshair, width: 1 },
            label: {
              color: CHART.tooltipText,
              backgroundColor: CHART.tooltipBg,
              fontSize: compact ? 10 : 12,
              padding: compact ? [2, 4] : [3, 6],
              formatter: (params) => {
                const v = params.value;
                if (typeof v === "number") return formatMacroDisplayNumber(v);
                if (typeof v === "string" && /^-?\d/.test(v.trim())) {
                  return formatMacroDisplayValue(v);
                }
                if (v instanceof Date) return v.toISOString();
                if (Array.isArray(v)) return v.map(String).join(", ");
                return v == null ? "" : String(v);
              },
            },
          },
        }
      : { show: false },
    legend: {
      show: display.showLegend,
      type: many ? "scroll" : "plain",
      data: [
        ...slice.series.map((s) => s.name),
        ...regimeLegendItems,
      ],
      textStyle: { color: CHART.muted, fontSize: legendSize },
      ...(display.legendPosition === "top"
        ? { top: compact ? 2 : 4 }
        : { bottom: compact ? 2 : 4 }),
      width: "92%",
      left: "center",
      padding: [2, 0, 0, 0],
      itemGap: compact ? 6 : 8,
    },
    grid: {
      left: compact ? 44 : 56,
      right: hasEndLabels ? (compact ? 62 : 72) : compact ? 26 : 32,
      top: gridTop,
      bottom: gridBottom,
    },
    xAxis: {
      type: "category",
      data: slice.categories,
      boundaryGap: hasBarSeries,
      axisLabel: {
        color: CHART.muted,
        rotate: dailyAxis ? Math.max(display.xLabelRotate, compact ? 24 : 30) : display.xLabelRotate,
        fontSize: display.xLabelFontSize,
        margin: dailyAxis ? 10 : 8,
        hideOverlap: true,
        ...(longMonthlyAxis && monthAxisLabelInterval !== undefined
          ? { interval: monthAxisLabelInterval }
          : {}),
        ...(longQuarterlyAxis && quarterAxisLabelInterval !== undefined
          ? { interval: quarterAxisLabelInterval }
          : {}),
      },
    },
    yAxis,
    series: ([
      ...slice.series.map((s, seriesIndex) => {
      const k = s.key ?? s.name;
      const cfg = visualMap[k] ?? {};
      const chartType = cfg.chartType ?? "line";
      const yAxisIndex = cfg.axis === "right" ? 1 : 0;
      const data = macroSeriesDisplayData(s.data, cfg);
      const lineWidth = Math.max(0.5, cfg.lineWidth ?? display.lineWidth);
      const showSymbol = display.showSymbols;
      const smooth = display.lineSmooth;
      const symbolSize = Math.max(2, cfg.symbolSize ?? display.symbolSize);
      const opacity = Math.max(0.05, Math.min(1, cfg.opacity ?? 1));
      const seriesColor = cfg.color ?? defaultMacroSeriesColor(seriesIndex);
      const recessionMarkArea =
        seriesIndex === 0 && regimeMarkAreaData.length > 0
          ? {
              ...MACRO_REGIME_MARK_AREA_STYLE,
              data: regimeMarkAreaData,
            }
          : seriesIndex === 0 && recessionMarkAreaData.length > 0
          ? {
              ...NBER_RECESSION_MARK_AREA_STYLE,
              data: recessionMarkAreaData,
            }
          : undefined;

      const resolveBarWidthProps = () => {
        const explicitBarWidth =
          typeof cfg.barWidth === "number" && Number.isFinite(cfg.barWidth)
            ? Math.max(2, Math.min(40, cfg.barWidth))
            : undefined;
        const targetMaxWidth = explicitBarWidth ?? Math.max(2, Math.min(40, display.barMaxWidth));
        if (explicitBarWidth !== undefined) {
          return {
            barWidth: explicitBarWidth,
            barMaxWidth: explicitBarWidth,
            ...(sharedBarGap ? { barGap: sharedBarGap } : {}),
          };
        }
        if (sparseBarFitWidth !== undefined) {
          return {
            barWidth: Math.max(2, Math.min(targetMaxWidth, sparseBarFitWidth)),
            barMaxWidth: targetMaxWidth,
            ...(sharedBarGap ? { barGap: sharedBarGap } : {}),
          };
        }
        return {
          barMaxWidth: targetMaxWidth,
          ...(slice.categories.length <= 240 ? { barMinWidth: 2 } : {}),
          ...(sharedBarGap ? { barGap: sharedBarGap } : {}),
        };
      };

      if (chartType === "bar") {
        return {
          name: s.name,
          type: "bar",
          z: 2,
          yAxisIndex,
          data,
          itemStyle: { color: seriesColor, opacity },
          ...resolveBarWidthProps(),
          ...(recessionMarkArea ? { markArea: recessionMarkArea } : {}),
        };
      }
      if (chartType === "stackBar") {
        return {
          name: s.name,
          type: "bar",
          z: 2,
          yAxisIndex,
          stack: cfg.stackGroup ?? `stack-${yAxisIndex}`,
          data,
          itemStyle: { color: seriesColor, opacity },
          ...resolveBarWidthProps(),
          ...(recessionMarkArea ? { markArea: recessionMarkArea } : {}),
        };
      }
      if (chartType === "scatter") {
        return {
          name: s.name,
          type: "scatter",
          yAxisIndex,
          data,
          symbolSize,
          itemStyle: { color: seriesColor, opacity },
          ...(recessionMarkArea ? { markArea: recessionMarkArea } : {}),
        };
      }
      if (chartType === "area") {
        return {
          name: s.name,
          type: "line",
          yAxisIndex,
          smooth,
          connectNulls: true,
          showSymbol,
          symbolSize,
          lineStyle: { color: seriesColor, width: lineWidth, opacity },
          itemStyle: { color: seriesColor, opacity },
          areaStyle: { opacity: Math.max(0.05, Math.min(1, display.areaOpacity * opacity)), color: seriesColor },
          endLabel: endLabelFor(cfg, seriesColor),
          clip: false,
          data,
          ...(recessionMarkArea ? { markArea: recessionMarkArea } : {}),
        };
      }
      if (chartType === "stackArea") {
        return {
          name: s.name,
          type: "line",
          yAxisIndex,
          stack: cfg.stackGroup ?? `stack-${yAxisIndex}`,
          smooth,
          connectNulls: true,
          showSymbol,
          symbolSize,
          lineStyle: { color: seriesColor, width: lineWidth, opacity },
          itemStyle: { color: seriesColor, opacity },
          areaStyle: { opacity: Math.max(0.05, Math.min(1, display.areaOpacity * opacity)), color: seriesColor },
          endLabel: endLabelFor(cfg, seriesColor),
          clip: false,
          data,
          ...(recessionMarkArea ? { markArea: recessionMarkArea } : {}),
        };
      }
      if (chartType === "stepLine") {
        return {
          name: s.name,
          type: "line",
          yAxisIndex,
          connectNulls: true,
          showSymbol,
          symbolSize,
          step: "middle",
          lineStyle: { color: seriesColor, width: lineWidth, opacity },
          itemStyle: { color: seriesColor, opacity },
          endLabel: endLabelFor(cfg, seriesColor),
          clip: false,
          data,
          ...(recessionMarkArea ? { markArea: recessionMarkArea } : {}),
        };
      }
      if (chartType === "dashedLine") {
        return {
          name: s.name,
          type: "line",
          yAxisIndex,
          smooth,
          connectNulls: cfg.connectNulls ?? true,
          showSymbol,
          symbolSize,
          lineStyle: {
            type: "dashed",
            width: lineWidth,
            opacity,
            color: seriesColor,
          },
          itemStyle: { color: seriesColor, opacity },
          endLabel: endLabelFor(cfg, seriesColor),
          clip: false,
          data,
          ...(recessionMarkArea ? { markArea: recessionMarkArea } : {}),
        };
      }
      return {
        name: s.name,
        type: "line",
        z: 3,
        yAxisIndex,
        smooth,
        connectNulls: cfg.connectNulls ?? true,
        showSymbol,
        symbolSize,
        lineStyle: { color: seriesColor, width: lineWidth, opacity },
        itemStyle: { color: seriesColor, opacity },
        endLabel: endLabelFor(cfg, seriesColor),
        clip: false,
        data,
        ...(recessionMarkArea ? { markArea: recessionMarkArea } : {}),
        };
      }),
      ...regimeLegendItems.map((item) => ({
        name: item.name,
        type: "line" as const,
        data: [],
        silent: true,
        symbol: "roundRect",
        lineStyle: { color: item.itemStyle.color, width: 0 },
        itemStyle: { color: item.itemStyle.color },
        tooltip: { show: false },
      })),
    ] as NonNullable<EChartsOption["series"]>),
  };
}

