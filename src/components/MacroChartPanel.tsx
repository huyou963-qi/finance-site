"use client";

import type { CSSProperties } from "react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EChartsOption, EChartsType } from "echarts";
import ReactEChartsCore from "echarts-for-react/lib/core";
import { macroEcharts } from "@/lib/chart/macroEcharts";
import type { MacroChartSlice } from "@/lib/macroChartOption";
import {
  describeBoxplotChartEmptyReason,
  describeHeatmapChartEmptyReason,
  describeRadarChartEmptyReason,
  describeSeasonalChartEmptyReason,
  describeWaterfallChartEmptyReason,
  describeXyScatterChartEmptyReason,
  isAltMacroSlotMode,
  macroPayloadToChartOption,
  macroSliceToBoxplotChartOption,
  macroSliceToHeatmapChartOption,
  macroSliceToPieChartOption,
  macroSliceToRadarChartOption,
  macroSliceToSeasonalChartOption,
  macroSliceToWaterfallChartOption,
  macroSliceToXyScatterChartOption,
} from "@/lib/macroChartOption";
import type {
  MacroChartDisplayConfig,
  MacroChartSlotMode,
  MacroSeriesVisualConfigMap,
} from "@/lib/macroChartOption";
import { resolveSlotAxisRanges } from "@/lib/macroChartOption";
import type { NberRecessionBand } from "@/lib/data/nberRecessionBands";
import type { MacroRegimeBand } from "@/lib/data/macroRegimeBands";
import type {
  MacroDrawing,
  MacroDrawingDraft,
  MacroDrawingStyle,
  MacroDrawingTool,
  MacroPointerData,
} from "@/lib/macroChartDrawing";
import {
  applyMacroChartGraphics,
  cloneDrawing,
  DEFAULT_MACRO_DRAWING_STYLE,
  hitTestDrawings,
  moveDrawingByDelta,
  patchDrawing,
  pointerToData,
  pointerToDataForDrag,
  withDefaultStyle,
} from "@/lib/macroChartDrawing";
import { randomUUID } from "@/lib/randomId";
import { CpiMomMatrixTable } from "@/components/macro/CpiMomMatrixTable";
import { CnCpiMomMatrixTable } from "@/components/macro/CnCpiMomMatrixTable";
import { CotReportTable } from "@/components/macro/CotReportTable";
import { useTr } from "@/i18n/TextProvider";

export type MacroChartPanelProps = {
  slice: MacroChartSlice | null;
  compact?: boolean;
  emptyHint?: string;
  className?: string;
  chartAreaHeight?: string;
  seriesVisualMap?: MacroSeriesVisualConfigMap;
  displayConfig?: MacroChartDisplayConfig;
  /** NBER 衰退区间（时序图 markArea） */
  recessionBands?: readonly NberRecessionBand[];
  /** 量化 Regime 四象限区间（时序图 markArea） */
  regimeBands?: readonly MacroRegimeBand[];
  slotMode?: MacroChartSlotMode;
  slotIndex?: number;
  pieYear?: string | null;
  waterfallYear?: string | null;
  radarYear?: string | null;
  seasonalYearCount?: number;
  drawTool?: MacroDrawingTool;
  drawStyle?: MacroDrawingStyle;
  drawings?: MacroDrawing[];
  selectedDrawingId?: string | null;
  onDrawingsChange?: (drawings: MacroDrawing[]) => void;
  onSelectDrawing?: (id: string | null) => void;
  onInteraction?: () => void;
  cursorLink?: {
    slotIndex: number;
    onRegister: (slot: number, chart: EChartsType | null) => void;
  };
};

