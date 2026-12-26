"use client";

import type { EChartsType } from "echarts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MacroPayload } from "@/lib/data/types";
import { ChartCardFrame } from "@/components/chart/ChartCardFrame";
import { MacroChartPanel } from "@/components/MacroChartPanel";
import { MacroTimeRangeNavigator } from "@/components/MacroTimeRangeNavigator";
import { chartGridClass } from "@/lib/chart/chartGridLayout";
import { partitionMacroSeries, type MacroSlotAssignment } from "@/lib/macroPartition";
import type { MacroChartSlice } from "@/lib/macroChartOption";
import {
  effectiveMacroLayoutMode,
  isAltMacroSlotMode,
  isSelfFetchingSlotMode,
  resolveMacroSlotTitle,
  resolveSlotPieYear,
  resolveSlotRadarYear,
  resolveSlotSeasonalYearCount,
  resolveSlotWaterfallYear,
  visibleMacroSlots,
  type MacroChartDisplayConfig,
  type MacroChartSlotMode,
  type MacroSeriesVisualConfigMap,
} from "@/lib/macroChartOption";
import type {
  MacroDrawing,
  MacroDrawingStyle,
  MacroDrawingTool,
} from "@/lib/macroChartDrawing";
import { DEFAULT_MACRO_DRAWING_STYLE } from "@/lib/macroChartDrawing";
import type { NberRecessionBand } from "@/lib/data/nberRecessionBands";
import type { MacroRegimeBand } from "@/lib/data/macroRegimeBands";
import { indicesFromDataZoomPct } from "@/lib/timeRangeSlice";
import { dataIndexFromConvert } from "@/lib/timeCursor";
import { useTr } from "@/i18n/TextProvider";
import type { UsFiscalView } from "@/lib/data/usFiscalViewTypes";
import { fiscalChartSlice } from "@/lib/data/usFiscalChartAdapter";

export type MacroMultiChartGridProps = {
  payload: MacroPayload;
  layoutMode: 1 | 2 | 3 | 4 | 5 | 6;
  slotAssignment: MacroSlotAssignment;
  seriesVisualMap?: MacroSeriesVisualConfigMap;
  displayConfig?: MacroChartDisplayConfig;
  fiscalViewsBySlot?: Partial<Record<number, UsFiscalView>>;
  recessionBands?: readonly NberRecessionBand[];
  regimeBands?: readonly MacroRegimeBand[];
  pageSyncEnabled?: boolean;
  remoteCrosshairTimeLabel?: string | null;
  remoteCrosshairVersion?: number;
  onLocalCrosshairTimeLabel?: (timeLabel: string | null) => void;
  remoteVisibleRange?:
    | { startPct: number; endPct: number; fromLabel: string | null; toLabel: string | null }
    | null;
  remoteVisibleRangeVersion?: number;
  onLocalVisibleRange?: (payload: {
    startPct: number;
    endPct: number;
    fromLabel: string | null;
    toLabel: string | null;
  }) => void;
  /** 单图模式 ECharts 容器高度（CSS）；默认填满父级（宏观页父级为一屏高度链） */
  singleChartHeight?: string;
  drawTool?: MacroDrawingTool;
  drawStyle?: MacroDrawingStyle;
  drawingsBySlot?: Record<number, MacroDrawing[]>;
  selectedDrawingBySlot?: Record<number, string | null>;
  onDrawingsChange?: (slotIndex: number, drawings: MacroDrawing[]) => void;
  onSelectDrawing?: (slotIndex: number, id: string | null) => void;
  onDrawInteraction?: (slotIndex: number) => void;
  /** 图表十字线当前时间标签（始终回调，供事件联动） */
  onCrosshairTimeLabel?: (timeLabel: string | null) => void;
  /** 底部时间轴当前可见区间标签（始终回调，供事件列表按范围加载） */
  onVisibleRangeLabels?: (payload: {
    fromLabel: string | null;
    toLabel: string | null;
  }) => void;
  /** 同一份图表数据在工作区视图间切换时恢复的本地时间窗；换图时父级传 null。 */
  initialRangePct?: { start: number; end: number } | null;
  /** 当前图表数据集的身份标识；变化时重置为该数据集的初始时间窗。 */
  rangeCacheKey?: string | null;
  /** 用户拖动时间导航条后的本地范围，供工作区临时缓存。 */
  onRangePctChange?: (range: { start: number; end: number }) => void;
  /** 手机端：多图纵向堆叠、每张固定高度，由外层容器滚动 */
  stacked?: boolean;
  /** 外部（开始 / 结束日期控件）提交的时间窗；仅在 version 变化时应用 */
  rangeOverride?: { start: number; end: number } | null;
  rangeOverrideVersion?: number;
};

function categoriesOfChart(chart: EChartsType): string[] {
  const raw = chart.getOption()?.xAxis;
  const x0 = Array.isArray(raw) ? raw[0] : raw;
  const data = (x0 as { data?: unknown } | undefined)?.data;
  if (!Array.isArray(data)) return [];
  return data.map((x) => String(x));
}

function numericFromDataItem(raw: unknown): number | null {
  let v: unknown = raw;
  if (v != null && typeof v === "object" && !Array.isArray(v)) {
    v = (v as { value?: unknown }).value;
  }
  if (Array.isArray(v)) v = v[v.length - 1];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * 选一个在该下标处「有有效数值」的系列索引用于 showTip 锚点。
 * 直接用 seriesIndex:0 时，若 0 号系列在该日期为空（如某条更短的指标线），tooltip 没有锚点就不会弹出，
 * 而该图其它系列其实有值。这里优先找有值的系列，找不到再退回 0。
 */
function anchorSeriesIndexAt(chart: EChartsType, dataIndex: number): number {
  const opt = chart.getOption() as { series?: Array<{ data?: unknown[] }> } | undefined;
  const series = opt?.series;
  if (!Array.isArray(series) || series.length === 0) return -1;
  for (let i = 0; i < series.length; i++) {
    const d = series[i]?.data;
    if (!Array.isArray(d) || dataIndex < 0 || dataIndex >= d.length) continue;
    if (numericFromDataItem(d[dataIndex]) !== null) return i;
  }
  const first = series[0]?.data;
  if (Array.isArray(first) && dataIndex >= 0 && dataIndex < first.length) return 0;
  return -1;
}

function dispatchCrosshairTip(chart: EChartsType, dataIndex: number) {
  if (chart.isDisposed() || dataIndex < 0) return;
  const cats = categoriesOfChart(chart);
  if (dataIndex >= cats.length) return;
  const seriesIndex = anchorSeriesIndexAt(chart, dataIndex);
  try {
    chart.dispatchAction(
      {
        type: "updateAxisPointer",
        currTrigger: "mousemove",
        xAxisIndex: 0,
        ...(seriesIndex >= 0 ? { seriesIndex } : {}),
        dataIndex,
        axesInfo: [{ axisDim: "x", axisIndex: 0, value: dataIndex }],
      },
      { silent: true },
    );
  } catch {
    return;
  }
  if (seriesIndex < 0) return;
  try {
    chart.dispatchAction({ type: "showTip", seriesIndex, dataIndex }, { silent: true });
  } catch {
    /* 系列/下标未就绪时忽略，避免 getRawIndex 运行时错误 */
  }
}

/**
 * 把不同频率的时间标签解析为可比较的 UTC 毫秒：
 * 支持 年(YYYY / FY2025)、季度(YYYY-Q1 / FY2025 Q1)、月(YYYY-MM)、日(YYYY-MM-DD)，及可被 Date.parse 识别的其它写法。
 */
function timeLabelToMs(label: string): number {
  const s = label.trim();
  const y = /^(?:FY)?(\d{4})$/i.exec(s);
  if (y) return Date.UTC(Number(y[1]), 0, 1);
  const q = /^(?:FY)?(\d{4})[-/\s]?Q([1-4])$/i.exec(s);
  if (q) return Date.UTC(Number(q[1]), (Number(q[2]) - 1) * 3, 1);
  if (/^\d{4}-\d{2}$/.test(s)) {
    return Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, 1);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : Number.NaN;
}

/**
 * 在目标图的类目里，为给定时间标签找到对应下标，跨频率对齐：
 * 优先精确匹配；否则优先选「包含该时间的周期」（即 ≤ target 的最近类目，例如日频 3-15 → 月频 3 月、年频 2024）；
 * 若 target 早于全部类目，则回退到时间上最接近的类目。
 */
function indexForTimeLabel(cats: string[], label: string | null): number {
  if (!label || cats.length === 0) return -1;
  const exact = cats.findIndex((x) => x === label);
  if (exact >= 0) return exact;
  const target = timeLabelToMs(label);
  if (!Number.isFinite(target)) return -1;
  let floorIdx = -1;
  let floorDelta = Number.POSITIVE_INFINITY;
  let nearestIdx = -1;
  let nearestDelta = Number.POSITIVE_INFINITY;
  for (let i = 0; i < cats.length; i++) {
    const t = timeLabelToMs(cats[i] ?? "");
    if (!Number.isFinite(t)) continue;
    const abs = Math.abs(t - target);
    if (abs < nearestDelta) {
      nearestDelta = abs;
      nearestIdx = i;
    }
    if (t <= target) {
      const d = target - t;
      if (d < floorDelta) {
        floorDelta = d;
        floorIdx = i;
      }
    }
  }
  return floorIdx >= 0 ? floorIdx : nearestIdx;
}

const EMPTY_DRAWINGS: MacroDrawing[] = [];

/**
 * 多图十字线联动：在 ZRender 层监听 mousemove，用 convertFromPixel 得到当前横轴数据下标，
 * 再对其余图 dispatch updateAxisPointer + showTip。不依赖 echarts.connect（与 axisPointer 组合时易失效）。
 */
export function MacroMultiChartGrid({
  payload,
  layoutMode,
  slotAssignment,
  seriesVisualMap,
  displayConfig,
  fiscalViewsBySlot,
  recessionBands,
  regimeBands,
  pageSyncEnabled = false,
  remoteCrosshairTimeLabel = null,
  remoteCrosshairVersion = 0,
  onLocalCrosshairTimeLabel,
  remoteVisibleRange = null,
  remoteVisibleRangeVersion = 0,
  onLocalVisibleRange,
  singleChartHeight,
  drawTool = "cursor",
  drawStyle = DEFAULT_MACRO_DRAWING_STYLE,
  drawingsBySlot = {},
  selectedDrawingBySlot = {},
  onDrawingsChange,
  onSelectDrawing,
  onDrawInteraction,
  onCrosshairTimeLabel,
  onVisibleRangeLabels,
  initialRangePct = null,
  rangeCacheKey = null,
  onRangePctChange: onCachedRangePctChange,
  stacked = false,
  rangeOverride = null,
  rangeOverrideVersion = 0,
}: MacroMultiChartGridProps) {
  const tr = useTr();
  const buckets = useMemo(
    () =>
      partitionMacroSeries(
        payload,
        layoutMode,
        slotAssignment,
        displayConfig?.slotSeriesOrder,
      ),
    [payload, layoutMode, slotAssignment, displayConfig?.slotSeriesOrder],
  );
  /** 用户在「单图设置」里关闭显示的图槽不绘制；剩余图数决定实际网格布局 */
  const visibleSlots = useMemo(
    () => visibleMacroSlots(layoutMode, displayConfig),
    [layoutMode, displayConfig],
  );
  const gridLayout = effectiveMacroLayoutMode(layoutMode, visibleSlots.length);
  const compact = gridLayout > 1;

  /** 底部导航条：0–100，与全量类目对齐；切片后所有子图共用同一时间窗 */
  const [rangePct, setRangePct] = useState(
    () => initialRangePct ?? { start: 0, end: 100 },
  );

  const categoriesFingerprint = useMemo(
    () =>
      `${payload.categories.length}:${payload.categories[0] ?? ""}:${payload.categories[payload.categories.length - 1] ?? ""}`,
    [payload.categories],
  );

  useEffect(() => {
    setRangePct(initialRangePct ?? { start: 0, end: 100 });
    // initialRangePct 只在当前数据集首次进入图表区时读取；用户拖动后不应被父级回传值覆盖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoriesFingerprint, rangeCacheKey]);

  /** 挂载时的 version 视为已应用：重新挂载（切换布局 / 标签）不重放旧的日期区间 */
  const appliedOverrideVersionRef = useRef(rangeOverrideVersion);
  useEffect(() => {
    if (!rangeOverride || rangeOverrideVersion === appliedOverrideVersionRef.current) return;
    appliedOverrideVersionRef.current = rangeOverrideVersion;
    setRangePct((prev) =>
      Math.abs(prev.start - rangeOverride.start) < 0.02 &&
      Math.abs(prev.end - rangeOverride.end) < 0.02
        ? prev
        : rangeOverride,
    );
    // 仅在父级提交新区间（version 变化）时应用
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeOverrideVersion]);

  const { i0, i1, visibleCategories } = useMemo(() => {
    const len = payload.categories.length;
    const { i0: a, i1: b } = indicesFromDataZoomPct(rangePct.start, rangePct.end, len);
    return {
      i0: a,
      i1: b,
      visibleCategories: len === 0 ? [] : payload.categories.slice(a, b + 1),
    };
  }, [payload.categories, rangePct.start, rangePct.end]);

  const onLocalCrosshairRef = useRef(onLocalCrosshairTimeLabel);
  const onCrosshairTimeLabelRef = useRef(onCrosshairTimeLabel);
  const onVisibleRangeLabelsRef = useRef(onVisibleRangeLabels);
  const onLocalVisibleRangeRef = useRef(onLocalVisibleRange);
  const pageSyncEnabledRef = useRef(pageSyncEnabled);
  /** 最近一次「应用远端时间轴」后写入的 rangePct，用于识别并丢弃由此引发的回环广播 */
  const lastAppliedRemoteRangeRef = useRef<{ start: number; end: number } | null>(null);
  useEffect(() => {
    onLocalCrosshairRef.current = onLocalCrosshairTimeLabel;
  }, [onLocalCrosshairTimeLabel]);
  useEffect(() => {
    onCrosshairTimeLabelRef.current = onCrosshairTimeLabel;
  }, [onCrosshairTimeLabel]);
  useEffect(() => {
    onVisibleRangeLabelsRef.current = onVisibleRangeLabels;
  }, [onVisibleRangeLabels]);
  useEffect(() => {
    onLocalVisibleRangeRef.current = onLocalVisibleRange;
  }, [onLocalVisibleRange]);

  useEffect(() => {
    const len = payload.categories.length;
    if (len === 0) {
      onVisibleRangeLabelsRef.current?.({ fromLabel: null, toLabel: null });
      return;
    }
    const { i0, i1 } = indicesFromDataZoomPct(rangePct.start, rangePct.end, len);
    onVisibleRangeLabelsRef.current?.({
      fromLabel: payload.categories[i0] ?? null,
      toLabel: payload.categories[i1] ?? null,
    });
  }, [rangePct.start, rangePct.end, payload.categories, categoriesFingerprint]);
  useEffect(() => {
    pageSyncEnabledRef.current = pageSyncEnabled;
  }, [pageSyncEnabled]);

  /** 键盘 ←/→ 单步调节十字线所需的「单一真相」与模式状态 */
  const activeIndexRef = useRef<number | null>(null);
  const keyboardLockedRef = useRef(false);
  const hoveredChartRef = useRef<EChartsType | null>(null);
  const lastMousePixelRef = useRef<{ x: number; y: number } | null>(null);
  const drawToolRef = useRef(drawTool);
  useEffect(() => {
    drawToolRef.current = drawTool;
  }, [drawTool]);

  const broadcastVisibleRange = useCallback(
    (next: { start: number; end: number }) => {
      if (!pageSyncEnabledRef.current || !onLocalVisibleRangeRef.current) return;
      const len = payload.categories.length;
      if (len === 0) return;
      const { i0: fromIdx, i1: toIdx } = indicesFromDataZoomPct(next.start, next.end, len);
      onLocalVisibleRangeRef.current({
        startPct: next.start,
        endPct: next.end,
        fromLabel: payload.categories[fromIdx] ?? null,
        toLabel: payload.categories[toIdx] ?? null,
      });
    },
    [payload.categories],
  );

  /** 本地拖拽底部时间轴：仅更新区间状态；广播交由下方 effect 统一处理（带数值防回环） */
  const onRangePctChange = useCallback((next: { start: number; end: number }) => {
    setRangePct((prev) => {
      if (
        Math.abs(prev.start - next.start) < 0.02 &&
        Math.abs(prev.end - next.end) < 0.02
      ) {
        return prev;
      }
      return next;
    });
    onCachedRangePctChange?.(next);
  }, [onCachedRangePctChange]);

  /**
   * 区间变化后广播给其它页面。用「数值比对」防回环：
   * 当本地 rangePct 等于刚刚应用的远端区间时跳过广播（被动方应用后不再反向广播回来），
   * 用户真正拖出的新区间则正常广播——双向同步可靠，且不会 A→B→A 来回循环。
   */
  useEffect(() => {
    if (!pageSyncEnabled) return;
    const applied = lastAppliedRemoteRangeRef.current;
    if (
      applied &&
      Math.abs(applied.start - rangePct.start) < 0.2 &&
      Math.abs(applied.end - rangePct.end) < 0.2
    ) {
      return;
    }
    broadcastVisibleRange(rangePct);
  }, [pageSyncEnabled, rangePct, broadcastVisibleRange]);

  const chartSlots = useRef<(EChartsType | null)[]>([null, null, null, null, null, null]);
  const [registerRev, setRegisterRev] = useState(0);

  const onRegisterChart = useCallback((slot: number, chart: EChartsType | null) => {
    if (chartSlots.current[slot] === chart) return;
    chartSlots.current[slot] = chart;
    setRegisterRev((r) => r + 1);
  }, []);

  const slotModeFor = useCallback(
    (slot: number): MacroChartSlotMode => displayConfig?.slotModes?.[slot] ?? "timeSeries",
    [displayConfig?.slotModes],
  );

  const panelSlicesBySlot = useMemo<Array<MacroChartSlice | null>>(
    () =>
      Array.from({ length: layoutMode }, (_, index) => {
        if (slotModeFor(index) === "usFiscal") {
          const view = fiscalViewsBySlot?.[index];
          if (!view) return null;
          const slice = fiscalChartSlice(view, visibleCategories[0], visibleCategories.at(-1));
          return { categories: slice.categories, series: slice.series };
        }
        const series = buckets[index] ?? [];
        if (series.length === 0) return null;
        const mode = slotModeFor(index);
        if (isAltMacroSlotMode(mode)) {
          return {
            categories: payload.categories,
            series: mode === "seasonal" ? series.slice(0, 1) : series,
          };
        }
        return {
          categories: visibleCategories,
          series: series.map((s) => ({
            ...s,
            data: s.data.slice(i0, i1 + 1),
          })),
        };
      }),
    [
      buckets,
      fiscalViewsBySlot,
      i0,
      i1,
      layoutMode,
      payload.categories,
      slotModeFor,
      visibleCategories,
    ],
  );

  const cardTitleForSlot = useCallback(
    (index: number): string | undefined => {
      if (slotModeFor(index) === "usFiscal") {
        const view = fiscalViewsBySlot?.[index];
        if (!view) return undefined;
        return resolveMacroSlotTitle(index, layoutMode, displayConfig, { seriesLabel: view.title });
      }
      const series = buckets[index] ?? [];
      if (series.length === 0) return undefined;
      return (
        resolveMacroSlotTitle(index, layoutMode, displayConfig, {
          seriesLabel: series[0]?.name,
        }) ?? series[0]?.name
      );
    },
    [buckets, displayConfig, fiscalViewsBySlot, layoutMode, slotModeFor],
  );

  const prevSlotVisualMapsRef = useRef<Record<number, MacroSeriesVisualConfigMap>>({});
  const slotVisualMapsBySlot = useMemo<Array<MacroSeriesVisualConfigMap | undefined>>(() => {
    if (!seriesVisualMap) return Array.from({ length: layoutMode }, () => undefined);
    return Array.from({ length: layoutMode }, (_, slot) => {
      const slice = panelSlicesBySlot[slot];
      const next: MacroSeriesVisualConfigMap = {};
      if (slice) {
        for (const s of slice.series) {
          const k = s.key ?? s.name;
          if (k in seriesVisualMap) next[k] = seriesVisualMap[k]!;
        }
      }
      const prev = prevSlotVisualMapsRef.current[slot];
      if (prev) {
        const prevKeys = Object.keys(prev);
        const nextKeys = Object.keys(next);
        if (
          prevKeys.length === nextKeys.length &&
          nextKeys.every((k) => prev[k] === next[k])
        ) {
          return prev;
        }
      }
      prevSlotVisualMapsRef.current[slot] = next;
      return next;
    });
  }, [layoutMode, panelSlicesBySlot, seriesVisualMap]);

  const cursorLinksBySlot = useMemo(
    () =>
      Array.from({ length: layoutMode }, (_, slotIndex) => ({
        slotIndex,
        onRegister: onRegisterChart,
      })),
    [layoutMode, onRegisterChart],
  );

  const slotDrawHandlers = useMemo(
    () =>
      Array.from({ length: layoutMode }, (_, slotIndex) => ({
        onDrawingsChange: onDrawingsChange
          ? (drawings: MacroDrawing[]) => onDrawingsChange(slotIndex, drawings)
          : undefined,
        onSelectDrawing: onSelectDrawing
          ? (id: string | null) => onSelectDrawing(slotIndex, id)
          : undefined,
        onInteraction: onDrawInteraction ? () => onDrawInteraction(slotIndex) : undefined,
      })),
    [layoutMode, onDrawingsChange, onSelectDrawing, onDrawInteraction],
  );

  const pieYearForSlot = useCallback(
    (slot: number): string | null => {
      if (slotModeFor(slot) !== "pie") return null;
      return resolveSlotPieYear(payload.categories, displayConfig?.slotPieYears, slot);
    },
    [displayConfig?.slotPieYears, payload.categories, slotModeFor],
  );

  const waterfallYearForSlot = useCallback(
    (slot: number): string | null => {
      if (slotModeFor(slot) !== "waterfall") return null;
      return resolveSlotWaterfallYear(payload.categories, displayConfig?.slotWaterfallYears, slot);
    },
    [displayConfig?.slotWaterfallYears, payload.categories, slotModeFor],
  );

  const radarYearForSlot = useCallback(
    (slot: number): string | null => {
      if (slotModeFor(slot) !== "radar") return null;
      return resolveSlotRadarYear(payload.categories, displayConfig?.slotRadarYears, slot);
    },
    [displayConfig?.slotRadarYears, payload.categories, slotModeFor],
  );

  const seasonalYearCountForSlot = useCallback(
    (slot: number): number => {
      if (slotModeFor(slot) !== "seasonal") return 5;
      return resolveSlotSeasonalYearCount(displayConfig?.slotSeasonalYearCount, slot);
    },
    [displayConfig?.slotSeasonalYearCount, slotModeFor],
  );

  const isAltSlotMode = useCallback(
    (slot: number) => isAltMacroSlotMode(slotModeFor(slot)),
    [slotModeFor],
  );

  useEffect(() => {
    const charts: EChartsType[] = [];
    for (let s = 0; s < layoutMode; s++) {
      if (isAltSlotMode(s)) continue;
      const c = chartSlots.current[s];
      if (c && !c.isDisposed()) charts.push(c);
    }
    if (charts.length < 1) return undefined;

    const categories = visibleCategories;
    let linking = false;

    // 类目变化（数据/缩放）后重置选中态，避免沿用过期下标
    activeIndexRef.current = null;
    keyboardLockedRef.current = false;
    hoveredChartRef.current = null;

    const cleanups: (() => void)[] = [];

    const showTipAt = (chart: EChartsType, idx: number) => {
      dispatchCrosshairTip(chart, idx);
    };

    /** 将选中下标应用到来源图（可选）与其它图，并按需广播 */
    const applyActiveIndex = (
      sourceIdx: number,
      index: number,
      includeSource: boolean,
    ) => {
      const src = charts[sourceIdx];
      const srcCats = src && !src.isDisposed() ? categoriesOfChart(src) : [];
      const activeCats = srcCats.length > 0 ? srcCats : categories;
      const len = activeCats.length;
      if (len === 0) return;
      const clamped = Math.max(0, Math.min(len - 1, index));
      activeIndexRef.current = clamped;
      const timeLabel = activeCats[clamped] ?? null;
      if (!timeLabel) return;

      if (includeSource) {
        if (src && !src.isDisposed()) showTipAt(src, clamped);
      }
      charts.forEach((target, ti) => {
        if (ti === sourceIdx || target.isDisposed()) return;
        const targetCats = categoriesOfChart(target);
        const targetIdx = indexForTimeLabel(targetCats, timeLabel);
        if (targetIdx < 0) return;
        showTipAt(target, targetIdx);
      });
      if (pageSyncEnabledRef.current) {
        onLocalCrosshairRef.current?.(timeLabel);
      }
      onCrosshairTimeLabelRef.current?.(timeLabel);
    };

    const hideAll = () => {
      charts.forEach((c) => {
        if (!c.isDisposed()) c.dispatchAction({ type: "hideTip" });
      });
      hoveredChartRef.current = null;
      keyboardLockedRef.current = false;
      if (pageSyncEnabledRef.current) {
        onLocalCrosshairRef.current?.(null);
      }
      onCrosshairTimeLabelRef.current?.(null);
    };

    charts.forEach((source, si) => {
      const zr = source.getZr();
      let raf = 0;

      const onMove = (e: { offsetX?: number; offsetY?: number }) => {
        if (linking) return;
        const ox = e.offsetX ?? 0;
        const oy = e.offsetY ?? 0;

        // 真实位移检测：键控期间忽略微小抖动，鼠标真的移动了才切回 hover 模式
        const last = lastMousePixelRef.current;
        const moved = !last || Math.abs(last.x - ox) + Math.abs(last.y - oy) > 2;
        lastMousePixelRef.current = { x: ox, y: oy };
        if (keyboardLockedRef.current) {
          if (!moved) return;
          keyboardLockedRef.current = false;
        }
        hoveredChartRef.current = source;

        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          if (source.isDisposed()) return;
          try {
            if (!source.containPixel({ gridIndex: 0 }, [ox, oy])) return;
          } catch {
            return;
          }

          const srcCats = categoriesOfChart(source);
          const activeCats = srcCats.length > 0 ? srcCats : categories;
          let dataIndex: number | null = null;
          try {
            const conv = source.convertFromPixel({ seriesIndex: 0 }, [ox, oy]);
            dataIndex = dataIndexFromConvert(conv, activeCats);
          } catch {
            return;
          }
          if (dataIndex === null) return;
          activeIndexRef.current = dataIndex;
          const timeLabel = activeCats[dataIndex] ?? null;
          if (!timeLabel) return;

          if (pageSyncEnabledRef.current) {
            onLocalCrosshairRef.current?.(timeLabel);
          }
          onCrosshairTimeLabelRef.current?.(timeLabel);

          if (charts.length < 2) return;

          linking = true;
          try {
            charts.forEach((target, ti) => {
              if (ti === si || target.isDisposed()) return;
              const targetCats = categoriesOfChart(target);
              const targetIdx = indexForTimeLabel(targetCats, timeLabel);
              if (targetIdx < 0) return;
              showTipAt(target, targetIdx);
            });
          } finally {
            queueMicrotask(() => {
              linking = false;
            });
          }
        });
      };

      zr.on("mousemove", onMove as never);
      cleanups.push(() => {
        cancelAnimationFrame(raf);
        zr.off("mousemove", onMove as never);
      });

      zr.on("globalout", hideAll);
      cleanups.push(() => zr.off("globalout", hideAll));
    });

    // 键盘 ←/→ 单步：作用于「鼠标当前所在的图」，键控时锁定、忽略鼠标，直到鼠标真正移动再解锁
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
      if (drawToolRef.current !== "cursor") return;
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const source = hoveredChartRef.current;
      if (!source || source.isDisposed()) return;
      const si = charts.indexOf(source);
      if (si < 0) return;
      const srcCats = categoriesOfChart(source);
      const len = srcCats.length > 0 ? srcCats.length : categories.length;
      if (len === 0) return;

      ev.preventDefault();
      const base = activeIndexRef.current ?? 0;
      const next = ev.key === "ArrowRight" ? base + 1 : base - 1;
      keyboardLockedRef.current = true;
      applyActiveIndex(si, next, true);
    };
    window.addEventListener("keydown", onKeyDown);
    cleanups.push(() => window.removeEventListener("keydown", onKeyDown));

    return () => {
      cleanups.forEach((fn) => fn());
    };
    }, [layoutMode, registerRev, isAltSlotMode, visibleCategories]);

  useEffect(() => {
    if (!pageSyncEnabled || !remoteCrosshairVersion) return;
    const charts: EChartsType[] = [];
    for (let s = 0; s < layoutMode; s++) {
      if (isAltSlotMode(s)) continue;
      const c = chartSlots.current[s];
      if (c && !c.isDisposed()) charts.push(c);
    }
    if (charts.length === 0) return;

    if (!remoteCrosshairTimeLabel) {
      charts.forEach((c) => c.dispatchAction({ type: "hideTip" }));
      return;
    }

    charts.forEach((target) => {
      const cats = categoriesOfChart(target);
      const idx = indexForTimeLabel(cats, remoteCrosshairTimeLabel);
      if (idx < 0) return;
      dispatchCrosshairTip(target, idx);
    });
  }, [
    layoutMode,
    pageSyncEnabled,
    registerRev,
    remoteCrosshairTimeLabel,
    remoteCrosshairVersion,
    slotModeFor,
    isAltSlotMode,
  ]);

  useEffect(() => {
    if (!pageSyncEnabled || !remoteVisibleRange || !remoteVisibleRangeVersion) return;
    const { startPct, endPct, fromLabel, toLabel } = remoteVisibleRange;
    const len = payload.categories.length;
    if (len < 2) return;

    let nextStart = Math.max(0, Math.min(100, startPct));
    let nextEnd = Math.max(0, Math.min(100, endPct));
    if (nextEnd - nextStart < 1) nextEnd = Math.min(100, nextStart + 1);

    // indexForTimeLabel 兼容跨频率：同类页面传来的类目标签精确命中，
    // 跨页传来的 YYYY-MM-DD 则向下取整到所在类目（周初/月初/季初/年初）
    const fromIdx = indexForTimeLabel(payload.categories, fromLabel);
    const toIdx = indexForTimeLabel(payload.categories, toLabel);
    if (fromIdx >= 0 && toIdx >= 0 && toIdx > fromIdx) {
      nextStart = Math.max(0, Math.min(100, (fromIdx / Math.max(1, len - 1)) * 100));
      nextEnd = Math.max(0, Math.min(100, (toIdx / Math.max(1, len - 1)) * 100));
      if (nextEnd - nextStart < 1) nextEnd = Math.min(100, nextStart + 1);
    }

    // 记录本次应用的区间：导航条若因程序化更新而回调 onRangePctChange，可据此识别并丢弃回声，不再反向广播
    lastAppliedRemoteRangeRef.current = { start: nextStart, end: nextEnd };
    setRangePct((prev) => {
      if (
        Math.abs(prev.start - nextStart) < 0.1 &&
        Math.abs(prev.end - nextEnd) < 0.1
      ) {
        return prev;
      }
      return { start: nextStart, end: nextEnd };
    });
  }, [
    pageSyncEnabled,
    payload.categories,
    remoteVisibleRange,
    remoteVisibleRangeVersion,
  ]);

  const navigator = (
    <MacroTimeRangeNavigator
      categories={payload.categories}
      previewData={payload.series[0]?.data ?? []}
      rangePct={rangePct}
      onRangePctChange={onRangePctChange}
    />
  );

  if (visibleSlots.length === 0) {
    return (
      <div className="flex min-h-[200px] w-full flex-1 items-center justify-center rounded-lg border border-dashed border-fs-border text-sm text-fs-muted">{tr("所有图形已在「单图设置」中关闭显示。")}</div>
    );
  }

  if (gridLayout === 1) {
    const only = visibleSlots[0];
    const mode = slotModeFor(only);
    const panelSlice = panelSlicesBySlot[only] ?? null;
    const cardTitle = cardTitleForSlot(only);
    const handlers = slotDrawHandlers[only];
    const isAltOnly = isAltSlotMode(only);
    const hideNavigator = !payload.categories.length || (mode !== "usFiscal" && isSelfFetchingSlotMode(mode));
    // 手机端会传入固定图高，并在外层页面负责滚动。此时不能继续让单图容器
    // flex-grow / h-full，否则它会占满标签页剩余高度，把时间导航条推到屏幕底部。
    const fixedHeightLayout = Boolean(singleChartHeight && (!hideNavigator || mode === "usFiscal"));
    return (
      <div
        className={`flex min-h-0 w-full min-w-0 flex-col gap-1 ${
          fixedHeightLayout ? "flex-none" : "flex-1"
        }`}
      >
        <ChartCardFrame
          title={cardTitle}
          badge={tr("图 {n}", { n: only + 1 })}
          className={fixedHeightLayout ? "flex-none" : "flex-1"}
          bodyClassName="flex flex-col"
        >
          <MacroChartPanel
            slice={panelSlice}
            compact={false}
            seriesVisualMap={slotVisualMapsBySlot[only]}
            displayConfig={displayConfig}
            recessionBands={recessionBands}
            regimeBands={regimeBands}
            slotMode={mode === "usFiscal" ? "timeSeries" : mode}
            slotIndex={only}
            pieYear={pieYearForSlot(only)}
            waterfallYear={waterfallYearForSlot(only)}
            radarYear={radarYearForSlot(only)}
            seasonalYearCount={seasonalYearCountForSlot(only)}
            chartAreaHeight={
              // CPI 分项矩阵是表格：手机端固定高度会只露出几行，改为随内容自然撑开
              hideNavigator && mode !== "usFiscal" && singleChartHeight ? undefined : (singleChartHeight ?? "100%")
            }
            className={`${fixedHeightLayout ? "" : "h-full"} min-h-0 w-full`}
            drawTool={isAltOnly ? "cursor" : drawTool}
            drawStyle={drawStyle}
            drawings={isAltOnly ? EMPTY_DRAWINGS : (drawingsBySlot[only] ?? EMPTY_DRAWINGS)}
            selectedDrawingId={
              isAltOnly ? null : (selectedDrawingBySlot[only] ?? null)
            }
            onDrawingsChange={isAltOnly ? undefined : handlers?.onDrawingsChange}
            onSelectDrawing={isAltOnly ? undefined : handlers?.onSelectDrawing}
            onInteraction={isAltOnly ? undefined : handlers?.onInteraction}
            cursorLink={isAltOnly ? undefined : cursorLinksBySlot[only]}
          />
        </ChartCardFrame>
        {hideNavigator ? null : navigator}
      </div>
    );
  }

  const gridClass = chartGridClass(gridLayout, {
    stacked,
    gapClass: stacked ? "gap-2.5" : "gap-1.5",
  });

  return (
    <div
      className={
        stacked
          ? "flex w-full flex-col gap-2"
          : "flex min-h-0 w-full flex-1 flex-col gap-1 overflow-hidden"
      }
    >
      <div className={stacked ? gridClass : `${gridClass} min-h-0 min-w-0 flex-1 overflow-hidden`}>
        {visibleSlots.map((i) => {
          const panelSlice = panelSlicesBySlot[i] ?? null;
          const cardTitle = cardTitleForSlot(i);
          const mode = slotModeFor(i);
          const isAlt = isAltSlotMode(i);
          const handlers = slotDrawHandlers[i];
          return (
            <ChartCardFrame
              key={`${gridLayout}-slot-${i}`}
              title={cardTitle}
              badge={tr("图 {n}", { n: i + 1 })}
              className={stacked ? "h-[300px] shrink-0" : "h-full min-h-0"}
            >
              <MacroChartPanel
                slice={panelSlice}
                compact={compact}
                seriesVisualMap={slotVisualMapsBySlot[i]}
                displayConfig={displayConfig}
                recessionBands={recessionBands}
                regimeBands={regimeBands}
                slotMode={mode === "usFiscal" ? "timeSeries" : mode}
                slotIndex={i}
                pieYear={pieYearForSlot(i)}
                waterfallYear={waterfallYearForSlot(i)}
                radarYear={radarYearForSlot(i)}
                seasonalYearCount={seasonalYearCountForSlot(i)}
                className="h-full min-h-0"
                drawTool={isAlt ? "cursor" : drawTool}
                drawStyle={drawStyle}
                drawings={isAlt ? EMPTY_DRAWINGS : (drawingsBySlot[i] ?? EMPTY_DRAWINGS)}
                selectedDrawingId={isAlt ? null : (selectedDrawingBySlot[i] ?? null)}
                onDrawingsChange={isAlt ? undefined : handlers?.onDrawingsChange}
                onSelectDrawing={isAlt ? undefined : handlers?.onSelectDrawing}
                onInteraction={isAlt ? undefined : handlers?.onInteraction}
                cursorLink={panelSlice && !isAlt ? cursorLinksBySlot[i] : undefined}
              />
            </ChartCardFrame>
          );
        })}
      </div>
      {payload.categories.length ? navigator : null}
    </div>
  );
}