export const MacroChartPanel = memo(function MacroChartPanel({
  slice,
  compact,
  emptyHint,
  className,
  chartAreaHeight,
  seriesVisualMap,
  displayConfig,
  recessionBands,
  regimeBands,
  slotMode = "timeSeries",
  slotIndex = 0,
  pieYear = null,
  waterfallYear = null,
  radarYear = null,
  seasonalYearCount = 5,
  drawTool = "cursor",
  drawStyle = DEFAULT_MACRO_DRAWING_STYLE,
  drawings = [],
  selectedDrawingId = null,
  onDrawingsChange,
  onSelectDrawing,
  onInteraction,
  cursorLink,
}: MacroChartPanelProps) {
  const tr = useTr();
  const cursorLinkRef = useRef(cursorLink);
  cursorLinkRef.current = cursorLink;
  const chartRef = useRef<EChartsType | null>(null);
  const drawToolRef = useRef(drawTool);
  const drawStyleRef = useRef(drawStyle);
  const drawingsRef = useRef(drawings);
  const selectedIdRef = useRef(selectedDrawingId);
  const onDrawingsChangeRef = useRef(onDrawingsChange);
  const onSelectDrawingRef = useRef(onSelectDrawing);
  const onInteractionRef = useRef(onInteraction);
  const draftRef = useRef<MacroDrawingDraft | null>(null);
  const dragRef = useRef<{
    id: string;
    anchor: MacroPointerData;
    origin: MacroDrawing;
  } | null>(null);
  const [draft, setDraft] = useState<MacroDrawingDraft | null>(null);
  const [hoverPoint, setHoverPoint] = useState<MacroPointerData | null>(null);
  const [chartReadyRev, setChartReadyRev] = useState(0);
  const hasAppliedGraphicsRef = useRef(false);
  const legendSelectionByScopeRef = useRef<Record<string, Record<string, boolean>>>({});

  drawToolRef.current = drawTool;
  drawStyleRef.current = drawStyle;
  drawingsRef.current = drawings;
  selectedIdRef.current = selectedDrawingId;
  onDrawingsChangeRef.current = onDrawingsChange;
  onSelectDrawingRef.current = onSelectDrawing;
  onInteractionRef.current = onInteraction;

  const categories = useMemo(
    () => slice?.categories ?? [],
    [slice?.categories],
  );

  useEffect(() => {
    return () => {
      const cl = cursorLinkRef.current;
      if (cl?.slotIndex !== undefined && cl.onRegister) {
        cl.onRegister(cl.slotIndex, null);
      }
    };
  }, [cursorLink?.slotIndex]);

  useEffect(() => {
    draftRef.current = null;
    dragRef.current = null;
    setDraft(null);
    setHoverPoint(null);
  }, [drawTool]);

  const isCpiMomMatrix = slotMode === "cpiMomMatrix";
  const isCnCpiMomMatrix = slotMode === "cnCpiMomMatrix";
  const isCotReport = slotMode === "cotReport";
  const isPie = slotMode === "pie" && Boolean(pieYear);
  const seasonalRange = displayConfig?.slotSeasonalYearRanges?.[slotIndex];
  const isSeasonal = slotMode === "seasonal";
  const isWaterfall = slotMode === "waterfall" && Boolean(waterfallYear);
  const isHeatmap = slotMode === "heatmap";
  const isXyScatter = slotMode === "xyScatter";
  const isBoxplot = slotMode === "boxplot";
  const isRadar = slotMode === "radar" && Boolean(radarYear);
  const isAltChart = isAltMacroSlotMode(slotMode);

  const axisRanges = useMemo(
    () => resolveSlotAxisRanges(displayConfig, slotIndex),
    [displayConfig, slotIndex],
  );

  const baseOpt = useMemo(() => {
    if (isCpiMomMatrix || isCnCpiMomMatrix || isCotReport) return null;
    if (!slice?.series?.length) return null;
    if (isPie && pieYear) {
      return macroSliceToPieChartOption(slice, pieYear, {
        compact,
        seriesVisualMap,
        displayConfig,
      });
    }
    if (isSeasonal) {
      const seasonalSlice: MacroChartSlice = {
        ...slice,
        series: slice.series.slice(0, 1),
      };
      return macroSliceToSeasonalChartOption(seasonalSlice, seasonalYearCount, {
        yearRange: seasonalRange,
        compact,
        seriesVisualMap,
        displayConfig,
        axisRanges,
      });
    }
    if (isWaterfall && waterfallYear) {
      return macroSliceToWaterfallChartOption(slice, waterfallYear, {
        compact,
        seriesVisualMap,
        displayConfig,
      });
    }
    if (isHeatmap) {
      return macroSliceToHeatmapChartOption(slice, {
        compact,
        seriesVisualMap,
        displayConfig,
      });
    }
    if (isXyScatter) {
      return macroSliceToXyScatterChartOption(slice, {
        compact,
        seriesVisualMap,
        displayConfig,
      });
    }
    if (isBoxplot) {
      return macroSliceToBoxplotChartOption(slice, {
        compact,
        seriesVisualMap,
        displayConfig,
      });
    }
    if (isRadar && radarYear) {
      return macroSliceToRadarChartOption(slice, radarYear, {
        compact,
        seriesVisualMap,
        displayConfig,
      });
    }
    if (isAltChart) return null;
    return macroPayloadToChartOption(slice, {
      compact,
      seriesVisualMap,
      displayConfig,
      slotIndex,
      axisRanges,
      recessionBands,
      regimeBands,
    });
  }, [
    slice,
    compact,
    seriesVisualMap,
    displayConfig,
    slotIndex,
    axisRanges,
    recessionBands,
    regimeBands,
    isCpiMomMatrix,
    isCnCpiMomMatrix,
    isCotReport,
    isPie,
    pieYear,
    isSeasonal,
    seasonalYearCount,
    seasonalRange,
    isWaterfall,
    waterfallYear,
    isHeatmap,
    isXyScatter,
    isBoxplot,
    isRadar,
    radarYear,
    isAltChart,
  ]);

  const legendScope = useMemo(
    () =>
      [
        slotMode,
        pieYear ?? "",
        waterfallYear ?? "",
        radarYear ?? "",
        isSeasonal ? JSON.stringify(seasonalRange ?? seasonalYearCount) : "",
        ...(slice?.series.map((series) => series.name) ?? []),
      ].join("\u0001"),
    [
      slotMode,
      pieYear,
      waterfallYear,
      radarYear,
      isSeasonal,
      seasonalYearCount,
      seasonalRange,
      slice?.series,
    ],
  );

  const opt = useMemo<EChartsOption | null>(() => {
    if (!baseOpt) return null;
    const selected = legendSelectionByScopeRef.current[legendScope] ?? {};
    const withSelection = (legend: NonNullable<EChartsOption["legend"]>) => ({
      ...legend,
      selectedMode: true,
      selected,
    });

    return {
      ...baseOpt,
      legend: Array.isArray(baseOpt.legend)
        ? baseOpt.legend.map(withSelection)
        : baseOpt.legend
          ? withSelection(baseOpt.legend)
          : baseOpt.legend,
    };
  }, [baseOpt, legendScope]);

  const chartEvents = useMemo(
    () => ({
      legendselectchanged: (params: { selected?: Record<string, boolean> }) => {
        if (!params.selected) return;
        // 只记录、不在 ECharts 自己的点击事件中触发 React 重渲染。
        // 同步 setState + notMerge 会抢在 ECharts 本帧绘制前重下发 option，
        // 导致内部 selected 已变化但画布要等到下一次刷新才显隐。
        legendSelectionByScopeRef.current[legendScope] = { ...params.selected };
      },
    }),
    [legendScope],
  );

  const refreshGraphics = useCallback(() => {
    const chart = chartRef.current;
    if (!chart || !categories.length) return;
    const hasActiveGraphics =
      drawingsRef.current.length > 0 || draft != null || hoverPoint != null;
    if (!hasActiveGraphics && !hasAppliedGraphicsRef.current) return;
    hasAppliedGraphicsRef.current = hasActiveGraphics;
    applyMacroChartGraphics(
      chart,
      categories,
      drawingsRef.current,
      draft,
      hoverPoint,
      drawStyleRef.current,
      selectedIdRef.current,
    );
  }, [categories, draft, hoverPoint]);

  useEffect(() => {
    refreshGraphics();
  }, [refreshGraphics, opt, drawings, selectedDrawingId, drawStyle]);

  const handleChartReady = useCallback(
    (chart: EChartsType) => {
      chartRef.current = chart;
      setChartReadyRev((rev) => rev + 1);
      const cl = cursorLinkRef.current;
      if (cl) cl.onRegister(cl.slotIndex, chart);
      requestAnimationFrame(refreshGraphics);
    },
    [refreshGraphics],
  );

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || chart.isDisposed() || !categories.length || isAltChart) return;

    const zr = chart.getZr();

    const onMove = (e: { offsetX?: number; offsetY?: number }) => {
      if (e.offsetX == null || e.offsetY == null) return;
      const tool = drawToolRef.current;

      if (dragRef.current && tool === "cursor") {
        const data = pointerToDataForDrag(chart, categories, e.offsetX, e.offsetY);
        const drag = dragRef.current;
        const change = onDrawingsChangeRef.current;
        if (data && drag && change) {
          const moved = moveDrawingByDelta(drag.origin, categories, drag.anchor, data);
          change(
            drawingsRef.current.map((d) => (d.id === drag.id ? moved : d)),
          );
        }
        return;
      }

      if (tool !== "trend" && tool !== "rect") {
        setHoverPoint((prev) => (prev ? null : prev));
        return;
      }
      const data = pointerToData(chart, categories, e.offsetX, e.offsetY);
      setHoverPoint(data);
    };

    const onDown = (e: { offsetX?: number; offsetY?: number }) => {
      if (e.offsetX == null || e.offsetY == null) return;
      const tool = drawToolRef.current;
      if (tool !== "cursor") return;

      // 图例、坐标轴和缩放条也位于 ECharts 画布内。只在笛卡尔绘图区
      // 处理标注选择，避免图例的 mousedown 先触发 React 状态更新，
      // 从而在 ECharts 完成 legend toggle 前重新下发 option。
      if (!chart.containPixel({ gridIndex: 0 }, [e.offsetX, e.offsetY])) return;

      onInteractionRef.current?.();
      const hitId = hitTestDrawings(chart, categories, drawingsRef.current, e.offsetX, e.offsetY);
      onSelectDrawingRef.current?.(hitId);
      if (hitId) {
        const data = pointerToData(chart, categories, e.offsetX, e.offsetY);
        const origin = drawingsRef.current.find((d) => d.id === hitId);
        if (data && origin) {
          dragRef.current = { id: hitId, anchor: data, origin: cloneDrawing(origin) };
        }
      } else {
        dragRef.current = null;
      }
    };

    const endDrag = () => {
      dragRef.current = null;
    };

    const onClick = (e: { offsetX?: number; offsetY?: number }) => {
      const tool = drawToolRef.current;
      if (e.offsetX == null || e.offsetY == null) return;

      if (tool === "cursor") return;

      if (!onDrawingsChangeRef.current) return;
      onInteractionRef.current?.();

      const data = pointerToData(chart, categories, e.offsetX, e.offsetY);
      if (!data) return;

      const style = drawStyleRef.current;

      if (tool === "hline") {
        const drawing = withDefaultStyle(
          { id: randomUUID(), kind: "hline", y: data.y },
          style,
        );
        onDrawingsChangeRef.current([...drawingsRef.current, drawing]);
        onSelectDrawingRef.current?.(drawing.id);
        return;
      }
      if (tool === "vline") {
        const drawing = withDefaultStyle(
          { id: randomUUID(), kind: "vline", category: data.category },
          style,
        );
        onDrawingsChangeRef.current([...drawingsRef.current, drawing]);
        onSelectDrawingRef.current?.(drawing.id);
        return;
      }
      if (tool === "text") {
        const text = window.prompt(tr("标注文字"), "")?.trim();
        if (!text) return;
        const drawing = withDefaultStyle(
          { id: randomUUID(), kind: "text", category: data.category, y: data.y, text },
          style,
        );
        onDrawingsChangeRef.current([...drawingsRef.current, drawing]);
        onSelectDrawingRef.current?.(drawing.id);
        return;
      }
      if (tool === "trend" || tool === "rect") {
        const prev = draftRef.current;
        if (!prev || prev.tool !== tool) {
          const nextDraft: MacroDrawingDraft = {
            tool,
            x0: data.category,
            y0: data.y,
          };
          draftRef.current = nextDraft;
          setDraft(nextDraft);
          return;
        }
        const base =
          tool === "trend"
            ? {
                id: randomUUID(),
                kind: "trend" as const,
                x0: prev.x0,
                y0: prev.y0,
                x1: data.category,
                y1: data.y,
              }
            : {
                id: randomUUID(),
                kind: "rect" as const,
                x0: prev.x0,
                y0: prev.y0,
                x1: data.category,
                y1: data.y,
              };
        const drawing = withDefaultStyle(base, style);
        draftRef.current = null;
        setDraft(null);
        onDrawingsChangeRef.current?.([...drawingsRef.current, drawing]);
        onSelectDrawingRef.current?.(drawing.id);
      }
    };

    const onWindowMove = (e: MouseEvent) => {
      if (!dragRef.current) return;
      const rect = chart.getDom().getBoundingClientRect();
      onMove({ offsetX: e.clientX - rect.left, offsetY: e.clientY - rect.top });
    };

    zr.on("mousemove", onMove as never);
    zr.on("mousedown", onDown as never);
    zr.on("mouseup", endDrag as never);
    zr.on("click", onClick as never);
    window.addEventListener("mousemove", onWindowMove);
    window.addEventListener("mouseup", endDrag);
    return () => {
      zr.off("mousemove", onMove as never);
      zr.off("mousedown", onDown as never);
      zr.off("mouseup", endDrag as never);
      zr.off("click", onClick as never);
      window.removeEventListener("mousemove", onWindowMove);
      window.removeEventListener("mouseup", endDrag);
    };
  }, [categories, isAltChart, chartReadyRev, tr]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || chart.isDisposed()) return;
    const ro = new ResizeObserver(() => {
      requestAnimationFrame(refreshGraphics);
    });
    const el = chart.getDom();
    if (el) ro.observe(el);
    return () => ro.disconnect();
  }, [refreshGraphics, chartReadyRev]);

  if (isCpiMomMatrix || isCnCpiMomMatrix || isCotReport) {
    return (
      <div
        className={`flex min-h-0 min-w-0 flex-col overflow-hidden ${className ?? ""}`}
        style={
          chartAreaHeight
            ? { width: "100%", height: chartAreaHeight, minHeight: chartAreaHeight }
            : undefined
        }
      >
        <div className="min-h-0 flex-1 overflow-auto px-1 py-1">
          {isCotReport ? (
            <CotReportTable />
          ) : isCnCpiMomMatrix ? (
            <CnCpiMomMatrixTable />
          ) : (
            <CpiMomMatrixTable />
          )}
        </div>
      </div>
    );
  }

  if (!slice?.series?.length) {
    return (
      <div
        className={`flex h-full min-h-0 flex-col items-center justify-center rounded-lg border border-dashed border-fs-border/90 bg-fs-bg/40 px-2 text-center text-[11px] leading-relaxed text-fs-muted ${className ?? ""}`}
      >
        {emptyHint ?? (
          <>{tr("此图暂无序列")}<br />{tr("请在左侧勾选指标并选择对应图号")}</>
        )}
      </div>
    );
  }

  if (!opt) {
    return (
      <div
        className={`flex h-full min-h-0 flex-col items-center justify-center rounded-lg border border-dashed border-fs-border/90 bg-fs-bg/40 px-2 text-center text-[11px] leading-relaxed text-fs-muted ${className ?? ""}`}
      >
        {isPie && pieYear
          ? tr("{pieYear} 年暂无可用数据，请换一年份或检查指标数值", { pieYear })
          : isSeasonal
            ? seasonalRange && slice?.series.length
              ? tr("所选年份暂无数据，请调整起止年份")
              : describeSeasonalChartEmptyReason(
                slice ? { ...slice, series: slice.series.slice(0, 1) } : slice,
                seasonalYearCount,
              )
            : isWaterfall
              ? describeWaterfallChartEmptyReason(slice)
              : isHeatmap
                ? describeHeatmapChartEmptyReason(slice)
                : isXyScatter
                  ? describeXyScatterChartEmptyReason(slice)
                  : isBoxplot
                    ? describeBoxplotChartEmptyReason(slice)
                    : isRadar
                      ? describeRadarChartEmptyReason(slice)
                      : (emptyHint ?? tr("暂无可用图表数据"))}
      </div>
    );
  }

  const chartBoxStyle: CSSProperties | undefined = chartAreaHeight
    ? { width: "100%", height: chartAreaHeight, minHeight: chartAreaHeight }
    : undefined;

  const drawingActive = drawTool !== "cursor";

  return (
    <div className={`flex min-h-0 min-w-0 flex-col ${className ?? ""}`}>
      <div
        className={`min-h-0 w-full ${chartAreaHeight ? "flex-none" : "h-full flex-1"} ${drawingActive ? "cursor-crosshair" : selectedDrawingId ? "cursor-grab" : "cursor-default"}`}
        style={chartBoxStyle}
      >
        <ReactEChartsCore
          echarts={macroEcharts}
          option={opt}
          // 显式图高必须传到 ECharts 根节点，避免自动高度的 flex 链中
          // 100% 无法解析，造成大容器内的画布仍按较小高度初始化。
          style={{ width: "100%", height: chartAreaHeight ?? "100%" }}
          opts={{ renderer: "canvas" }}
          notMerge
          onEvents={chartEvents}
          onChartReady={handleChartReady}
        />
      </div>
    </div>
  );
});

export { patchDrawing };
