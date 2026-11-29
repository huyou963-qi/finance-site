"use client";
import { RecessionShading } from "@/lib/chart/recessionShading";
import type { NberRecessionBand } from "@/lib/data/nberRecessionBands";
import type { MarketEventDto } from "@/lib/data/marketEvents";
import { marketToMarker, groupEventMarkers } from "@/lib/chart/eventMarkerModel";
import { eventMarkerVisible } from "@/lib/chart/eventSelection";
import { eventFiltersForSource } from "@/lib/chart/eventViewFilters";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  CandlestickSeries,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  HistogramSeries,
  isBusinessDay,
  LineSeries,
  LineType,
  type CandlestickData,
  type ISeriesMarkersPluginApi,
  type LineData,
  type IChartApi,
  type IPriceLine,
  type PriceFormat,
  type ISeriesApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { ChartTimeRangeBrush } from "@/components/chart/ChartTimeRangeBrush";
import { ChartEventMarkersToolbar } from "@/components/chart/ChartEventMarkersToolbar";
import { SubPaneIndicatorSettings } from "@/components/chart/SubPaneIndicatorSettings";
import { FormulaIndicatorDialog } from "@/components/chart/FormulaIndicatorDialog";
import { compileIndicatorFormula, type IndicatorProgram } from "@/lib/chart/indicatorFormula";
import {
  FORMULA_PRESETS,
  formulaOutputColor,
  formulaOutputData,
  formulaVolumes,
  isFormulaIndicator,
  loadSavedFormulas,
  saveFormulas,
  type FormulaIndicatorId,
  type SavedFormula,
  type FormulaPreset,
} from "@/lib/chart/formulaIndicators";
import {
  CLASSIC_INDICATORS,
  loadPresetSettings,
  presetParameters,
  presetSource,
  savePresetSettings,
  type PresetSettings,
  type SubPaneContent,
  type SubPaneIndicator,
} from "@/lib/chart/subPaneIndicators";
import { classifyChartSymbol } from "@/lib/data/chartSymbolProfile";
import { ChartLayersPanel } from "@/components/chart/ChartLayersPanel";
import { drawingPointAtPixel, drawingDragPixel, pauseDrawingNavigation } from "@/lib/chart/drawingPointer";
import { useMarketDrawings } from "@/hooks/useMarketDrawings";
import { MarketDrawingToolbar } from "@/components/chart/MarketDrawingToolbar";
import { createDrawing, pointCount, updateDrawingPoint, type DrawingTool, type MarketDrawing } from "@/lib/chart/marketDrawings";
import { useChartLayers } from "@/hooks/useChartLayers";
import { useVisibleFeatures } from "@/hooks/useVisibleFeatures";
import { MARKET_ADVANCED_OVERLAYS_FEATURE_ID } from "@/lib/access/featureCatalog";
import {
  resolvePriceScaleId,
  type AxisBinding,
} from "@/lib/chart/chartLayers";
import {
  DEFAULT_EVENT_VIEW_FILTERS,
  loadEventViewFilters,
  saveEventViewFilters,
  typeFamiliesToQueryPrefixes,
  type EventViewFilterState,
} from "@/lib/chart/eventViewFilters";
import type { ChartEventMarker } from "@/lib/data/chartEventMarkers";
import { alignEventMarkersToBars } from "@/lib/chart/alignEventMarkers";
import { useLocalCompanyEvents } from "@/lib/equity/useLocalCompanyEvents";
import { localCompanyEventMarkers, type CompanyMilestone } from "@/lib/equity/companyMilestones";
import { unixSecToContextDate } from "@/lib/data/marketEvents";
import { KlineRangeStatsPanel } from "@/components/chart/KlineRangeStatsPanel";
import {
  computeKlineRangeStats,
  computeRangeOverlayPx,
  rangeBarIndexAtPixel,
  computeVisibleRangeExtrema,
  type KlineRangeStatsResult,
} from "@/lib/chart/klineRangeStats";
import {
  computeAllLayerRangeStats,
  type LayerRangeSeriesInput,
  type LayerRangeStatsResult,
} from "@/lib/chart/layerRangeStats";
import {
  pickDrawingAt,
  type DrawingHitTarget,
} from "@/lib/chart/drawingHitTest";
import { copyElementScreenshotToClipboard } from "@/lib/copyElementScreenshot";
import {
  klineDebugLog,
  logCandleSeriesReport,
} from "@/lib/data/klineDebug";
import { mergeKlinePayload } from "@/lib/data/klineMerge";
import type { KlinePayload } from "@/lib/data/types";
import {
  bollinger,
  kdj,
  macd,
  rsi,
  sma,
} from "@/lib/chart/technicalIndicators";
import {
  DEFAULT_INDICATOR_SETTINGS,
  loadIndicatorSettings,
  MA_COLORS,
  parseMaPeriodsInput,
  sanitizeIndicatorSettings,
  saveIndicatorSettings,
  type IndicatorSettings,
} from "@/lib/chart/indicatorSettings";
import {
  colorsForKlineMode,
  DEFAULT_KLINE_CANDLE_COLOR_MODE,
  KLINE_CANDLE_COLOR_MODE_LABEL,
  KLINE_CANDLE_COLOR_MODES,
  loadKlineCandleColorMode,
  saveKlineCandleColorMode,
  type KlineCandleColorMode,
  type KlineCandleColors,
} from "@/lib/chart/klineColorScheme";
import {
  peLineFromQuarterlyPe,
  ttmPeLineFromCandles,
  type QuarterlyPePoint,
  type TtmEpsPoint,
} from "@/lib/data/ttmPeSeries";
import {
  ChartDrawingOverlay,
  type DrawingDraftPreview,
  type SvgOverlayShape,
  type VisibleExtremaOverlay,
} from "@/components/chart/ChartDrawingOverlay";
import type { RangeStatWireSegment } from "@/lib/klinePageSyncChannel";
import { floorBarIndexForTime } from "@/lib/pageSyncChannel";
import type { PriceAdjustmentMode } from "@/lib/equity/priceAdjustment";
import {
  barMsForInterval,
  isKlineDateInterval,
  isKlineInterval,
  KLINE_PAGE_SIZE,
  klineExclusiveCutBeforeOldest,
  type KlineInterval,
} from "@/lib/data/klineShared";
import { randomUUID } from "@/lib/randomId";
import { KLINE, SITE } from "@/lib/siteTheme";
import { useTr } from "@/i18n/TextProvider";
import type { Tr } from "@/i18n/text";
import { useLocale } from "next-intl";
import { formatCompactNumber } from "@/lib/i18n/format";

/** 首屏与每次向左追加的条数（与 /api/data/klines?limit= 一致） */
const KLINE_INITIAL_LIMIT = KLINE_PAGE_SIZE;

/**
 * 将 lightweight-charts 横轴 `Time`（UTCTimestamp / BusinessDay / ISO 串）统一为 Unix 秒。
 * 日/周 K 的 `getVisibleRange().from` 常为 BusinessDay，若用 `typeof === "number"` 判断会永远为 false，导致向左预取历史从不触发。
 */
function horzTimeToUnixSec(t: Time): number | null {
  if (typeof t === "number" && Number.isFinite(t)) return t;
  if (typeof t === "string") {
    const ms = Date.parse(t);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  }
  if (isBusinessDay(t)) {
    return Math.floor(Date.UTC(t.year, t.month - 1, t.day) / 1000);
  }
  return null;
}

/** 可见逻辑索引左缘小于等于该值时尝试加载更早 K 线（与柱数无关，略放大以减少漏触发） */
const LOGICAL_PREFETCH_EDGE = 240;

export type StockChartWorkspaceProps = {
  formulaIndicatorsPreview?: boolean;
  symbol: string;
  interval: string;
  recessionBands?: readonly NberRecessionBand[];
  /** 数据源固定 Yahoo（保留字段以兼容调用方；仅作 localStorage key 前缀） */
  source?: string;
  /** K 线价格复权（默认前复权；见 GET /api/data/klines?adjust=） */
  priceAdjustment?: PriceAdjustmentMode;
  /** 占满父级剩余高度（行情页全屏用） */
  fillHeight?: boolean;
  /** 数据源说明（如 attribution），供顶栏展示 */
  onAttributionChange?: (text: string | null) => void;
  /** 当前标的 K 线拉取成功（含周期切换后成功）时回调，例如收起联想列表避免遮挡图 */
  onKlineLoadSuccess?: () => void;

  /** ---------- 多页面同步（BroadcastChannel，仅行情页勾选「页面同步」时） ---------- */
  pageSyncEnabled?: boolean;
  /** 勾选同步后递增，用于向其它标签广播当前可见时间区间（leader） */
  pageSyncLeadNonce?: number;
  /** leader 快照（当前周期 + 可见时间 unix 秒 + 区间统计时间锚点） */
  onPageSyncLeaderSnapshot?: (payload: {
    interval: string;
    visible: { from: number; to: number };
    rangeStats: RangeStatWireSegment[];
  }) => void;
  /** 远端可见时间区间（Unix 秒）；版本号变化时重新应用 */
  remoteVisibleTimeRange?: { from: number; to: number } | null;
  /** 递增则重新应用 remoteVisibleTimeRange；0 表示尚未同步 */
  remoteVisibleTimeRangeVersion?: number;
  /** 远端十字线锚点（某根 K 线的 time）；版本变化时应用 */
  remoteCrosshairTime?: number | null;
  /** 递增则应用十字线；0 表示尚未同步 */
  remoteCrosshairVersion?: number;
  /** 远端区间统计（柱起止 Unix 秒）；版本变化时按本地 K 线重映射 */
  remoteRangeSpecs?: RangeStatWireSegment[] | null;
  /** 递增则应用 remoteRangeSpecs；0 表示尚未同步 */
  remoteRangeSpecsVersion?: number;
  /** 本图区间统计变化时广播（页面同步开启） */
  onRangeSpecsBroadcast?: (ranges: RangeStatWireSegment[]) => void;
  /** 本图可见区间变化（用户缩放/平移；页面同步开启时广播） */
  onLocalVisibleTimeRange?: (from: number, to: number) => void;
  /** 本图可见区间变化（始终回调，供事件列表等） */
  onVisibleTimeRangeChange?: (from: number, to: number) => void;
  /** 本图十字锚定的柱时间 */
  onLocalCrosshairTime?: (time: UTCTimestamp | null) => void;
  /** 若设置则将「主图叠加 / 区间统计 / 画图工具 / 清除画线」挂载到该 DOM 节点（如行情页顶栏） */
  toolbarPortalEl?: HTMLElement | null;
  /** Mobile chart configuration is rendered inside the page's settings panel. */
  settingsPortalEl?: HTMLElement | null;
  /** 点击事件标记时回调（用于侧栏定位） */
  onEventMarkerClick?: (payload: {
    id: string;
    time: number;
    title: string;
    source: string;
    eventIds?: string[];
  }) => void;
  localEvents?: CompanyMilestone[];
  chartEvents?: MarketEventDto[];
  selectedEventId?: string | null;
  /**
   * 受控：统一事件筛选（行情页由右侧事件面板管理时传入）。
   * 未传入时组件内自管 localStorage，并在顶栏展示图层开关。
   */
  eventViewFilters?: EventViewFilterState;
  onEventViewFiltersChange?: (prefs: EventViewFilterState) => void;
  /** 事件筛选器展开时暂时收起副图。用户仍可通过恢复入口显式展开。 */
  forceHideSubPanes?: boolean;
  /** 外部请求定位到某根 K 线时间（Unix 秒）；版本递增时应用 */
  seekToTimeSec?: number | null;
  seekToTimeVersion?: number;
};

/** 单个副图：成交量或振荡指标之一 */
type SubPaneState = { visible: boolean; content: SubPaneContent };
type SubPaneSlot = 1 | 2;
type SubPaneHandles = { content: SubPaneContent; program?: IndicatorProgram; unsupported: boolean; series: SubPaneSeriesApi[] };
const FORMULA_PANE_PREFS_KEY = "market-formula-pane-selection-v1";
const DEFAULT_SUB_PANES: Record<SubPaneSlot, SubPaneState> = {
  1: { visible: false, content: "volume" },
  2: { visible: false, content: "kdj" },
};
const emptySubPanes = (): Record<SubPaneSlot, SubPaneHandles | undefined> => ({ 1: undefined, 2: undefined });

function panePreferenceKey(slot: SubPaneSlot, preview: boolean): string {
  return preview ? FORMULA_PANE_PREFS_KEY + slot : `market-indicator-pane-selection-v1-${slot}`;
}

function readPanePreference(slot: SubPaneSlot, formulas: SavedFormula[], preview: boolean): SubPaneState {
  try {
    const raw = localStorage.getItem(panePreferenceKey(slot, preview));
    if (raw) {
      const { content, visible } = JSON.parse(raw) as Partial<SubPaneState>;
      if (typeof visible === "boolean" && content && (
        CLASSIC_INDICATORS.some(item => item.id === content) ||
        (preview && (FORMULA_PRESETS.some(item => item.id === content) || formulas.some(item => item.id === content)))
      )) return { content, visible };
    }
  } catch {
    /* preferences unavailable */
  }
  return DEFAULT_SUB_PANES[slot];
}

/** 副图指标参数（KDJ / MACD / RSI 由用户设置面板调节） */
type SubPaneIndicatorParams = Pick<IndicatorSettings, "kdj" | "macd" | "rsi">;

export type PersistedDrawing = MarketDrawing;

const EMPTY_VOLUMES: number[] = [];

type SubPaneScaleKey = "a" | "b";

/** 副图顶栏高度（px）；scaleMargins 同步预留，避免压在成交量柱/指标线上 */
const SUB_PANE_TOOLBAR_PX = 46;

/** 收起的副图共用时间轴下方的一行恢复入口。 */
const COLLAPSED_SUB_PANE_BAR_PX = 46;

const KLINE_CHART_TEXT_COLOR = KLINE.text;

/**
 * 顶栏 top 写入 chart 容器 CSS 变量，与测量同一时刻生效。
 * 若只用 React `style={{ top: n }}`，setState 可能晚于绘制提交，拖分界时副图2 顶栏会慢一拍，点按钮再渲染才对齐。
 */
function writeToolbarTopCssVars(
  area: HTMLElement,
  slot1: { top: number } | null,
  slot2: { top: number } | null,
): void {
  if (slot1) {
    area.style.setProperty("--kline-sp1-top", `${slot1.top}px`);
  } else {
    area.style.removeProperty("--kline-sp1-top");
  }
  if (slot2) {
    area.style.setProperty("--kline-sp2-top", `${slot2.top}px`);
  } else {
    area.style.removeProperty("--kline-sp2-top");
  }
}

/** 按当前 pane 高度把顶栏换算进 scaleMargins，使绘制区始终在该条带之下 */
function applySubPaneToolbarScaleMargins(
  chart: IChartApi,
  toolbarPx: number,
  subPane1: { visible: boolean; content: SubPaneContent },
  subPane2: { visible: boolean; content: SubPaneContent },
): void {
  const panes = chart.panes();
  let index = 1;
  for (const [slot, pane] of [["a", subPane1], ["b", subPane2]] as const) {
    if (!pane.visible) continue;
    const paneIndex = index++;
    const height = panes[paneIndex]?.getHeight();
    if (!height) continue;
    const top = Math.max(pane.content === "macd" ? 0.3 : 0.12, Math.min(0.82, toolbarPx / height));
    const scales = pane.content === "volume" ? [`vol_${slot}`]
      : pane.content === "macd" ? [`macd_${slot}`, "right"] : ["right"];
    for (const scale of scales) {
      chart.priceScale(scale, paneIndex).applyOptions({ scaleMargins: { top, bottom: 0 } });
    }
  }
}

type SubPaneSeriesApi = ISeriesApi<"Line" | "Histogram", Time>;

function indicatorPriceFormat(format: FormulaPreset["format"]): PriceFormat | undefined {
  if (format === "percent") return { type: "percent", precision: 2, minMove: 0.01 };
  if (format === "volume") return { type: "volume", precision: 0, minMove: 1 };
  if (format === "multiple") return { type: "custom", minMove: 0.01, formatter: value => `${value.toFixed(2)}×` };
}

function subPaneVolumeData(candles: CandlestickData[], volumes: number[], colors: KlineCandleColors) {
  return candles.map((candle, i) => {
    const value = volumes[i];
    if (!Number.isFinite(value)) return { time: candle.time };
    return { time: candle.time, value, color: candle.close >= candle.open ? colors.volumeUp : colors.volumeDown };
  });
}

function appendSubPaneSeries(
  chart: IChartApi,
  candles: CandlestickData[],
  volumes: number[],
  paneIndex: number,
  content: SubPaneContent,
  scaleKey: SubPaneScaleKey,
  ttmPeLine: LineData[],
  params: SubPaneIndicatorParams,
  candleColors: KlineCandleColors,
  program: IndicatorProgram | undefined,
  actualVolumes: readonly number[] | undefined,
  preset: FormulaPreset | undefined,
  unsupported: boolean,
): SubPaneSeriesApi[] {
  if (!candles.length) return [];
  if (unsupported && content !== "volume" && content !== "macd") return [chart.addSeries(LineSeries, { priceLineVisible: false }, paneIndex)];
  if (program) {
    const points = formulaOutputData(program, candles, actualVolumes, candleColors);
    const priceFormat = indicatorPriceFormat(preset?.format);
    return program.outputs.map((output, i) => {
      const options = {
        color: formulaOutputColor(output, i),
        title: i === 0 && preset?.id === "formula:atrp" ? preset.name : output.name,
        priceLineVisible: false,
        ...(priceFormat ? { priceFormat } : {}),
      };
      const series = output.plot === "line"
        ? chart.addSeries(LineSeries, { ...options, lineWidth: 1 }, paneIndex)
        : chart.addSeries(HistogramSeries, options, paneIndex);
      series.setData(points[i]!);
      return series;
    });
  }
  if (content === "volume") {
    const sid = `vol_${scaleKey}`;
    const vol = chart.addSeries(
      HistogramSeries,
      {
        title: "成交量",
        priceFormat: { type: "volume" },
        priceScaleId: sid,
      },
      paneIndex,
    );
    chart.priceScale(sid, paneIndex).applyOptions({
      scaleMargins: { top: 0.14, bottom: 0 },
    });
    vol.setData(subPaneVolumeData(candles, volumes, candleColors));
    return [vol];
  }
  if (content === "kdj") {
    const { k, d, j } = kdj(candles, params.kdj.n, params.kdj.m1, params.kdj.m2);
    const ks = chart.addSeries(
      LineSeries,
      { title: "K", color: "#fbbf24", lineWidth: 1 },
      paneIndex,
    );
    const ds = chart.addSeries(
      LineSeries,
      { title: "D", color: "#60a5fa", lineWidth: 1 },
      paneIndex,
    );
    const js = chart.addSeries(
      LineSeries,
      { title: "J", color: "#f472b6", lineWidth: 1 },
      paneIndex,
    );
    ks.setData(k);
    ds.setData(d);
    js.setData(j);
    return [ks, ds, js];
  }
  if (content === "macd") {
    const { dif, dea, hist } = macd(
      unsupported ? [] : candles,
      params.macd.fast,
      params.macd.slow,
      params.macd.signal,
    );
    const sid = `macd_${scaleKey}`;
    const difs = chart.addSeries(
      LineSeries,
      { title: "DIF", color: "#fbbf24", lineWidth: 1 },
      paneIndex,
    );
    const deas = chart.addSeries(
      LineSeries,
      { title: "DEA", color: "#60a5fa", lineWidth: 1 },
      paneIndex,
    );
    const hi = chart.addSeries(
      HistogramSeries,
      { title: "MACD", color: candleColors.volumeUp, priceScaleId: sid },
      paneIndex,
    );
    chart.priceScale(sid, paneIndex).applyOptions({
      scaleMargins: { top: 0.3, bottom: 0 },
    });
    difs.setData(dif);
    deas.setData(dea);
    hi.setData(hist);
    return [difs, deas, hi];
  }
  if (content === "rsi") {
    const r = rsi(candles, params.rsi.period);
    const rs = chart.addSeries(
      LineSeries,
      { title: "RSI", color: "#a78bfa", lineWidth: 1 },
      paneIndex,
    );
    rs.setData(r);
    return [rs];
  }
  if (content === "ttmpe") {
    const rs = chart.addSeries(
      LineSeries,
      {
        title: "TTM PE",
        priceFormat: indicatorPriceFormat("multiple"),
        color: "#22d3ee",
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: true,
      },
      paneIndex,
    );
    if (ttmPeLine.length) rs.setData(ttmPeLine);
    return [rs];
  }
  // 保持公式切换与数据可用性变化中的窗格顺序。
  return [chart.addSeries(LineSeries, { priceLineVisible: false }, paneIndex)];
}

function updateSubPaneSeriesData(
  handles: SubPaneHandles | undefined,
  content: SubPaneContent,
  candles: CandlestickData[],
  volumes: number[],
  ttmPeLine: LineData[],
  params: SubPaneIndicatorParams,
  candleColors: KlineCandleColors,
  program: IndicatorProgram | undefined,
  actualVolumes: readonly number[] | undefined,
): void {
  if (!handles || handles.unsupported || handles.content !== content || handles.program !== program || !candles.length) return;
  const apis = handles.series;
  if (program) {
    const points = formulaOutputData(program, candles, actualVolumes, candleColors);
    apis.forEach((api, i) => api.setData(points[i]!));
    return;
  }
  if (content === "volume" && apis[0]) {
    apis[0].setData(subPaneVolumeData(candles, volumes, candleColors));
    return;
  }
  if (content === "kdj" && apis.length >= 3) {
    const { k, d, j } = kdj(candles, params.kdj.n, params.kdj.m1, params.kdj.m2);
    apis[0]!.setData(k);
    apis[1]!.setData(d);
    apis[2]!.setData(j);
    return;
  }
  if (content === "macd" && apis.length >= 3) {
    const { dif, dea, hist } = macd(
      candles,
      params.macd.fast,
      params.macd.slow,
      params.macd.signal,
    );
    apis[0]!.setData(dif);
    apis[1]!.setData(dea);
    apis[2]!.setData(hist);
    return;
  }
  if (content === "rsi" && apis[0]) {
    apis[0].setData(rsi(candles, params.rsi.period));
    return;
  }
  if (content === "ttmpe" && apis[0]) {
    apis[0].setData(ttmPeLine);
  }
}

/** 十字光标当前柱 OHLCV（图内浮动框） */
type CrosshairOhlcv = {
  timeLabel: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
  time: Time;
  /** 相对图宽的横坐标，用于决定浮窗靠左/靠右避让光标 */
  cursorX: number;
  /** 叠加层在该时间点的值 */
  layers?: { label: string; color: string; value: number | null }[];
};

/** Layer 绑到哪个 pane / priceScale */
function resolveLayerPlacement(
  axis: AxisBinding,
  sub1Visible: boolean,
  sub2Visible: boolean,
): { paneIndex: number; priceScaleId: string } {
  if (axis.mode === "pane") {
    if (axis.paneSlot === "sub1" && sub1Visible) {
      return { paneIndex: 1, priceScaleId: "right" };
    }
    if (axis.paneSlot === "sub2" && sub2Visible) {
      return { paneIndex: sub1Visible ? 2 : 1, priceScaleId: "right" };
    }
    return {
      paneIndex: 0,
      priceScaleId: resolvePriceScaleId({
        mode: "scale",
        scaleId: `pane_fb_${axis.paneSlot}`,
      }),
    };
  }
  return { paneIndex: 0, priceScaleId: resolvePriceScaleId(axis) };
}

function valueAtTime(
  points: LineData[],
  time: Time,
): number | null {
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i]!;
    if (p.time === time) return p.value;
    if (typeof p.time === "number" && typeof time === "number" && p.time < time) {
      return p.value;
    }
  }
  return null;
}

/** 十字光标 / 时间轴统一日期：YYYY/MM/DD（UTC 日历日） */
function formatYyyyMmDdUtc(sec: number): string {
  const d = new Date(sec * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}/${m}/${day}`;
}

function formatBarTimeLabel(t: Time, intervalRaw: string, intradayOffsetSec = 0): string {
  const sec = horzTimeToUnixSec(t);
  if (sec == null) return String(t);
  const iv = intervalRaw;
  if (iv === "15m" || iv === "1h" || iv === "4h") {
    const localSec = sec + intradayOffsetSec;
    const d = new Date(localSec * 1000);
    const h = String(d.getUTCHours()).padStart(2, "0");
    const mi = String(d.getUTCMinutes()).padStart(2, "0");
    return `${formatYyyyMmDdUtc(localSec)} ${h}:${mi}`;
  }
  return formatYyyyMmDdUtc(sec);
}

function chartTimeFormatter(t: Time): string {
  const sec = horzTimeToUnixSec(t);
  if (sec == null) return "";
  return formatYyyyMmDdUtc(sec);
}

function fmtPriceCompact(x: number): string {
  if (!Number.isFinite(x)) return "—";
  const a = Math.abs(x);
  if (a >= 1000) return x.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  if (a >= 1) return x.toLocaleString("zh-CN", { maximumFractionDigits: 4 });
  return x.toLocaleString("zh-CN", { maximumFractionDigits: 6 });
}

function fmtVolumeZh(v: number, locale: string): string {
  if (!Number.isFinite(v) || v < 0) return "—";
  if (locale === "en") return formatCompactNumber(v, "en", 2);
  if (v >= 1e8) return `${(v / 1e8).toFixed(2)} 亿`;
  if (v >= 1e4) return `${(v / 1e4).toFixed(2)} 万`;
  return v.toLocaleString("zh-CN", { maximumFractionDigits: 0 });
}

/** 与 lightweight-charts 内部 MIN_PANE_HEIGHT 一致 */
const MIN_PANE_PX = 30;

/** 多区间统计：每条区间独立颜色（竖线与弹窗标题同色） */
const RANGE_PALETTE = [
  "#f59e0b",
  "#22d3ee",
  "#a78bfa",
  "#fb7185",
  "#84cc16",
  "#fb923c",
];

type RangeStatEntry = {
  id: string;
  color: string;
  i0: number;
  i1: number;
  stats: KlineRangeStatsResult;
  /** 叠加资产 / 运算层在同区间内的统计 */
  layerStats: LayerRangeStatsResult[];
};

function derivedToLayerRangeInputs(
  derived: { label: string; color: string; points: { time: unknown; value: number }[] }[],
): LayerRangeSeriesInput[] {
  return derived.map((d) => ({
    label: d.label,
    color: d.color,
    points: d.points
      .map((p) => {
        const time =
          typeof p.time === "number"
            ? p.time
            : typeof p.time === "string"
              ? Math.floor(Date.parse(p.time) / 1000)
              : NaN;
        return { time, value: p.value };
      })
      .filter((p) => Number.isFinite(p.time) && Number.isFinite(p.value)),
  }));
}

function candlesToTimedBars(
  candles: CandlestickData[],
): { time: number }[] {
  const out: { time: number }[] = [];
  for (const c of candles) {
    const t =
      typeof c.time === "number"
        ? c.time
        : typeof c.time === "string"
          ? Math.floor(Date.parse(c.time) / 1000)
          : null;
    out.push({ time: t != null && Number.isFinite(t) ? t : Number.NaN });
  }
  return out;
}

function buildRangeStatEntry(
  candles: CandlestickData[],
  volumes: number[],
  i0: number,
  i1: number,
  interval: string,
  color: string,
  layerInputs: LayerRangeSeriesInput[],
  id?: string,
): RangeStatEntry | null {
  const stats = computeKlineRangeStats(candles, volumes, i0, i1, interval);
  if (!stats) return null;
  return {
    id: id ?? randomUUID(),
    color,
    i0,
    i1,
    stats,
    layerStats: computeAllLayerRangeStats(
      candlesToTimedBars(candles),
      i0,
      i1,
      layerInputs,
    ),
  };
}

function nearestBarIndexForTime(
  candles: CandlestickData[],
  targetTime: number,
): number {
  if (!candles.length) return 0;
  let bestI = 0;
  let bestD = Infinity;
  for (let i = 0; i < candles.length; i++) {
    const tt = candles[i].time as number;
    const d = Math.abs(tt - targetTime);
    if (d < bestD) {
      bestD = d;
      bestI = i;
    }
  }
  return bestI;
}

function mapTimePairToBarIndices(
  candles: CandlestickData[],
  fromTime: number,
  toTime: number,
): { i0: number; i1: number } | null {
  if (!candles.length) return null;
  let f = fromTime;
  let t = toTime;
  if (f > t) [f, t] = [t, f];
  let i0 = nearestBarIndexForTime(candles, f);
  let i1 = nearestBarIndexForTime(candles, t);
  if (i0 > i1) [i0, i1] = [i1, i0];
  return { i0, i1 };
}

function serializeRangeEntriesToWire(
  entries: RangeStatEntry[],
  candles: CandlestickData[],
): RangeStatWireSegment[] {
  const out: RangeStatWireSegment[] = [];
  for (const r of entries) {
    const t0 = candles[r.i0]?.time;
    const t1 = candles[r.i1]?.time;
    if (typeof t0 !== "number" || typeof t1 !== "number") continue;
    out.push({ color: r.color, fromTime: t0, toTime: t1 });
  }
  return out;
}

function wireSpecsToRangeEntries(
  specs: RangeStatWireSegment[],
  candles: CandlestickData[],
  volumes: number[],
  interval: string,
  layerInputs: LayerRangeSeriesInput[] = [],
): RangeStatEntry[] {
  const out: RangeStatEntry[] = [];
  for (const s of specs) {
    const m = mapTimePairToBarIndices(candles, s.fromTime, s.toTime);
    if (!m) continue;
    const entry = buildRangeStatEntry(
      candles,
      volumes,
      m.i0,
      m.i1,
      interval,
      s.color,
      layerInputs,
    );
    if (!entry) continue;
    out.push(entry);
  }
  return out;
}

function rangePanelTitle(index: number, tr: Tr): string {
  return index === 0 ? tr("区间统计") : tr("区间统计{n}", { n: index + 1 });
}

/** 指标设置弹层内的紧凑数字输入 */
function IndicatorNumField({
  label,
  value,
  min,
  max,
  step = 1,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onCommit: (n: number) => void;
}) {
  const tx = useTr();
  return (
    <label className="flex items-center gap-1 text-[11px] text-fs-muted">
      <span className="shrink-0">{tx(label)}</span>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onCommit(n);
        }}
        className="w-14 rounded border border-fs-border bg-fs-elevated px-1.5 py-0.5 text-fs-text outline-none focus:border-fs-accent/70"
      />
    </label>
  );
}

export function StockChartWorkspace({
  symbol,
  interval,
  source = "yahoo",
  priceAdjustment = "forward",
  fillHeight = false,
  onAttributionChange,
  onKlineLoadSuccess,
  recessionBands,
  pageSyncEnabled = false,
  pageSyncLeadNonce = 0,
  onPageSyncLeaderSnapshot,
  remoteVisibleTimeRange = null,
  remoteVisibleTimeRangeVersion = 0,
  remoteCrosshairTime = null,
  remoteCrosshairVersion = 0,
  remoteRangeSpecs = null,
  remoteRangeSpecsVersion = 0,
  onRangeSpecsBroadcast,
  onLocalVisibleTimeRange,
  onVisibleTimeRangeChange,
  onLocalCrosshairTime,
  toolbarPortalEl = null,
  settingsPortalEl = null,
  onEventMarkerClick,
  localEvents,
  chartEvents,
  selectedEventId,
  eventViewFilters: eventViewFiltersProp,
  onEventViewFiltersChange,
  forceHideSubPanes = false,
  seekToTimeSec = null,
  seekToTimeVersion = 0,
  formulaIndicatorsPreview = false,
}: StockChartWorkspaceProps) {
  const tx = useTr();
  const locale = useLocale();
  const localEventStore = useLocalCompanyEvents(symbol, localEvents === undefined);
  const localChartEvents = localEvents ?? localEventStore.events;
  const selectedEventIdRef = useRef(selectedEventId);
  selectedEventIdRef.current = selectedEventId;
  const chartAreaRef = useRef<HTMLDivElement>(null);
  const chartViewRef = useRef<{ key: string; range: ReturnType<ReturnType<IChartApi["timeScale"]>["getVisibleRange"]> } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const recessionBandsRef = useRef(recessionBands);
  recessionBandsRef.current = recessionBands;
  const recessionShadingRef = useRef<RecessionShading | null>(null);
  useEffect(() => { recessionShadingRef.current?.refresh(); }, [recessionBands]);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick", Time> | null>(null);
  const observationLineRef = useRef<ISeriesApi<"Line", Time> | null>(null);
  const eventMarkersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const eventMarkersDataRef = useRef<ChartEventMarker[]>([]);
  const onEventMarkerClickRef = useRef(onEventMarkerClick);
  onEventMarkerClickRef.current = onEventMarkerClick;
  const eventViewFiltersControlled = eventViewFiltersProp !== undefined;
  const [eventViewFiltersInternal, setEventViewFiltersInternal] =
    useState<EventViewFilterState>(DEFAULT_EVENT_VIEW_FILTERS);
  const eventViewFilters = eventViewFiltersProp ?? eventViewFiltersInternal;
  const setEventViewFilters = useCallback(
    (next: EventViewFilterState) => {
      if (onEventViewFiltersChange) {
        onEventViewFiltersChange(next);
        return;
      }
      setEventViewFiltersInternal(next);
    },
    [onEventViewFiltersChange],
  );
  const [candleColorMode, setCandleColorMode] = useState<KlineCandleColorMode>(
    DEFAULT_KLINE_CANDLE_COLOR_MODE,
  );
  const candleColors = useMemo(
    () => colorsForKlineMode(candleColorMode),
    [candleColorMode],
  );
  const candleColorsRef = useRef(candleColors);
  candleColorsRef.current = candleColors;
  /** 可见区间变化时触发事件标记刷新 */
  const [markerRangeTick, setMarkerRangeTick] = useState(0);
  useEffect(() => {
    if (!eventViewFiltersControlled) {
      setEventViewFiltersInternal(loadEventViewFilters());
    }
    setCandleColorMode(loadKlineCandleColorMode());
  }, [eventViewFiltersControlled]);
  useEffect(() => {
    if (eventViewFiltersControlled) return;
    saveEventViewFilters(eventViewFiltersInternal);
  }, [eventViewFiltersControlled, eventViewFiltersInternal]);
  useEffect(() => {
    saveKlineCandleColorMode(candleColorMode);
  }, [candleColorMode]);
  const nativeHandlesRef = useRef<{
    userPriceLines: IPriceLine[];
    userTrendLines: ISeriesApi<"Line", Time>[];
    /** 主图叠加均线句柄（图表重建时清空）；BOLL 与 MA 可同时存在，分别持有以便增量刷新 */
    overlayLines: {
      boll: ISeriesApi<"Line", Time>[];
      ma: ISeriesApi<"Line", Time>[];
    };
    /** 槽位独立持有序列，允许同一公式在两块副图使用。 */
    subPaneSeries: Record<SubPaneSlot, SubPaneHandles | undefined>;
    /** 多资产/基本面 Layer 折线（与 derived 顺序对齐） */
    layerSeries: { id: string; api: ISeriesApi<"Line", Time> }[];
  }>({
    userPriceLines: [],
    userTrendLines: [],
    overlayLines: { boll: [], ma: [] },
    subPaneSeries: emptySubPanes(),
    layerSeries: [],
  });

  const [payload, setPayload] = useState<KlinePayload | null>(null);
  const payloadRef = useRef<KlinePayload | null>(null);
  payloadRef.current = payload;
  const historyExhaustedRef = useRef(true);
  const loadingOlderRef = useRef(false);
  const [hint, setHint] = useState<string | null>(null);
  const [klineError, setKlineError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tool, setTool] = useState<DrawingTool>("cursor");
  const toolRef = useRef<DrawingTool>("cursor");
  /**
   * 技术指标参数（用户级偏好，跨标的共享）。首屏用默认值以保证 SSR/CSR 一致，
   * 挂载后从 localStorage 覆盖。maOn / bollOn 可同时开启。
   */
  const [indicators, setIndicators] = useState<IndicatorSettings>(
    DEFAULT_INDICATOR_SETTINGS,
  );
  const [indicatorSettingsHydrated, setIndicatorSettingsHydrated] = useState(false);
  useEffect(() => {
    setIndicators(loadIndicatorSettings());
    setIndicatorSettingsHydrated(true);
  }, []);
  useEffect(() => {
    if (indicatorSettingsHydrated) saveIndicatorSettings(indicators);
  }, [indicatorSettingsHydrated, indicators]);
  const indicatorsRef = useRef(indicators);
  indicatorsRef.current = indicators;
  /** 主图叠加结构性签名：开关 + MA 周期列表变化需重建图（增删序列条数） */
  const overlayStructKey = `${indicators.maOn ? indicators.maPeriods.join("-") : ""}|${
    indicators.bollOn ? "b" : ""
  }`;
  const subParams = useMemo<SubPaneIndicatorParams>(
    () => ({
      kdj: indicators.kdj,
      macd: indicators.macd,
      rsi: indicators.rsi,
    }),
    [indicators.kdj, indicators.macd, indicators.rsi],
  );
  /** 主图叠加设置弹层开关 */
  const [overlayMenuOpen, setOverlayMenuOpen] = useState(false);
  const overlayMenuRef = useRef<HTMLDivElement>(null);
  /** MA 周期用文本框自由编辑，失焦/回车时提交（parseMaPeriodsInput 规范化） */
  const [maPeriodsInput, setMaPeriodsInput] = useState(
    indicators.maPeriods.join(", "),
  );
  useEffect(() => {
    setMaPeriodsInput(indicators.maPeriods.join(", "));
  }, [indicators.maPeriods]);

  /** 局部修改指标设置：合并后统一 sanitize，保证周期/乘数取值合法 */
  const patchIndicators = useCallback(
    (patch: Partial<IndicatorSettings>) => {
      setIndicators((s) => sanitizeIndicatorSettings({ ...s, ...patch }));
    },
    [],
  );
  const commitMaPeriods = useCallback(() => {
    setIndicators((s) => ({
      ...s,
      maPeriods: parseMaPeriodsInput(maPeriodsInput),
    }));
  }, [maPeriodsInput]);
  /** 两个副图可独立选成交量/指标、可单独关闭 */
  const [panePreference1, setPanePreference1] = useState<SubPaneState>(DEFAULT_SUB_PANES[1]);
  const [panePreference2, setPanePreference2] = useState<SubPaneState>(DEFAULT_SUB_PANES[2]);
  const [paneShownWhileEventsOpen, setPaneShownWhileEventsOpen] = useState<Partial<Record<SubPaneSlot, boolean>>>({});
  const [savedFormulas, setSavedFormulas] = useState<SavedFormula[]>([]);
  const [presetSettings, setPresetSettings] = useState<PresetSettings>({});
  const [formulaDialogSlot, setFormulaDialogSlot] = useState<SubPaneSlot | null>(null);
  const [paneSettingsSlot, setPaneSettingsSlot] = useState<SubPaneSlot | null>(null);

  useEffect(() => {
    const formulas = formulaIndicatorsPreview ? loadSavedFormulas() : [];
    setSavedFormulas(formulas);
    if (formulaIndicatorsPreview) setPresetSettings(loadPresetSettings());
    setPanePreference1(readPanePreference(1, formulas, formulaIndicatorsPreview));
    setPanePreference2(readPanePreference(2, formulas, formulaIndicatorsPreview));
  }, [formulaIndicatorsPreview]);

  useEffect(() => {
    if (!forceHideSubPanes) setPaneShownWhileEventsOpen({});
  }, [forceHideSubPanes]);

  const subPane1 = useMemo<SubPaneState>(() => ({
    content: panePreference1.content,
    visible: forceHideSubPanes ? Boolean(paneShownWhileEventsOpen[1]) : panePreference1.visible,
  }), [panePreference1, forceHideSubPanes, paneShownWhileEventsOpen]);
  const subPane2 = useMemo<SubPaneState>(() => ({
    content: panePreference2.content,
    visible: forceHideSubPanes ? Boolean(paneShownWhileEventsOpen[2]) : panePreference2.visible,
  }), [panePreference2, forceHideSubPanes, paneShownWhileEventsOpen]);

  function changeSubPane(slot: SubPaneSlot, pane: SubPaneState) {
    (slot === 1 ? setPanePreference1 : setPanePreference2)(pane);
    if (forceHideSubPanes) setPaneShownWhileEventsOpen(prev => ({ ...prev, [slot]: pane.visible }));
    try { localStorage.setItem(panePreferenceKey(slot, formulaIndicatorsPreview), JSON.stringify(pane)); }
    catch { /* preferences unavailable */ }
  }

  const actualVolumes = formulaVolumes(payload);
  const observationOnly = Boolean(payload?.observationOnly);
  const supportsValuation = source === "yahoo" && !observationOnly && classifyChartSymbol(symbol).kind === "equity";
  const allowFormulas = formulaIndicatorsPreview && !observationOnly;
  const getPreset = (content: SubPaneContent) => FORMULA_PRESETS.find(item => item.id === content);
  const preset1 = getPreset(subPane1.content);
  const preset2 = getPreset(subPane2.content);
  const formula1 = preset1 ?? savedFormulas.find(item => item.id === subPane1.content);
  const formula2 = preset2 ?? savedFormulas.find(item => item.id === subPane2.content);
  const source1 = formula1 && (preset1 ? presetSource(preset1, presetSettings[preset1.id]) : formula1.source);
  const source2 = formula2 && (preset2 ? presetSource(preset2, presetSettings[preset2.id]) : formula2.source);
  const program1 = useMemo(() => {
    if (!source1 || !allowFormulas) return undefined;
    const result = compileIndicatorFormula(source1);
    return result.ok ? result.program : undefined;
  }, [source1, allowFormulas]);
  const program2 = useMemo(() => {
    if (!source2 || !allowFormulas) return undefined;
    const result = compileIndicatorFormula(source2);
    return result.ok ? result.program : undefined;
  }, [source2, allowFormulas]);

  function indicatorUnavailable(id: SubPaneContent): string | undefined {
    if (id === "ttmpe") return supportsValuation ? undefined : tx("仅适用于有估值数据的美股");
    if (observationOnly) return tx("当前标的没有 K 线数据");
    if ((id === "volume" || getPreset(id)?.needsVolume) && !actualVolumes) return tx("当前标的缺少成交量");
    return undefined;
  }
  const unavailable1 = indicatorUnavailable(subPane1.content);
  const unavailable2 = indicatorUnavailable(subPane2.content);
  // 成交量和公式继续接收真实数据补齐，切换可用性不需要重建其它系列。
  const unsupported1 = observationOnly || (subPane1.content === "ttmpe" && !supportsValuation);
  const unsupported2 = observationOnly || (subPane2.content === "ttmpe" && !supportsValuation);
  const collapsedPaneBar = !subPane1.visible || !subPane2.visible;

  const [ttmEpsTimeline, setTtmEpsTimeline] = useState<TtmEpsPoint[]>([]);
  const [quarterlyPe, setQuarterlyPe] = useState<QuarterlyPePoint[]>([]);
  /** SEC chart-fundamentals 日线 TTM PE（优先于 FMP） */
  const [secTtmPeDaily, setSecTtmPeDaily] = useState<LineData[]>([]);
  const [ttmPeError, setTtmPeError] = useState<string | null>(null);
  const drawingApi = useMarketDrawings(source, symbol, interval, priceAdjustment);
  const { drawings, setDrawings } = drawingApi;
  const drawingApiRef = useRef(drawingApi);
  drawingApiRef.current = drawingApi;
  const [magnet, setMagnet] = useState(true);
  const magnetRef = useRef(magnet); magnetRef.current = magnet;
  const [annotationText, setAnnotationText] = useState(tx("备注"));
  const annotationTextRef = useRef(annotationText); annotationTextRef.current = annotationText;
  const [editingDrawing, setEditingDrawing] = useState<MarketDrawing | null>(null);
  const editingCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => editingCleanup.current?.(), []);
  const drawingsRef = useRef(drawings);
  drawingsRef.current = drawings;
  const [screenshotBusy, setScreenshotBusy] = useState(false);
  const [screenshotHint, setScreenshotHint] = useState<string | null>(null);
  const screenshotHintTimerRef = useRef<number | null>(null);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(
    null,
  );
  const [overlaySize, setOverlaySize] = useState({ w: 0, h: 0 });
  const overlaySizeRef = useRef(overlaySize);
  overlaySizeRef.current = overlaySize;
  /** 供底部时间范围条绑定同一 chart 实例（ref 变化不会触发 render） */
  const [chartApi, setChartApi] = useState<IChartApi | null>(null);
  const [, refreshIndicatorValues] = useState(0);
  const [crosshairOhlcv, setCrosshairOhlcv] = useState<CrosshairOhlcv | null>(
    null,
  );
  const [rangeDragPx, setRangeDragPx] = useState<{
    x1: number;
    x2: number;
    draftColor: string;
  } | null>(null);
  /** 多条区间统计；标题按顺序为「区间统计」「区间统计2」… */
  const [rangeEntries, setRangeEntries] = useState<RangeStatEntry[]>([]);
  /** 关闭时不响应拖拽划定区间，并隐藏区间叠层与统计面板（数据保留，再次开启可恢复） */
  const [rangeStatsEnabled, setRangeStatsEnabled] = useState(true);
  /** 横向缩放/平移后强制重算区间像素位置 */
  const [overlayLayoutTick, setOverlayLayoutTick] = useState(0);
  /** 主图 pane 在行情区内的位置，用于区间选区竖向裁剪 + 分隔条定位 */
  const [mainPaneClip, setMainPaneClip] = useState<{
    top: number;
    height: number;
  } | null>(null);
  const [splitterY, setSplitterY] = useState<{
    sep01: number;
    sep12?: number;
  } | null>(null);
  /** 各副图槽位顶栏的像素位置（相对 chart 容器），与 pane DOM 一致 */
  const [subPaneToolbarGeom, setSubPaneToolbarGeom] = useState<{
    slot1: { top: number; height: number } | null;
    slot2: { top: number; height: number } | null;
  }>({ slot1: null, slot2: null });
  const rangeDragRef = useRef<{ start: number; cur: number } | null>(null);
  /** 多点画线草稿 + 十字跟随预览（虚线辅助） */
  const [plotDraft, setPlotDraft] = useState<DrawingDraftPreview | null>(null);
  const plotDraftRef = useRef(plotDraft); plotDraftRef.current = plotDraft;

  const pageSyncEnabledRef = useRef(false);
  const suppressVisibleRangeBroadcastRef = useRef(false);
  const suppressCrosshairBroadcastRef = useRef(false);
  const suppressRangeSpecsBroadcastRef = useRef(false);
  const rangeBroadcastTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const onRangeSpecsBroadcastRef = useRef(onRangeSpecsBroadcast);
  const onLocalVisibleTimeRangeRef = useRef(onLocalVisibleTimeRange);
  const onVisibleTimeRangeChangeRef = useRef(onVisibleTimeRangeChange);
  const onLocalCrosshairTimeRef = useRef(onLocalCrosshairTime);
  onRangeSpecsBroadcastRef.current = onRangeSpecsBroadcast;
  onLocalVisibleTimeRangeRef.current = onLocalVisibleTimeRange;
  onVisibleTimeRangeChangeRef.current = onVisibleTimeRangeChange;
  onLocalCrosshairTimeRef.current = onLocalCrosshairTime;
  const onKlineLoadSuccessRef = useRef(onKlineLoadSuccess);
  onKlineLoadSuccessRef.current = onKlineLoadSuccess;
  useEffect(() => {
    pageSyncEnabledRef.current = Boolean(pageSyncEnabled);
  }, [pageSyncEnabled]);

  useEffect(() => {
    toolRef.current = tool;
  }, [tool]);

  useEffect(() => {
    if (!overlayMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (overlayMenuRef.current?.contains(e.target as Node)) return;
      setOverlayMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [overlayMenuOpen]);

  useEffect(() => {
    onAttributionChange?.(hint);
  }, [hint, onAttributionChange]);

  useEffect(() => {
    return () => {
      onAttributionChange?.(null);
    };
  }, [onAttributionChange]);

  useEffect(() => {
    let cancelled = false;
    if (!symbol.trim()) {
      setLoading(false);
      setPayload(null);
      setHint(null);
      setKlineError(null);
      historyExhaustedRef.current = true;
      return;
    }
    historyExhaustedRef.current = false;
    setLoading(true);
    setPayload(null);
    setHint(null);
    setKlineError(null);
    const qs = new URLSearchParams({
      source,
      symbol,
      interval,
      limit: String(KLINE_INITIAL_LIMIT),
      adjust: priceAdjustment,
    });
    fetch(`/api/data/klines?${qs.toString()}`)
      .then(async (r) => {
        if (!r.ok) {
          const j = (await r.json().catch(() => ({}))) as {
            error?: string;
            klineDebugTrace?: Array<{
              scope: string;
              phase: string;
              payload: Record<string, unknown>;
              at: string;
            }>;
          };
          if (j.klineDebugTrace?.length) {
            klineDebugLog("client", "initial_load.server_trace", {
              symbol,
              source,
              trace: j.klineDebugTrace,
            });
          }
          throw new Error(j.error ?? `${r.status}`);
        }
        return r.json() as Promise<KlinePayload>;
      })
      .then((p) => {
        if (cancelled) return;
        setPayload(p);
        setHint(p.attribution ?? null);
        setKlineError(null);
        /**
         * 首屏柱数 < limit 时常仍有更早历史（仅窗口内凑不满一页）；勿仅因 hasMoreOlder:false 锁死。
         */
        if (p.candles.length === 0) {
          historyExhaustedRef.current = true;
        } else if (p.source === "eastmoney" && p.hasMoreOlder === false) {
          historyExhaustedRef.current = true;
        } else if (p.candles.length < KLINE_INITIAL_LIMIT) {
          historyExhaustedRef.current = false;
        } else if (p.hasMoreOlder === false) {
          historyExhaustedRef.current = true;
        } else {
          historyExhaustedRef.current = false;
        }
        logCandleSeriesReport("client", "initial_load", p.candles, interval, {
          symbol,
          source,
          adjust: priceAdjustment,
          payloadSource: p.source,
          hasMoreOlder: p.hasMoreOlder,
          historyExhausted: historyExhaustedRef.current,
        });
        if (p.candles.length > 0) onKlineLoadSuccessRef.current?.();
      })
      .catch((e) => {
        if (cancelled) return;
        klineDebugLog("client", "initial_load.error", {
          symbol,
          source,
          interval,
          message: e instanceof Error ? e.message : String(e),
        });
        setPayload(null);
        setHint(null);
        setKlineError(
          e instanceof Error ? e.message : tx("K 线接口请求失败"),
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [symbol, interval, source, priceAdjustment, tx]);

  useEffect(() => { setSelectedDrawingId(null); setPlotDraft(null); }, [symbol, source, priceAdjustment]);

  // 服务端已按 adjust= 精确复权（拆股事件 + 分红因子），客户端直接使用
  const candles = useMemo(() => payload?.candles ?? [], [payload?.candles]);

  const [visibleFromSec, setVisibleFromSec] = useState<number | null>(null);
  const overlayFeatures = useVisibleFeatures();
  const allowAdvancedLayers = overlayFeatures.can(MARKET_ADVANCED_OVERLAYS_FEATURE_ID) && !overlayFeatures.locked(MARKET_ADVANCED_OVERLAYS_FEATURE_ID);
  const layersApi = useChartLayers({
    allowAdvanced: allowAdvancedLayers,
    primarySymbol: symbol,
    interval,
    priceAdjustment,
    primaryCandles: candles,
    fetchLimit: Math.max(KLINE_INITIAL_LIMIT, candles.length || 0),
    indexFromSec: visibleFromSec,
  });
  const layersStructKey = layersApi.structKey;
  const derivedLayersRef = useRef(layersApi.derived);
  derivedLayersRef.current = layersApi.derived;

  const needsTtmPe = supportsValuation &&
    ((subPane1.visible && subPane1.content === "ttmpe") || (subPane2.visible && subPane2.content === "ttmpe"));

  useEffect(() => {
    if (!symbol.trim() || !needsTtmPe) {
      setTtmEpsTimeline([]);
      setQuarterlyPe([]);
      setSecTtmPeDaily([]);
      setTtmPeError(null);
      return;
    }
    let cancelled = false;
    setTtmPeError(null);

    const load = async () => {
      // 优先 SEC（与个股研究页同口径）；失败再回退 FMP
      try {
        const r = await fetch(
          `/api/data/chart-fundamentals?symbol=${encodeURIComponent(symbol.trim())}&metrics=ttmPe`,
        );
        const j = (await r.json().catch(() => ({}))) as {
          error?: string;
          daily?: { ttmPe?: { time: number; value: number }[] };
        };
        if (r.ok && (j.daily?.ttmPe?.length ?? 0) > 0) {
          if (cancelled) return;
          setSecTtmPeDaily(
            (j.daily!.ttmPe ?? []).map((p) => ({
              time: p.time as UTCTimestamp,
              value: p.value,
            })),
          );
          setTtmEpsTimeline([]);
          setQuarterlyPe([]);
          return;
        }
      } catch {
        /* fall through to FMP */
      }

      try {
        const r = await fetch(
          `/api/data/ttm-pe?symbol=${encodeURIComponent(symbol.trim())}`,
        );
        const j = (await r.json().catch(() => ({}))) as {
          error?: string;
          ttmTimeline?: TtmEpsPoint[];
          quarterlyPe?: QuarterlyPePoint[];
        };
        if (!r.ok) throw new Error(j.error ?? `${r.status}`);
        if (cancelled) return;
        setSecTtmPeDaily([]);
        setTtmEpsTimeline(j.ttmTimeline ?? []);
        setQuarterlyPe(j.quarterlyPe ?? []);
      } catch (e) {
        if (cancelled) return;
        setSecTtmPeDaily([]);
        setTtmEpsTimeline([]);
        setQuarterlyPe([]);
        setTtmPeError(
          e instanceof Error ? e.message : tx("TTM PE 数据加载失败"),
        );
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [symbol, needsTtmPe, tx]);

  const ttmPeLine = useMemo(() => {
    if (secTtmPeDaily.length) return secTtmPeDaily;
    if (quarterlyPe.length) {
      return peLineFromQuarterlyPe(candles, quarterlyPe);
    }
    return ttmPeLineFromCandles(candles, ttmEpsTimeline);
  }, [candles, ttmEpsTimeline, quarterlyPe, secTtmPeDaily]);
  const ttmPeLineRef = useRef(ttmPeLine);
  ttmPeLineRef.current = ttmPeLine;

  const volumes = actualVolumes ?? EMPTY_VOLUMES;

  /** 当前屏幕可见 K 线区间内的最高/最低（随缩放平移更新） */
  const visibleExtremaOverlay = useMemo((): VisibleExtremaOverlay | null => {
    void overlayLayoutTick;
    const chart = chartRef.current;
    if (loading || !chart || candles.length === 0) return null;
    const ext = computeVisibleRangeExtrema(candles, chart);
    if (!ext) return null;
    return {
      high: {
        t: ext.high.time as UTCTimestamp,
        price: ext.high.price,
        text: tx("高 {v0}", { v0: fmtPriceCompact(ext.high.price) }),
      },
      low: {
        t: ext.low.time as UTCTimestamp,
        price: ext.low.price,
        text: tx("低 {v0}", { v0: fmtPriceCompact(ext.low.price) }),
      },
    };
  }, [candles, loading, overlayLayoutTick, tx]);

  const loadMoreHistory = useCallback(async () => {
    if (loading || loadingOlderRef.current) {
      klineDebugLog("client",  "loadMore.skip", {
        reason: loading ? "main_loading" : "older_in_flight",
        loading,
        loadingOlder: loadingOlderRef.current,
      });
      return;
    }
    if (historyExhaustedRef.current) {
      klineDebugLog("client",  "loadMore.skip", { reason: "history_exhausted" });
      return;
    }
    const p = payloadRef.current;
    if (!p?.candles.length) {
      klineDebugLog("client",  "loadMore.skip", { reason: "no_payload_candles" });
      return;
    }
    if (p.hasMoreOlder === false) {
      historyExhaustedRef.current = true;
      klineDebugLog("client",  "loadMore.skip", {
        reason: "payload_hasMoreOlder_false",
        hasMoreOlder: p.hasMoreOlder,
      });
      return;
    }
    if (
      p.hasMoreOlder === undefined &&
      p.candles.length < KLINE_INITIAL_LIMIT
    ) {
      historyExhaustedRef.current = true;
      klineDebugLog("client",  "loadMore.skip", {
        reason: "short_first_page_undefined_older",
        n: p.candles.length,
        KLINE_INITIAL_LIMIT,
      });
      return;
    }
    /** 最早柱时间；日线 before 用「该 UTC 日次日 0 点」作 cut，避免漏掉楔内下一交易日 */
    const oldestBarSec = p.candles[0]!.time as number;
    const beforeCut = klineExclusiveCutBeforeOldest(oldestBarSec, interval);
    loadingOlderRef.current = true;
    const qs = new URLSearchParams({
      source,
      symbol,
      interval,
      limit: String(KLINE_PAGE_SIZE),
      before: String(beforeCut),
      adjust: priceAdjustment,
    });
    const url = `/api/data/klines?${qs.toString()}`;
    klineDebugLog("client", "loadMore.fetch", {
      url,
      oldestBarSec,
      oldestBarIso: new Date(oldestBarSec * 1000).toISOString(),
      beforeCutSec: beforeCut,
      beforeCutIso: new Date(beforeCut * 1000).toISOString(),
      source,
      symbol,
      interval,
      hasMoreOlder: p.hasMoreOlder,
      loadedBars: p.candles.length,
    });
    try {
      const r = await fetch(url);
      if (!r.ok) {
        const errText = await r.text().catch(() => "");
        klineDebugLog("client", "loadMore.response_error", {
          status: r.status,
          bodySlice: errText.slice(0, 300),
        });
        return;
      }
      const chunk = (await r.json()) as KlinePayload;
      if (chunk.cache?.state === "stale") {
        setHint(chunk.attribution ?? tx("部分历史行情正在更新，暂用缓存"));
      }
      logCandleSeriesReport("client", "loadMore.chunk", chunk.candles, interval, {
        chunkSource: chunk.source,
        chunkHasMoreOlder: chunk.hasMoreOlder,
        beforeCutSec: beforeCut,
      });
      if (!chunk.candles?.length) {
        historyExhaustedRef.current = true;
        klineDebugLog("client", "loadMore.empty_chunk", {
          chunkHasMoreOlder: chunk.hasMoreOlder,
          beforeCutSec: beforeCut,
        });
        return;
      }
      setPayload((prev) => {
        if (!prev) return chunk;
        const beforeLen = prev.candles.length;
        const merged = mergeKlinePayload(prev, chunk, {
          interval,
          beforeSec: beforeCut,
        });
        /** 向左追加未增加任何柱（时间全部重叠）时视为已无更早数据，防止 IB 等源误判导致死循环 */
        if (merged.candles.length === beforeLen) {
          historyExhaustedRef.current = true;
          klineDebugLog("client", "loadMore.merge_no_growth", {
            beforeLen,
            chunkBars: chunk.candles.length,
            beforeCutSec: beforeCut,
          });
        } else {
          logCandleSeriesReport("client", "loadMore.merged", merged.candles, interval, {
            beforeLen,
            afterLen: merged.candles.length,
            chunkBars: chunk.candles.length,
            chunkHasMoreOlder: chunk.hasMoreOlder,
            mergedHasMoreOlder: merged.hasMoreOlder,
          });
          klineDebugLog("client", "loadMore.merge_ok", {
            beforeLen,
            afterLen: merged.candles.length,
            chunkBars: chunk.candles.length,
          });
        }
        return merged;
      });
      if (chunk.hasMoreOlder === false) historyExhaustedRef.current = true;
    } catch (e) {
      klineDebugLog("client", "loadMore.fetch_throw", {
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      loadingOlderRef.current = false;
    }
  }, [loading, interval, source, symbol, priceAdjustment, tx]);

  const loadMoreHistoryRef = useRef<() => void>(() => {});
  loadMoreHistoryRef.current = () => {
    void loadMoreHistory();
  };

  const candlesRef = useRef(candles);
  const volumesRef = useRef(volumes);
  const intervalRef = useRef(interval);
  const symbolRefForLog = useRef(symbol);
  const sourceRefForLog = useRef(source);
  const rangeEntriesRef = useRef(rangeEntries);
  candlesRef.current = candles;
  volumesRef.current = volumes;
  intervalRef.current = interval;
  symbolRefForLog.current = symbol;
  sourceRefForLog.current = source;
  rangeEntriesRef.current = rangeEntries;

  /** 追加历史后刷新序列数据，避免整图重建导致可见区间丢失 */
  useEffect(() => {
    if (loading) return;
    const chart = chartRef.current;
    const candle = candleRef.current;
    if (!chart || !candle || candles.length === 0) return;

    const vr = chart.timeScale().getVisibleRange();
    const lr = chart.timeScale().getVisibleLogicalRange();

    logCandleSeriesReport("client", "chart.setData", candles, interval, {
      symbol: symbolRefForLog.current,
      source: sourceRefForLog.current,
      visibleFromSec:
        vr != null ? horzTimeToUnixSec(vr.from as Time) : null,
      visibleToSec:
        vr != null ? horzTimeToUnixSec(vr.to as Time) : null,
      logicalFrom: lr?.from,
      logicalTo: lr?.to,
    });

    candle.setData(candles);
    observationLineRef.current?.setData(candles.map(bar => ({ time: bar.time, value: bar.close })));
    if (payload?.pricePrecision != null) candle.applyOptions({ priceFormat: {
      type: "price", precision: payload.pricePrecision, minMove: 10 ** -payload.pricePrecision,
    } });

    const h = nativeHandlesRef.current;
    const ind = indicatorsRef.current;
    if (
      ind.bollOn &&
      candles.length >= ind.boll.period &&
      h.overlayLines.boll.length >= 3
    ) {
      const { mid, upper, lower } = bollinger(
        candles,
        ind.boll.period,
        ind.boll.mult,
      );
      h.overlayLines.boll[0]!.setData(mid);
      h.overlayLines.boll[1]!.setData(upper);
      h.overlayLines.boll[2]!.setData(lower);
    }
    if (ind.maOn) {
      ind.maPeriods.forEach((period, i) => {
        if (candles.length < period) return;
        const data = sma(candles, period);
        if (!data.length) return;
        h.overlayLines.ma[i]?.setData(data);
      });
    }

    if (subPane1.visible) {
      updateSubPaneSeriesData(h.subPaneSeries[1], subPane1.content, candles, volumes, ttmPeLine, subParams, candleColors, program1, actualVolumes);
    }
    if (subPane2.visible) {
      updateSubPaneSeriesData(h.subPaneSeries[2], subPane2.content, candles, volumes, ttmPeLine, subParams, candleColors, program2, actualVolumes);
    }

    if (subPane1.visible || subPane2.visible) refreshIndicatorValues(version => version + 1);

    // Layer 数据增量刷新（结构未变时不重建 chart）
    const layerHandles = h.layerSeries;
    for (const d of derivedLayersRef.current) {
      const handle = layerHandles.find((x) => x.id === d.layerId);
      if (!handle) continue;
      try {
        handle.api.setData(d.renderPoints ?? d.points);
      } catch {
        /* series may be detached mid-rebuild */
      }
    }

    if (vr) {
      chart.timeScale().setVisibleRange({
        from: vr.from,
        to: vr.to,
      });
    }
  }, [
    candles,
    volumes,
    loading,
    interval,
    indicators.bollOn,
    indicators.boll.period,
    indicators.boll.mult,
    indicators.maOn,
    overlayStructKey,
    subParams,
    subPane1.visible,
    subPane1.content,
    subPane2.visible,
    subPane2.content,
    ttmPeLine,
    candleColors,
    program1,
    program2,
    actualVolumes,
    payload?.pricePrecision,
  ]);

  /** Layer 仅数据变化时 setData，不触发 createChart 重建 */
  useEffect(() => {
    if (loading) return;
    const handles = nativeHandlesRef.current.layerSeries;
    if (!handles.length) return;
    for (const d of layersApi.derived) {
      const handle = handles.find((x) => x.id === d.layerId);
      if (!handle) continue;
      try {
        handle.api.setData(d.renderPoints ?? d.points);
        // 样式随 layerStructKey 重建时设置；这里只更新数据，避免在共用
        // 时间轴重新编号期间触发旧点的样式重算（LWC: Value is null）。
      } catch {
        /* ignore */
      }
    }
  }, [loading, layersApi.derived]);

  /** 切换涨跌配色：蜡烛样式就地更新，柱状序列随数据刷新。 */
  useEffect(() => {
    if (loading) return;
    const candle = candleRef.current;
    if (!candle) return;
    const colors = candleColors;
    candle.applyOptions({
      upColor: colors.up,
      downColor: colors.down,
      wickUpColor: colors.up,
      wickDownColor: colors.down,
    });
  }, [loading, candleColors]);

  const syncPaneLayoutMetrics = useCallback(() => {
    const area = chartAreaRef.current;
    const chart = chartRef.current;
    if (!area || !chart) return;
    const panes = chart.panes();
    const ar = area.getBoundingClientRect();
    const p0el = panes[0]?.getHTMLElement();
    if (!p0el) return;
    const r0 = p0el.getBoundingClientRect();

    setMainPaneClip({
      top: r0.top - ar.top,
      height: r0.height,
    });

    let slot1Geom: { top: number; height: number } | null = null;
    let slot2Geom: { top: number; height: number } | null = null;

    const firstVisiblePane = panes[1];
    const firstElement = firstVisiblePane?.getHTMLElement();
    if ((!subPane1.visible && !subPane2.visible) || !firstElement) {
      writeToolbarTopCssVars(area, null, null);
      setSplitterY(null);
      setSubPaneToolbarGeom({ slot1: null, slot2: null });
      return;
    }
    const firstRect = firstElement.getBoundingClientRect();
    const firstTop = firstRect.top - ar.top;
    const firstHeight = firstVisiblePane.getHeight() || firstRect.height;
    const first = { top: firstTop, height: firstHeight };
    const secondTop = firstTop + firstHeight;
    const bothVisible = subPane1.visible && subPane2.visible;
    if (subPane1.visible) slot1Geom = first;
    if (subPane2.visible) slot2Geom = bothVisible ? { top: secondTop, height: panes[2]?.getHeight() ?? 0 } : first;

    writeToolbarTopCssVars(area, slot1Geom, slot2Geom);
    setSplitterY({ sep01: r0.bottom - ar.top, sep12: bothVisible ? secondTop : undefined });
    setSubPaneToolbarGeom({ slot1: slot1Geom, slot2: slot2Geom });
    applySubPaneToolbarScaleMargins(chart, SUB_PANE_TOOLBAR_PX, subPane1, subPane2);
  }, [subPane1, subPane2]);

  // 等两帧再测量窗格，并让同一批 ResizeObserver 通知共用一次测量。
  const syncPaneLayoutMetricsRef = useRef(syncPaneLayoutMetrics);
  syncPaneLayoutMetricsRef.current = syncPaneLayoutMetrics;
  const paneLayoutFrameRef = useRef<number | null>(null);
  const schedulePaneLayoutMetrics = useCallback(() => {
    if (paneLayoutFrameRef.current != null) return;
    paneLayoutFrameRef.current = requestAnimationFrame(() => {
      paneLayoutFrameRef.current = requestAnimationFrame(() => {
        paneLayoutFrameRef.current = null;
        syncPaneLayoutMetricsRef.current();
      });
    });
  }, []);

  const clearAllRangeStats = useCallback(() => {
    setRangeEntries([]);
    setRangeDragPx(null);
  }, []);

  const removeRangeEntry = useCallback((id: string) => {
    setRangeEntries((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const finalizeRangeSelection = useCallback((x1: number, x2: number) => {
    const chart = chartRef.current;
    if (!chart) return;
    const c = candlesRef.current;
    if (!c.length) return;
    const v = volumesRef.current;
    const i0 = rangeBarIndexAtPixel(chart, c, Math.min(x1, x2), "floor");
    const i1 = rangeBarIndexAtPixel(chart, c, Math.max(x1, x2), "ceil");
    if (i0 === null || i1 === null) return;
    const layerInputs = derivedToLayerRangeInputs(derivedLayersRef.current);
    setRangeEntries((prev) => {
      const color = RANGE_PALETTE[prev.length % RANGE_PALETTE.length];
      const entry = buildRangeStatEntry(
        c,
        v,
        i0,
        i1,
        intervalRef.current,
        color,
        layerInputs,
      );
      if (!entry) return prev;
      return [...prev, entry];
    });
  }, []);

  const attachRangeEdgeDrag = useCallback(
    (rangeId: string, edge: "left" | "right") =>
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (!rangeStatsEnabled) return;
        if (tool !== "cursor") return;
        e.preventDefault();
        e.stopPropagation();
        const chart = chartRef.current;
        const wrap = wrapRef.current;
        if (!chart || !wrap) return;
        const rect = wrap.getBoundingClientRect();
        const pid = e.pointerId;
        const captureEl = e.currentTarget;
        captureEl.setPointerCapture(pid);

        chart.applyOptions({
          handleScroll: {
            mouseWheel: true,
            pressedMouseMove: false,
            horzTouchDrag: true,
            vertTouchDrag: true,
          },
        });

        const onMove = (ev: PointerEvent) => {
          const x = Math.max(
            0,
            Math.min(rect.width, ev.clientX - rect.left),
          );
          const n = candlesRef.current.length;
          const idx = rangeBarIndexAtPixel(chart, candlesRef.current, x);
          if (idx === null) return;

          setRangeEntries((prev) =>
            prev.map((r) => {
              if (r.id !== rangeId) return r;
              let i0 = r.i0;
              let i1 = r.i1;
              if (edge === "left") {
                i0 = Math.min(idx, i1 - 1);
                i0 = Math.max(0, i0);
              } else {
                i1 = Math.max(idx, i0 + 1);
                i1 = Math.min(n - 1, i1);
              }
              if (i1 <= i0) return r;
              const layerInputs = derivedToLayerRangeInputs(
                derivedLayersRef.current,
              );
              const next = buildRangeStatEntry(
                candlesRef.current,
                volumesRef.current,
                i0,
                i1,
                intervalRef.current,
                r.color,
                layerInputs,
                r.id,
              );
              return next ?? r;
            }),
          );
          setOverlayLayoutTick((t) => t + 1);
        };

        const onUp = () => {
          try {
            captureEl.releasePointerCapture(pid);
          } catch {
            /* */
          }
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          chart.applyOptions({
            handleScroll: {
              mouseWheel: true,
              pressedMouseMove: true,
              horzTouchDrag: true,
              vertTouchDrag: true,
            },
          });
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
      },
    [tool, rangeStatsEnabled],
  );

  const attachPaneSplitterDrag = useCallback(
    (boundary: "01" | "12") => (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      const chart = chartRef.current;
      if (!chart) return;
      const p = chart.panes();
      if (p.length < 2) return;
      if (boundary === "12" && p.length < 3) return;
      const el = e.currentTarget;
      el.setPointerCapture(e.pointerId);
      const pid = e.pointerId;
      const startY = e.clientY;
      const h0 = p[0]!.getHeight();
      const h1 = p[1]!.getHeight();
      const remainingHeights = p.slice(2).map(pane => pane.getHeight());
      const h2 = remainingHeights[0] ?? 0;

      const onMove = (ev: PointerEvent) => {
        const dy = ev.clientY - startY;
        if (boundary === "01") {
          let n0 = h0 + dy;
          let n1 = h1 - dy;
          if (n0 < MIN_PANE_PX) {
            n1 -= MIN_PANE_PX - n0;
            n0 = MIN_PANE_PX;
          }
          if (n1 < MIN_PANE_PX) {
            n0 -= MIN_PANE_PX - n1;
            n1 = MIN_PANE_PX;
          }
          p[0]!.setStretchFactor(n0);
          p[1]!.setStretchFactor(n1);
          p.slice(2).forEach((pane, i) => pane.setStretchFactor(remainingHeights[i]!));
        } else {
          let n1 = h1 + dy;
          let n2 = h2 - dy;
          if (n1 < MIN_PANE_PX) {
            n2 -= MIN_PANE_PX - n1;
            n1 = MIN_PANE_PX;
          }
          if (n2 < MIN_PANE_PX) {
            n1 -= MIN_PANE_PX - n2;
            n2 = MIN_PANE_PX;
          }
          p[0]!.setStretchFactor(h0);
          p[1]!.setStretchFactor(n1);
          p[2]!.setStretchFactor(n2);
          p.slice(3).forEach((pane, i) => pane.setStretchFactor(remainingHeights[i + 1]!));
        }
        schedulePaneLayoutMetrics();
        // 拖分界后再双 rAF 量一次，与 lightweight-charts pane 布局提交对齐
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            syncPaneLayoutMetrics();
          });
        });
      };

      const onUp = () => {
        try {
          el.releasePointerCapture(pid);
        } catch {
          /* already released */
        }
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        schedulePaneLayoutMetrics();
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            syncPaneLayoutMetrics();
          });
        });
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [schedulePaneLayoutMetrics, syncPaneLayoutMetrics],
  );

  const handleRangePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!rangeStatsEnabled) return;
      if (tool !== "cursor") return;
      if (e.button !== 0) return;
      /**
       * 不按 Shift：左键拖拽交给图表库平移时间轴（向左可看更早 K 线并触发追加历史）。
       * 按住 Shift 再拖：划定区间统计（避免 intercept preventDefault 导致无法按住拖拽平移）。
       */
      if (!e.shiftKey) return;
      const chart = chartRef.current;
      const wrap = wrapRef.current;
      if (!chart || !wrap) return;
      const pane0El = chart.panes()[0]?.getHTMLElement();
      if (!pane0El) return;
      const pr = pane0El.getBoundingClientRect();
      if (
        e.clientX < pr.left ||
        e.clientX > pr.right ||
        e.clientY < pr.top ||
        e.clientY > pr.bottom
      ) {
        return;
      }
      const rect = wrap.getBoundingClientRect();
      const x = e.clientX - rect.left;
      if (x < 0 || x > rect.width) return;
      const y = e.clientY - rect.top;
      const p0h = chart.panes()[0]?.getHeight() ?? 0;
      const se = candleRef.current;
      /** 点在已画线附近时不拦截：否则 preventDefault 会阻断图表 click → 无法选中画线 */
      if (
        se &&
        y >= 0 &&
        y <= p0h &&
        x >= 0 &&
        x <= rect.width
      ) {
        const chartW = overlaySizeRef.current.w || rect.width;
        const hit = pickDrawingAt(
          x,
          y,
          drawingsRef.current as DrawingHitTarget[],
          chart,
          se,
          chartW,
          p0h,
        );
        if (hit) return;
      }
      e.preventDefault();
      e.stopPropagation();
      rangeDragRef.current = { start: x, cur: x };
      const draftColor =
        RANGE_PALETTE[rangeEntries.length % RANGE_PALETTE.length];
      setRangeDragPx({ x1: x, x2: x, draftColor });
      chart.applyOptions({
        handleScroll: {
          mouseWheel: true,
          pressedMouseMove: false,
          horzTouchDrag: true,
          vertTouchDrag: true,
        },
      });
      const rectSnap = rect;
      const onMove = (ev: PointerEvent) => {
        if (!rangeDragRef.current) return;
        const nx = Math.max(
          0,
          Math.min(rectSnap.width, ev.clientX - rectSnap.left),
        );
        rangeDragRef.current.cur = nx;
        const draftColor =
          RANGE_PALETTE[rangeEntries.length % RANGE_PALETTE.length];
        setRangeDragPx({
          x1: rangeDragRef.current.start,
          x2: nx,
          draftColor,
        });
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        const d = rangeDragRef.current;
        rangeDragRef.current = null;
        setRangeDragPx(null);
        chart.applyOptions({
          handleScroll: {
            mouseWheel: true,
            pressedMouseMove: true,
            horzTouchDrag: true,
            vertTouchDrag: true,
          },
        });
        if (!d) return;
        if (Math.abs(d.cur - d.start) < 5) return;
        finalizeRangeSelection(d.start, d.cur);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [tool, finalizeRangeSelection, rangeEntries.length, rangeStatsEnabled],
  );

  useEffect(() => {
    if (rangeStatsEnabled) return;
    setRangeDragPx(null);
    rangeDragRef.current = null;
  }, [rangeStatsEnabled]);

  useEffect(() => {
    clearAllRangeStats();
  }, [symbol, source, interval, clearAllRangeStats]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const el = ev.target;
      if (
        el instanceof HTMLElement &&
        el.closest("input, textarea, select, [contenteditable=true]")
      ) {
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ["z", "y"].includes(ev.key.toLowerCase())) {
        ev.preventDefault();
        if (ev.shiftKey || ev.key.toLowerCase() === "y") drawingApiRef.current.redo(); else drawingApiRef.current.undo();
        return;
      }
      if (ev.key === "Escape") {
        setTool("cursor");
        clearAllRangeStats();
        plotDraftRef.current = null; setPlotDraft(null);
        setSelectedDrawingId(null);
        return;
      }
      if (ev.key === "Delete" || ev.key === "Backspace") {
        const sid = selectedDrawingId;
        if (sid && !drawingsRef.current.find(d => d.id === sid)?.locked) {
          ev.preventDefault();
          setDrawings((prev) => prev.filter((d) => d.id !== sid));
          setSelectedDrawingId(null);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clearAllRangeStats, selectedDrawingId, setDrawings]);

  const svgShapes = useMemo(
    () => drawings.map(d => editingDrawing?.id === d.id ? editingDrawing : d) as SvgOverlayShape[],
    [drawings, editingDrawing],
  );

  const clearUserNativeOnly = useCallback(
    (chart: IChartApi, candle: ISeriesApi<"Candlestick", Time>) => {
      const h = nativeHandlesRef.current;
      h.userPriceLines.forEach((l) => candle.removePriceLine(l));
      h.userTrendLines.forEach((s) => chart.removeSeries(s));
      h.userPriceLines = [];
      h.userTrendLines = [];
    },
    [],
  );

  const applyPersistedNative = useCallback(
    (chart: IChartApi, candle: ISeriesApi<"Candlestick", Time>) => {
      clearUserNativeOnly(chart, candle);
    },
    [clearUserNativeOnly],
  );

  useEffect(() => {
    if (loading || !candlesRef.current.length || !wrapRef.current) return;

    const el = wrapRef.current;
    const box = chartAreaRef.current;
    const cw = Math.max(100, box?.clientWidth ?? el.clientWidth);
    const bottomReserve = collapsedPaneBar ? COLLAPSED_SUB_PANE_BAR_PX : 0;
    const ch = Math.max(180, (box?.clientHeight ?? 520) - bottomReserve);
    el.replaceChildren();
    const chart = createChart(el, {
      layout: {
        background: { color: KLINE.background },
        textColor: KLINE_CHART_TEXT_COLOR,
        /** 隐藏主图左下角 TradingView / lightweight-charts 圆形徽标（许可证允许在页面其它位置保留归属说明） */
        attributionLogo: false,
        /**
         * 关闭库内置窗格分隔条拖动。否则副图1/2 之间会出现第二条「灰线」，
         * 拖的是库的 stretch，不会走我们的同步逻辑，副图2 指标条会错位；
         * 高度调节仅保留：主↔副图1 青边条、副图2 顶栏琥珀条。
         */
        panes: {
          enableResize: false,
          separatorColor: KLINE.border,
          separatorHoverColor: "rgba(107, 107, 107, 0.25)",
        },
      },
      grid: {
        vertLines: { color: KLINE.grid },
        horzLines: { color: KLINE.grid },
      },
      localization: {
        locale: "zh-CN",
        dateFormat: "yyyy/MM/dd",
        timeFormatter: source === "eastmoney" ? (t: Time) => formatBarTimeLabel(t, interval, 8 * 3600) : chartTimeFormatter,
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          labelVisible: true,
          labelBackgroundColor: SITE.elevated,
          color: SITE.muted,
        },
        horzLine: {
          labelBackgroundColor: SITE.elevated,
          color: SITE.muted,
        },
      },
      rightPriceScale: {
        borderColor: KLINE.border,
        textColor: KLINE_CHART_TEXT_COLOR,
      },
      leftPriceScale: {
        visible: derivedLayersRef.current.some(layer => layer.axis.mode === "left"),
        borderColor: KLINE.border,
        textColor: KLINE_CHART_TEXT_COLOR,
      },
      timeScale: {
        tickMarkFormatter: source === "eastmoney" && !isKlineDateInterval(interval)
          ? (t: Time, kind: number) => {
            const label = formatBarTimeLabel(t, interval, 8 * 3600);
            return kind >= 3 ? label.slice(-5) : label.slice(0, 10);
          } : undefined,
        borderColor: KLINE.border,
        visible: true,
        timeVisible: !isKlineDateInterval(interval),
        secondsVisible: false,
        /**
         * 勿设 fixLeftEdge：在「整段数据一屏能放下」时库会收紧 min/maxRightOffset，
         * 水平拖动区间变为 0，表现为完全无法左右平移。
         * 左侧空白靠接近最早柱时 loadMoreHistory（before=最早柱 unix 秒）补历史。
         */
      },
      width: cw,
      height: ch,
    });
    chart.applyOptions({
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
    });

    chartRef.current = chart;
    setChartApi(chart);
    const initialCandles = candlesRef.current;
    const initialVolumes = volumesRef.current;
    const nSub =
      (subPane1.visible ? 1 : 0) + (subPane2.visible ? 1 : 0);
    for (let i = 0; i < nSub; i++) {
      chart.addPane();
    }
    if (nSub === 0) {
      chart.panes()[0]?.setStretchFactor(100);
    } else if (nSub === 1) {
      chart.panes()[0]?.setStretchFactor(72);
      chart.panes()[1]?.setStretchFactor(28);
    } else {
      chart.panes()[0]?.setStretchFactor(64);
      chart.panes()[1]?.setStretchFactor(18);
      chart.panes()[2]?.setStretchFactor(18);
    }

    const initColors = candleColorsRef.current;
    const candle = chart.addSeries(
      CandlestickSeries,
      {
        upColor: initColors.up,
        visible: !payload?.observationOnly,
        downColor: initColors.down,
        borderVisible: false,
        wickUpColor: initColors.up,
        wickDownColor: initColors.down,
        ...(payload?.pricePrecision != null ? { priceFormat: {
          type: "price" as const, precision: payload.pricePrecision, minMove: 10 ** -payload.pricePrecision,
        } } : {}),
      },
      0,
    );
    candle.setData(initialCandles);
    candleRef.current = candle;
    const recessionShading = new RecessionShading(() => recessionBandsRef.current ?? []);
    candle.attachPrimitive(recessionShading);
    recessionShadingRef.current = recessionShading;
    if (payload?.observationOnly) {
      const line = chart.addSeries(LineSeries, { color: "#2563eb", lineWidth: 2,
        priceFormat: { type: "price", precision: 2, minMove: 0.01 } }, 0);
      line.setData(initialCandles.map(bar => ({ time: bar.time, value: bar.close })));
      observationLineRef.current = line;
    }
    try {
      eventMarkersPluginRef.current?.detach();
    } catch {
      /* ignore */
    }
    eventMarkersPluginRef.current = createSeriesMarkers(candle, []);

    nativeHandlesRef.current.overlayLines = { boll: [], ma: [] };
    nativeHandlesRef.current.subPaneSeries = emptySubPanes();

    const ind = indicatorsRef.current;

    if (ind.bollOn && initialCandles.length >= ind.boll.period) {
      const { mid, upper, lower } = bollinger(
        initialCandles,
        ind.boll.period,
        ind.boll.mult,
      );
      const h = nativeHandlesRef.current;
      const midS = chart.addSeries(
        LineSeries,
        { color: "#a78bfa", lineWidth: 1, priceLineVisible: false },
        0,
      );
      const upS = chart.addSeries(
        LineSeries,
        { color: "#818cf8", lineWidth: 1, priceLineVisible: false },
        0,
      );
      const loS = chart.addSeries(
        LineSeries,
        { color: "#818cf8", lineWidth: 1, priceLineVisible: false },
        0,
      );
      midS.setData(mid);
      upS.setData(upper);
      loS.setData(lower);
      h.overlayLines.boll.push(midS, upS, loS);
    }

    if (ind.maOn) {
      const h = nativeHandlesRef.current;
      ind.maPeriods.forEach((period, i) => {
        const s = chart.addSeries(
          LineSeries,
          {
            color: MA_COLORS[i % MA_COLORS.length],
            lineWidth: 1,
            priceLineVisible: false,
            lastValueVisible: false,
          },
          0,
        );
        // 数据不足时先建空序列占位，保持句柄下标与 maPeriods 对齐，追加历史后再填充
        s.setData(initialCandles.length >= period ? sma(initialCandles, period) : []);
        h.overlayLines.ma.push(s);
      });
    }

    let subPaneIdx = 1;
    const initialActualVolumes = formulaVolumes(payloadRef.current);
    const addSubPane = (slot: SubPaneSlot, visible: boolean, content: SubPaneContent, unsupported: boolean, program?: IndicatorProgram, preset?: FormulaPreset) => {
      if (!visible) return;
      const series = appendSubPaneSeries(
        chart, initialCandles, initialVolumes, subPaneIdx++, content, slot === 1 ? "a" : "b",
        ttmPeLineRef.current, subParams, initColors, program, initialActualVolumes, preset, unsupported,
      );
      nativeHandlesRef.current.subPaneSeries[slot] = { content, program, unsupported, series };
    };
    addSubPane(1, subPane1.visible, subPane1.content, unsupported1, program1, preset1);
    addSubPane(2, subPane2.visible, subPane2.content, unsupported2, program2, preset2);

    // 多资产 / 基本面 Layer（结构变才重建；数据走独立 setData effect）
    nativeHandlesRef.current.layerSeries = [];
    const derivedSnapshot = derivedLayersRef.current;
    let layerPaneIndex = nSub + 1;
    const layerPaneCount = derivedSnapshot.filter(layer => layer.axis.mode === "subpane").length;
    for (let i = 0; i < layerPaneCount; i++) {
      const pane = chart.addPane();
      pane.setStretchFactor(layerPaneCount > 2 ? 15 : 22);
    }
    for (const d of derivedSnapshot) {
      const place = d.axis.mode === "subpane" ? { paneIndex: layerPaneIndex++, priceScaleId: "right" } : resolveLayerPlacement(
        d.axis,
        subPane1.visible,
        subPane2.visible,
      );
      const s = chart.addSeries(
        LineSeries,
        {
          color: d.color,
          lineWidth: d.lineWidth,
          priceLineVisible: false,
          lastValueVisible: true,
          title: d.unit ? `${d.label} · ${tx(d.unit)}` : d.label,
          ...(d.fixedRange ? { autoscaleInfoProvider: () => ({ priceRange: d.fixedRange! }) } : {}),
          ...(d.unit === "%" ? { priceFormat: { type: "percent" as const } } : {}),
          priceScaleId: place.priceScaleId,
          lineType:
            d.style === "step" ? LineType.WithSteps : LineType.Simple,
        },
        place.paneIndex,
      );
      if (d.points.length) s.setData(d.renderPoints ?? d.points);
      nativeHandlesRef.current.layerSeries.push({ id: d.layerId, api: s });
      if (place.priceScaleId !== "right" && place.priceScaleId !== "left") {
        try {
          chart.priceScale(place.priceScaleId, place.paneIndex).applyOptions({
            scaleMargins: { top: 0.08, bottom: 0.08 },
          });
        } catch {
          /* scale may not exist until series attached */
        }
      }
    }

    const viewKey = `${source}:${symbol}:${interval}:${priceAdjustment}`;
    const previousView = chartViewRef.current;
    if (previousView?.key === viewKey && previousView.range) {
      chart.timeScale().setVisibleRange(previousView.range);
    } else {
      chart.timeScale().fitContent();
    }

    const ro = new ResizeObserver(() => {
      const area = chartAreaRef.current;
      const cr = chartRef.current;
      if (!area || !cr) return;
      const w = area.clientWidth;
      const reserve = collapsedPaneBar ? COLLAPSED_SUB_PANE_BAR_PX : 0;
      const h = Math.max(180, area.clientHeight - reserve);
      cr.resize(w, h);
      setOverlaySize({ w, h });
      schedulePaneLayoutMetrics();
    });
    ro.observe(box ?? el);

    const paneResizeRo = new ResizeObserver(() => {
      schedulePaneLayoutMetrics();
    });
    for (const pane of chart.panes()) {
      const hel = pane.getHTMLElement();
      if (hel) paneResizeRo.observe(hel);
    }

    setOverlaySize({ w: cw, h: ch });
    schedulePaneLayoutMetrics();

    const clickHandler: Parameters<IChartApi["subscribeClick"]>[0] = (param) => {
      const tcur = toolRef.current;
      if ((param.paneIndex ?? 0) !== 0) return;
      if (!param.point) return;
      const p0h = chart.panes()[0]?.getHeight() ?? 0;
      if (param.point.y < 0 || param.point.y > p0h) return;
      const se = candleRef.current;
      if (!se) return;

      if (tcur === "cursor") {
        if (param.time !== undefined) {
          const clickSec =
            typeof param.time === "number"
              ? param.time
              : Math.floor(
                  Date.UTC(
                    (param.time as { year: number }).year,
                    (param.time as { month: number }).month - 1,
                    (param.time as { day: number }).day,
                  ) / 1000,
                );
          const barEvents = eventMarkersDataRef.current.filter(m => m.time === clickSec);
          const hitMarker = barEvents.find(m => m.id === String(param.hoveredObjectId)) ?? groupEventMarkers(barEvents, selectedEventIdRef.current)[0]?.primary;
          if (hitMarker) {
            onEventMarkerClickRef.current?.({
              id: hitMarker.id,
              time: hitMarker.eventTime ?? hitMarker.time,
              title: hitMarker.title,
              source: hitMarker.source,
              eventIds: barEvents.map(m => m.id),
            });
          }
        }
        const w = overlaySizeRef.current.w;
        const hit = pickDrawingAt(
          param.point.x,
          param.point.y,
          drawingsRef.current as DrawingHitTarget[],
          chart,
          se,
          w,
          p0h,
        );
        setSelectedDrawingId(hit);
        return;
      }

      if (!drawingApiRef.current.ready || param.time === undefined || typeof param.time !== "number") return;
      const point = drawingPointAtPixel(chart, se, param.point.x, param.point.y, magnetRef.current);
      if (!point) return;
      const price = point.p, tm = point.t as UTCTimestamp;
      const previous = plotDraftRef.current;
      const placed = previous?.tool === tcur ? previous.placed : [];
      const points = [...placed, { t: tm, p: price }];
      if (points.length < pointCount(tcur)) {
        const next: DrawingDraftPreview = { tool: tcur, placed: points, hover: null };
        plotDraftRef.current = next; setPlotDraft(next);
      } else {
        if (["trend", "ray", "extended", "channel"].includes(tcur) && points[0].t === points[1].t && points[0].p === points[1].p) return;
        const id = randomUUID();
        const drawing = createDrawing(tcur, points, id, annotationTextRef.current.trim() || tx("备注"));
        drawingApiRef.current.setDrawings(ds => [...ds, drawing]);
        plotDraftRef.current = null; setPlotDraft(null);
        setSelectedDrawingId(id); setTool("cursor"); toolRef.current = "cursor";
      }
    };

    chart.subscribeClick(clickHandler);

    const crosshairHandler: Parameters<
      IChartApi["subscribeCrosshairMove"]
    >[0] = (param) => {
      const se = candleRef.current;
      if (!se || param.point === undefined) {
        setCrosshairOhlcv(null);
        setPlotDraft((p) => (p ? { ...p, hover: null } : p));
        if (
          pageSyncEnabledRef.current &&
          !suppressCrosshairBroadcastRef.current
        ) {
          onLocalCrosshairTimeRef.current?.(null);
        }
        return;
      }
      const t = param.time;
      if (t === undefined) {
        setCrosshairOhlcv(null);
        setPlotDraft((p) => (p ? { ...p, hover: null } : p));
        if (
          pageSyncEnabledRef.current &&
          !suppressCrosshairBroadcastRef.current
        ) {
          onLocalCrosshairTimeRef.current?.(null);
        }
        return;
      }
      const fromMap = param.seriesData.get(se) as CandlestickData | undefined;
      const cList = candlesRef.current;
      let bar: CandlestickData | undefined = fromMap;
      if (!bar || typeof bar.open !== "number") {
        bar = cList.find((c) => c.time === t);
      }
      if (!bar || typeof bar.open !== "number") {
        setCrosshairOhlcv(null);
        setPlotDraft((p) => (p ? { ...p, hover: null } : p));
        if (
          pageSyncEnabledRef.current &&
          !suppressCrosshairBroadcastRef.current
        ) {
          onLocalCrosshairTimeRef.current?.(null);
        }
        return;
      }
      const idx = cList.findIndex((c) => c.time === t);
      const vol =
        idx >= 0 ? (volumesRef.current[idx] ?? null) : null;
      setCrosshairOhlcv({
        time: t,
        timeLabel: formatBarTimeLabel(t, intervalRef.current, sourceRefForLog.current === "eastmoney" ? 8 * 3600 : 0),
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: vol,
        cursorX: param.point.x,
        layers: derivedLayersRef.current.map((d) => ({
          label: d.label,
          color: d.color,
          value: valueAtTime(d.points, t),
        })),
      });
      setPlotDraft((prev) => {
        if (!prev) {
          return prev;
        }
        const pt = param.point;
        if (!pt) {
          return prev;
        }
        if ((param.paneIndex ?? 0) !== 0) {
          return { ...prev, hover: null };
        }
        const ph =
          chartRef.current?.panes()[0]?.getHeight() ?? null;
        if (ph !== null && (pt.y < 0 || pt.y > ph)) {
          return { ...prev, hover: null };
        }
        const hover = drawingPointAtPixel(chart, se, pt.x, pt.y, magnetRef.current);
        return { ...prev, hover };
      });
      if (
        pageSyncEnabledRef.current &&
        !suppressCrosshairBroadcastRef.current &&
        typeof t === "number"
      ) {
        onLocalCrosshairTimeRef.current?.(t as UTCTimestamp);
      }
    };
    chart.subscribeCrosshairMove(crosshairHandler);

    /**
     * 向左预取必须在 chart 创建 **同一 effect** 内注册：否则单独 effect 若在 createChart 之前执行，
     * chartRef 尚为 null 会整段跳过，且可能不再重跑，导致拖动画布从不发 klines 请求。
     */
    let prefetchOlderTimer: number | null = null;
    const schedulePrefetchOlderBars = () => {
      if (prefetchOlderTimer != null) window.clearTimeout(prefetchOlderTimer);
      prefetchOlderTimer = window.setTimeout(() => {
        prefetchOlderTimer = null;
        if (historyExhaustedRef.current) {
          klineDebugLog("client", "prefetch.skip", { reason: "history_exhausted" });
          return;
        }
        const lr = chart.timeScale().getVisibleLogicalRange();
        const tr = chart.timeScale().getVisibleRange();
        const c = candlesRef.current;
        if (!c.length) {
          klineDebugLog("client", "prefetch.skip", { reason: "no_candles_ref" });
          return;
        }
        const oldestSec = c[0]!.time as number;
        const iv: KlineInterval = isKlineInterval(intervalRef.current)
          ? intervalRef.current
          : "1d";
        const barSec = barMsForInterval(iv) / 1000;
        const n = c.length;
        /** 不超过柱数；且与 LOGICAL_PREFETCH_EDGE 取 min，避免 n 较小时阈值大于 n−1 导致「始终满足」狂触发 */
        const threshold = Math.min(
          LOGICAL_PREFETCH_EDGE,
          Math.max(48, Math.floor(n * 0.35)),
        );
        let logicalNeed = Boolean(lr && lr.from <= threshold);
        let timeNeed = false;
        let fromSec: number | null = null;
        if (tr) {
          fromSec = horzTimeToUnixSec(tr.from as Time);
          if (fromSec != null) {
            timeNeed = fromSec <= oldestSec + barSec * 120;
          }
        }
        const need = logicalNeed || timeNeed;
        klineDebugLog("client", "prefetch.eval", {
          symbol: symbolRefForLog.current,
          source: sourceRefForLog.current,
          interval: intervalRef.current,
          n,
          threshold,
          logicalNeed,
          lrFrom: lr?.from,
          lrTo: lr?.to,
          timeNeed,
          visibleFromSec: fromSec,
          visibleFromIso:
            fromSec != null
              ? new Date(fromSec * 1000).toISOString()
              : null,
          oldestSec,
          oldestIso: new Date(oldestSec * 1000).toISOString(),
          timeBandSec: barSec * 120,
          need,
        });
        if (!need) return;
        klineDebugLog("client", "prefetch.fire_loadMore", {});
        loadMoreHistoryRef.current();
      }, 150);
    };

    let lastVisibleFromSec: number | null = null;
    let lastVisibleToSec: number | null = null;
    const visibleTimeRangeHandler = (
      tr: { from: Time; to: Time } | null,
    ) => {
      if (!tr) {
        lastVisibleFromSec = lastVisibleToSec = null;
        return;
      }
      const fromSec = horzTimeToUnixSec(tr.from);
      const toSec = horzTimeToUnixSec(tr.to);
      if (fromSec == null || toSec == null || (fromSec === lastVisibleFromSec && toSec === lastVisibleToSec)) return;
      lastVisibleFromSec = fromSec;
      lastVisibleToSec = toSec;
      setVisibleFromSec(fromSec);
      onVisibleTimeRangeChangeRef.current?.(fromSec, toSec);
      setMarkerRangeTick((t) => t + 1);
      if (
        !pageSyncEnabledRef.current ||
        suppressVisibleRangeBroadcastRef.current
      ) {
        return;
      }
      onLocalVisibleTimeRangeRef.current?.(fromSec, toSec);
    };
    const logicalRangeHandler = () => {
      schedulePrefetchOlderBars();
      setOverlayLayoutTick((t) => t + 1);
    };
    chart.timeScale().subscribeVisibleTimeRangeChange(visibleTimeRangeHandler);
    chart.timeScale().subscribeVisibleLogicalRangeChange(logicalRangeHandler);
    queueMicrotask(() => schedulePrefetchOlderBars());

    return () => {
      chartViewRef.current = { key: viewKey, range: chart.timeScale().getVisibleRange() };
      editingCleanup.current?.();
      if (prefetchOlderTimer != null) window.clearTimeout(prefetchOlderTimer);
      if (paneLayoutFrameRef.current != null) {
        cancelAnimationFrame(paneLayoutFrameRef.current);
        paneLayoutFrameRef.current = null;
      }
      setCrosshairOhlcv(null);
      setChartApi(null);
      chart.unsubscribeClick(clickHandler);
      chart.unsubscribeCrosshairMove(crosshairHandler);
      chart.timeScale().unsubscribeVisibleTimeRangeChange(
        visibleTimeRangeHandler,
      );
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(logicalRangeHandler);
      ro.disconnect();
      paneResizeRo.disconnect();
      chart.remove();
      chartRef.current = null;
      recessionShadingRef.current = null;
      candleRef.current = null;
      observationLineRef.current = null;
      eventMarkersPluginRef.current = null;
      eventMarkersDataRef.current = [];
      nativeHandlesRef.current = {
        userPriceLines: [],
        userTrendLines: [],
        overlayLines: { boll: [], ma: [] },
        subPaneSeries: emptySubPanes(),
        layerSeries: [],
      };
      };
  }, [loading, symbol, source, overlayStructKey, layersStructKey, subParams, program1, program2, preset1, preset2, unsupported1, unsupported2, collapsedPaneBar, subPane1.visible, subPane1.content, subPane2.visible, subPane2.content, interval, priceAdjustment, schedulePaneLayoutMetrics, payload?.pricePrecision, payload?.observationOnly, tx]);

  /** 可见区间内拉取事件标记并打到主图蜡烛上 */
  const privateEventMarkers = useMemo(
    () => localCompanyEventMarkers(localChartEvents, eventViewFilters),
    [localChartEvents, eventViewFilters],
  );
  useEffect(() => {
    if (loading || !symbol.trim()) {
      eventMarkersPluginRef.current?.setMarkers([]);
      eventMarkersDataRef.current = [];
      return;
    }
    if (chartEvents === undefined && !eventViewFilters.markersEnabled) {
      eventMarkersPluginRef.current?.setMarkers([]);
      eventMarkersDataRef.current = [];
      return;
    }
    if (chartEvents === undefined && eventViewFilters.typeFamilies.length === 0) {
      eventMarkersPluginRef.current?.setMarkers([]);
      eventMarkersDataRef.current = [];
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      const chart = chartRef.current;
      const tr = chart?.timeScale().getVisibleRange();
      let from: string | undefined;
      let to: string | undefined;
      if (tr) {
        const fromSec =
          typeof tr.from === "number"
            ? tr.from
            : Math.floor(Date.parse(String(tr.from)) / 1000);
        const toSec =
          typeof tr.to === "number"
            ? tr.to
            : Math.floor(Date.parse(String(tr.to)) / 1000);
        if (Number.isFinite(fromSec) && Number.isFinite(toSec)) {
          from = unixSecToContextDate(fromSec as number);
          to = unixSecToContextDate(toSec as number);
        }
      }

      const qs = new URLSearchParams({
        symbol: symbol.trim().toUpperCase(),
        scopeMode: eventViewFilters.scopeMode,
        minImportance: eventViewFilters.minImportance,
        includeSec: eventViewFilters.includeSec ? "1" : "0",
        includeMarket: eventViewFilters.includeMarket ? "1" : "0",
        largeSurpriseOnly: eventViewFilters.largeSurpriseOnly ? "1" : "0",
      });
      if (from) qs.set("from", from);
      if (to) qs.set("to", to);
      if (eventViewFilters.assets.length)
        qs.set("assets", eventViewFilters.assets.join(","));
      if (eventViewFilters.industries.length)
        qs.set("industries", eventViewFilters.industries.join(","));
      if (eventViewFilters.countries.length)
        qs.set("countries", eventViewFilters.countries.join(","));
      const types = typeFamiliesToQueryPrefixes(eventViewFilters.typeFamilies);
      if (types?.length) qs.set("types", types.join(","));

      const renderMarkers = (remoteMarkers: ChartEventMarker[]) => {
        if (cancelled) return;
        const markers = alignEventMarkersToBars(chartEvents !== undefined ? remoteMarkers : [...privateEventMarkers, ...remoteMarkers],
          (candleRef.current?.data() ?? []).flatMap(bar => typeof bar.time === "number" ? [bar.time] : []), interval);
        eventMarkersDataRef.current = markers;

        const seriesMarkers: SeriesMarker<Time>[] = [];
        for (const { primary, extra } of groupEventMarkers(markers, selectedEventId)) {
          const text = eventFiltersForSource(eventViewFilters, primary.source === "user_local" ? "user" : "system").showLabel || primary.id === selectedEventId
            ? extra > 0
              ? `${primary.label}+${extra}`
              : primary.label
            : undefined;
          seriesMarkers.push({
            time: primary.time as UTCTimestamp,
            position: "aboveBar",
            shape: primary.shape,
            color: primary.color,
            text,
            id: primary.id,
            size: primary.id === selectedEventId ? 2.3 : primary.largeSurprise ? 1.5 : 1,
          });
        }
        seriesMarkers.sort((a, b) => Number(a.time) - Number(b.time));
        eventMarkersPluginRef.current?.setMarkers(seriesMarkers);
      };
      if (chartEvents !== undefined) {
        renderMarkers(chartEvents.filter(e => eventMarkerVisible(e, eventViewFilters)).map(marketToMarker));
        return;
      }
      // 私人标记直接来自本机，服务器不可用时仍可分析。
      renderMarkers([]);
      void fetch(`/api/events/chart-markers?${qs}`)
        .then((r) => r.json())
        .then((j: { markers?: ChartEventMarker[]; error?: string }) => renderMarkers(j.markers ?? []))
        .catch(() => {
          renderMarkers([]);
        });
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    loading,
    symbol,
    interval,
    payload?.candles?.length,
    eventViewFilters,
    privateEventMarkers,
    chartEvents,
    selectedEventId,
    markerRangeTick,
  ]);

  useEffect(() => {
    if (loading) return;
    const chart = chartRef.current;
    const candle = candleRef.current;
    if (!chart || !candle) return;
    applyPersistedNative(chart, candle);
  }, [drawings, loading, applyPersistedNative]);

  /**
   * 勾选「页面同步」时广播一次 leader（nonce / 加载完成时）。
   * 勿依赖 rangeEntries/candles：否则会与对端 leader → 应用区间 → 再广播 形成死循环。
   * 后续区间/可见区间由 range-stats、visible-range 消息同步。
   */
  useEffect(() => {
    if (!pageSyncLeadNonce || !pageSyncEnabled) return;
    if (loading || !candlesRef.current.length) return;
    const chart = chartRef.current;
    if (!chart) return;
    const vr = chart.timeScale().getVisibleRange();
    if (!vr) return;
    const vf = horzTimeToUnixSec(vr.from);
    const vt = horzTimeToUnixSec(vr.to);
    if (vf == null || vt == null) return;
    const wire = rangeStatsEnabled
      ? serializeRangeEntriesToWire(
          rangeEntriesRef.current,
          candlesRef.current,
        )
      : [];
    onPageSyncLeaderSnapshot?.({
      interval: intervalRef.current,
      visible: { from: vf, to: vt },
      rangeStats: wire,
    });
  }, [
    pageSyncLeadNonce,
    pageSyncEnabled,
    loading,
    onPageSyncLeaderSnapshot,
    rangeStatsEnabled,
  ]);

  /** 区间统计变化 → 跨标签广播（防抖，避免拖边时刷屏） */
  useEffect(() => {
    if (!pageSyncEnabled) return;
    if (!onRangeSpecsBroadcastRef.current) return;
    if (!rangeStatsEnabled) {
      if (rangeBroadcastTimerRef.current !== null) {
        clearTimeout(rangeBroadcastTimerRef.current);
        rangeBroadcastTimerRef.current = null;
      }
      onRangeSpecsBroadcastRef.current([]);
      return;
    }
    if (suppressRangeSpecsBroadcastRef.current) return;
    if (!candlesRef.current.length) return;
    if (rangeBroadcastTimerRef.current !== null) {
      clearTimeout(rangeBroadcastTimerRef.current);
    }
    rangeBroadcastTimerRef.current = setTimeout(() => {
      rangeBroadcastTimerRef.current = null;
      if (!pageSyncEnabledRef.current) return;
      if (suppressRangeSpecsBroadcastRef.current) return;
      const c = candlesRef.current;
      if (!c.length) return;
      const wire = serializeRangeEntriesToWire(rangeEntriesRef.current, c);
      onRangeSpecsBroadcastRef.current?.(wire);
    }, 120);
    return () => {
      if (rangeBroadcastTimerRef.current !== null) {
        clearTimeout(rangeBroadcastTimerRef.current);
        rangeBroadcastTimerRef.current = null;
      }
    };
  }, [rangeEntries, pageSyncEnabled, rangeStatsEnabled]);

  /** 应用其它标签页传来的可见时间区间 */
  useEffect(() => {
    if (!pageSyncEnabled) return;
    if (!remoteVisibleTimeRangeVersion) return;
    if (!remoteVisibleTimeRange) return;
    const chart = chartRef.current;
    if (!chart || loading) return;
    suppressVisibleRangeBroadcastRef.current = true;
    try {
      chart.timeScale().setVisibleRange({
        from: remoteVisibleTimeRange.from as Time,
        to: remoteVisibleTimeRange.to as Time,
      });
    } catch {
      /* 库会按已有数据钳制 */
    }
    requestAnimationFrame(() => {
      suppressVisibleRangeBroadcastRef.current = false;
    });
  }, [
    remoteVisibleTimeRange,
    remoteVisibleTimeRangeVersion,
    loading,
    symbol,
    pageSyncEnabled,
  ]);

  /** 应用其它标签页传来的十字线时间（OHLC 框共用现有 Crosshair 逻辑） */
  useEffect(() => {
    if (!pageSyncEnabled) return;
    if (!remoteCrosshairVersion) return;
    const chart = chartRef.current;
    const candle = candleRef.current;
    if (!chart || !candle || loading) return;
    suppressCrosshairBroadcastRef.current = true;
    try {
      if (remoteCrosshairTime == null) {
        chart.clearCrosshairPosition();
        setCrosshairOhlcv(null);
      } else {
        const cList = candlesRef.current;
        let bar = cList.find((c) => c.time === remoteCrosshairTime);
        if (!bar && cList.length > 0) {
          // 跨频率对齐：取「起始时间 ≤ 目标」的最后一根（即目标所在周期的起点柱，
          // 日频 3-18 → 周频对应周一、月频对应当月首柱）；若目标早于全部柱则退化到第一根。
          const idx = floorBarIndexForTime(
            cList.map((c) => c.time as number),
            remoteCrosshairTime,
          );
          bar = cList[idx] ?? cList[0]!;
        }
        if (bar && typeof bar.open === "number") {
          chart.setCrosshairPosition(bar.close, bar.time as Time, candle);
          const t = bar.time;
          const idx = cList.findIndex((c) => c.time === t);
          const vol = idx >= 0 ? (volumesRef.current[idx] ?? null) : null;
          const cx =
            chart.timeScale().timeToCoordinate(bar.time as Time) ?? 80;
          setCrosshairOhlcv({
            time: bar.time,
            timeLabel: formatBarTimeLabel(t, intervalRef.current, sourceRefForLog.current === "eastmoney" ? 8 * 3600 : 0),
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
            volume: vol,
            cursorX: cx,
          });
        } else {
          chart.clearCrosshairPosition();
          setCrosshairOhlcv(null);
        }
      }
    } finally {
      requestAnimationFrame(() => {
        suppressCrosshairBroadcastRef.current = false;
      });
    }
  }, [
    remoteCrosshairTime,
    remoteCrosshairVersion,
    loading,
    candles,
    symbol,
    pageSyncEnabled,
  ]);

  /** 事件筛选器点击：定位到事件日附近并显示十字线 */
  useEffect(() => {
    if (!seekToTimeVersion) return;
    if (seekToTimeSec == null) return;
    const chart = chartRef.current;
    const candle = candleRef.current;
    if (!chart || !candle || loading) return;
    const cList = candlesRef.current;
    if (!cList.length) return;
    let bar = cList.find((c) => c.time === seekToTimeSec);
    if (!bar) {
      let best = cList[0]!;
      for (const c of cList) {
        if ((c.time as number) <= seekToTimeSec) best = c;
        else break;
      }
      bar = best;
    }
    const idx = cList.indexOf(bar);
    const fromIdx = Math.max(0, idx - 40);
    const toIdx = Math.min(cList.length - 1, idx + 40);
    try {
      chart.timeScale().setVisibleLogicalRange({
        from: fromIdx,
        to: toIdx,
      });
      chart.setCrosshairPosition(bar.close, bar.time, candle);
    } catch {
      /* ignore */
    }
  }, [seekToTimeSec, seekToTimeVersion, loading, symbol, candles]);

  /** Layer 数据变化时刷新已有区间的叠加统计（不改主 K 区间边界） */
  useEffect(() => {
    if (!rangeEntries.length) return;
    const c = candlesRef.current;
    const v = volumesRef.current;
    if (!c.length) return;
    const layerInputs = derivedToLayerRangeInputs(layersApi.derived);
    setRangeEntries((prev) =>
      prev.map((r) => {
        const next = buildRangeStatEntry(
          c,
          v,
          r.i0,
          r.i1,
          intervalRef.current,
          r.color,
          layerInputs,
          r.id,
        );
        return next ?? r;
      }),
    );
    // 仅当叠加派生序列变化时刷新；避免与划定区间互相打架
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layersApi.derived]);

  /** 应用其它标签页传来的区间统计（按柱时间映射到本地下标） */
  useEffect(() => {
    if (!pageSyncEnabled) return;
    if (!remoteRangeSpecsVersion) return;
    if (!rangeStatsEnabled) return;
    const c = candlesRef.current;
    const v = volumesRef.current;
    if (!c.length || loading) return;
    suppressRangeSpecsBroadcastRef.current = true;
    const specs = remoteRangeSpecs ?? [];
    setRangeEntries(
      wireSpecsToRangeEntries(
        specs,
        c,
        v,
        intervalRef.current,
        derivedToLayerRangeInputs(derivedLayersRef.current),
      ),
    );
    window.setTimeout(() => {
      suppressRangeSpecsBroadcastRef.current = false;
    }, 320);
  }, [
    remoteRangeSpecs,
    remoteRangeSpecsVersion,
    loading,
    symbol,
    interval,
    pageSyncEnabled,
    rangeStatsEnabled,
  ]);

  const handleDrawingAnchorDrag = (event: React.PointerEvent<SVGCircleElement>, id: string, index: number) => {
    const original = drawingsRef.current.find(d => d.id === id);
    const chart = chartRef.current, candle = candleRef.current;
    const handle = event.currentTarget, svg = handle.ownerSVGElement;
    if (event.button !== 0 || !drawingApiRef.current.ready || !original || original.locked || !chart || !candle || !svg) return;
    event.preventDefault(); event.stopPropagation();
    editingCleanup.current?.();
    const pointerId = event.pointerId;
    const toPixel = (clientX: number, clientY: number) => {
      const matrix = svg.getScreenCTM();
      return matrix ? new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse()) : null;
    };
    const start = toPixel(event.clientX, event.clientY);
    if (!start) return;
    const offset = { x: start.x - handle.cx.baseVal.value, y: start.y - handle.cy.baseVal.value };
    const restoreNavigation = pauseDrawingNavigation(chart);
    handle.setPointerCapture(pointerId);
    let next = original, moved = false, frame: number | null = null, ended = false;
    const move = (ev: PointerEvent) => {
      if (ended || ev.pointerId !== pointerId) return;
      const pointer = toPixel(ev.clientX, ev.clientY);
      if (!pointer) return;
      if (!moved && Math.hypot(pointer.x - start.x, pointer.y - start.y) < 2) return;
      moved = true;
      const pixel = drawingDragPixel(pointer, offset);
      const point = drawingPointAtPixel(chart, candle, pixel.x, pixel.y, magnetRef.current && !ev.altKey);
      if (!point) return;
      next = updateDrawingPoint(original, index, point);
      if (frame === null) frame = requestAnimationFrame(() => { frame = null; if (!ended) setEditingDrawing(next); });
    };
    const cleanup = () => {
      ended = true;
      if (frame !== null) cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancelPointer);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", key);
      handle.removeEventListener("lostpointercapture", cancel);
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      if (chartRef.current === chart) restoreNavigation();
      editingCleanup.current = null;
    };
    const finish = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (moved) move(ev);
      cleanup(); setEditingDrawing(null);
      if (next !== original) drawingApiRef.current.setDrawings(ds => ds.map(d => d.id === id ? next : d));
    };
    const cancel = () => { if (ended) return; cleanup(); setEditingDrawing(null); };
    const cancelPointer = (ev: PointerEvent) => { if (ev.pointerId === pointerId) cancel(); };
    const key = (ev: KeyboardEvent) => { if (ev.key === "Escape") cancel(); };
    editingCleanup.current = cancel;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancelPointer);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", key);
    handle.addEventListener("lostpointercapture", cancel);
  };

  const handleScreenshot = useCallback(async () => {
    const el = chartAreaRef.current;
    if (!el || screenshotBusy) return;
    if (screenshotHintTimerRef.current != null) {
      window.clearTimeout(screenshotHintTimerRef.current);
      screenshotHintTimerRef.current = null;
    }
    setScreenshotBusy(true);
    setScreenshotHint(null);
    try {
      await copyElementScreenshotToClipboard(el, { backgroundColor: "#ffffff" });
      setScreenshotHint(tx("已复制"));
      screenshotHintTimerRef.current = window.setTimeout(() => {
        setScreenshotHint(null);
        screenshotHintTimerRef.current = null;
      }, 1800);
    } catch (e) {
      window.alert(e instanceof Error ? e.message : tx("截图失败"));
    } finally {
      setScreenshotBusy(false);
    }
  }, [screenshotBusy, tx]);

  useEffect(() => {
    return () => {
      if (screenshotHintTimerRef.current != null) {
        window.clearTimeout(screenshotHintTimerRef.current);
      }
    };
  }, []);

  if (!symbol.trim()) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-3 rounded-lg border border-fs-border px-6 text-center ${
          fillHeight ? "min-h-[50dvh] flex-1" : "h-[560px]"
        }`}
        style={{
          backgroundColor: KLINE.background,
          backgroundImage: `linear-gradient(to right, ${KLINE.grid} 1px, transparent 1px), linear-gradient(to bottom, ${KLINE.grid} 1px, transparent 1px)`,
          backgroundSize: "80px 64px",
          backgroundPosition: "center",
        }}
      >
        <p className="text-sm text-fs-muted">{tx("尚未选择标的")}</p>
        <p className="max-w-md text-xs leading-relaxed text-fs-secondary">{tx("在上方输入框输入代码或公司名称，从联想列表中选择；也可输入完整代码后按 Enter 加载 K 线。")}</p>
      </div>
    );
  }

  if (klineError) {
    return (
      <div
        className={
          fillHeight
            ? "flex min-h-[50dvh] flex-1 flex-col items-center justify-center gap-3 rounded-lg border border-rose-900/50 bg-fs-bg px-6 py-8 text-center"
            : "flex h-[560px] flex-col items-center justify-center gap-3 rounded-lg border border-rose-900/50 bg-fs-bg px-6 py-8 text-center"
        }
      >
        <p className="text-sm font-medium text-rose-200">{tx("行情接口失败")}</p>
        <p className="max-w-lg whitespace-pre-wrap font-mono text-xs leading-relaxed text-rose-100/90">
          {klineError}
        </p>
        <p className="max-w-lg text-left text-[11px] leading-relaxed text-fs-muted">{tx("行情来自 Yahoo Finance（美股，免密钥）；日/周线由服务端按拆股事件与现金分红精确复权，可能因代码无效或网络波动失败。")}</p>
      </div>
    );
  }

  if (loading || !payload) {
    return (
      <div
        className={
          fillHeight
            ? "flex min-h-[50dvh] flex-1 items-center justify-center text-sm text-fs-muted"
            : "flex h-[560px] items-center justify-center text-sm text-fs-muted"
        }
      >{tx("正在加载行情…")}</div>
    );
  }

  const libraryIndicators: SubPaneIndicator[] = [...CLASSIC_INDICATORS.map(item => ({
    ...item, unavailable: indicatorUnavailable(item.id),
  })), ...(allowFormulas ? FORMULA_PRESETS.map(item => ({
    ...item, source: presetSource(item, presetSettings[item.id]), unavailable: indicatorUnavailable(item.id),
  })) : [])];
  const slotPanes = { 1: subPane1, 2: subPane2 };
  const slotUnavailable = { 1: unavailable1, 2: unavailable2 };

  function indicatorName(content: SubPaneContent): string {
    const classic = CLASSIC_INDICATORS.find(item => item.id === content);
    return classic ? tx(classic.name) : getPreset(content)?.name ?? savedFormulas.find(item => item.id === content)?.name ?? tx("指标");
  }

  function indicatorParameters(content: SubPaneContent) {
    const preset = getPreset(content);
    if (preset) return presetParameters(preset, presetSettings[preset.id]);
    if (content !== "kdj" && content !== "macd" && content !== "rsi") return [];
    const item = CLASSIC_INDICATORS.find(item => item.id === content);
    const values: Readonly<Record<string, number>> = indicators[content];
    return item && "parameters" in item ? item.parameters.map(parameter => ({
      ...parameter, value: values[parameter.key] ?? parameter.initial,
    })) : [];
  }

  function savePaneParameters(content: SubPaneContent, values: Record<string, number>): boolean {
    if (content === "macd" && values.fast >= values.slow) return false;
    if (content === "kdj" || content === "macd" || content === "rsi") {
      patchIndicators({ [content]: { ...indicators[content], ...values } });
    } else {
      const settings = { ...presetSettings, [content]: values };
      setPresetSettings(settings);
      savePresetSettings(settings);
    }
    return true;
  }

  function renderSubPaneControls(slot: SubPaneSlot) {
    const pane = slotPanes[slot];
    const label = indicatorName(pane.content);
    const parameters = indicatorParameters(pane.content);
    const title = parameters.length ? `${label}(${parameters.map(parameter => parameter.value).join(", ")})` : label;
    const handles = nativeHandlesRef.current.subPaneSeries[slot];
    const crosshairTime = crosshairOhlcv?.time ?? candles.at(-1)?.time;
    const pointIndex = crosshairTime == null ? null : chartRef.current?.timeScale().timeToIndex(crosshairTime);
    const message = slotUnavailable[slot] ?? (pane.content === "ttmpe" && ttmPeError ? tx("当前行情无有效值") : undefined);
    const actionClass = "min-h-11 shrink-0 rounded px-2 text-xs font-medium text-fs-secondary hover:bg-fs-elevated focus-visible:outline focus-visible:outline-2 focus-visible:outline-fs-accent";
    return (
      <>
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 lg:flex-row lg:items-center lg:justify-start lg:gap-2">
          <div className="flex min-w-0 items-center gap-1.5 lg:max-w-[55%] lg:shrink-0">
            <span className="shrink-0 text-[11px] text-fs-muted">{tx("副图 {slot}", { slot })}</span>
            <strong className="min-w-0 truncate text-xs text-fs-text" title={title}>{title}</strong>
          </div>
          <div className="min-w-0 overflow-x-auto whitespace-nowrap text-xs tabular-nums [scrollbar-width:none] lg:flex-1" role="group" tabIndex={0} aria-label={tx("指标读数")}>
            {message ? <span className="text-fs-muted">{message}</span> : (
              handles?.content === pane.content && handles.series.map((series, index) => {
                const options = series.options();
                if (!options.title) return null;
                const point = pointIndex == null ? null : series.dataByIndex(pointIndex);
                const value = point && "value" in point && typeof point.value === "number" && Number.isFinite(point.value)
                  ? series.priceFormatter().format(point.value)
                  : "—";
                const color = point && "color" in point && typeof point.color === "string" ? point.color : options.color;
                const seriesLabel = tx(options.title);
                return (
                  <span className="mr-2 inline-block whitespace-nowrap text-fs-secondary" key={index}>
                    <span className="mr-1 inline-block size-1.5 rounded-full align-middle" style={{ background: color }} />
                    {seriesLabel} {value}
                  </span>
                );
              })
            )}
          </div>
        </div>
        <div className="hidden shrink-0 items-center gap-0.5 lg:flex" aria-label={tx("常用指标")}>
          {CLASSIC_INDICATORS.filter(item => item.quick).map(item => (
            <button
              key={item.id}
              type="button"
              aria-pressed={pane.content === item.id}
              disabled={Boolean(indicatorUnavailable(item.id))}
              onClick={() => changeSubPane(slot, { content: item.id, visible: true })}
              className={`${actionClass} disabled:opacity-40 ${pane.content === item.id ? "bg-fs-accent-soft text-fs-accent-text" : ""}`}
            >{tx(item.name)}</button>
          ))}
        </div>
        <button type="button" aria-label={tx("副图 {slot} · 指标库", { slot })} className={`${actionClass} text-fs-accent-text`} onClick={() => setFormulaDialogSlot(slot)}>
          {tx("指标库")}
        </button>
        {parameters.length ? (
          <button type="button" aria-label={tx("副图 {slot} · 设置", { slot })} className={actionClass} onClick={() => setPaneSettingsSlot(slot)}>{tx("设置")}</button>
        ) : null}
        <button type="button" aria-label={tx("收起副图 {slot}", { slot })} className={actionClass} onClick={() => changeSubPane(slot, { ...pane, visible: false })}>
          {tx("收起")}
        </button>
      </>
    );
  }

  function applyIndicator(id: SubPaneContent) {
    if (formulaDialogSlot == null || indicatorUnavailable(id)) return;
    changeSubPane(formulaDialogSlot, { content: id, visible: true });
    setFormulaDialogSlot(null);
  }

  function storeFormula(formula: SavedFormula) {
    const items = savedFormulas.some(item => item.id === formula.id)
      ? savedFormulas.map(item => item.id === formula.id ? formula : item)
      : [...savedFormulas, formula];
    if (!saveFormulas(items)) return false;
    setSavedFormulas(items);
    applyIndicator(formula.id);
    return true;
  }

  function removeFormula(id: FormulaIndicatorId) {
    const items = savedFormulas.filter(item => item.id !== id);
    if (!saveFormulas(items)) return false;
    setSavedFormulas(items);
    if (subPane1.content === id) changeSubPane(1, { ...panePreference1, content: "macd" });
    if (subPane2.content === id) changeSubPane(2, { ...panePreference2, content: "rsi" });
    return true;
  }

  const overlaySummary = [
    indicators.maOn ? `MA(${indicators.maPeriods.join("/")})` : null,
    indicators.bollOn
      ? `BOLL(${indicators.boll.period},${indicators.boll.mult})`
      : null,
  ].filter(Boolean);

  const chartSettings = (
    <>
      <label className="flex shrink-0 items-center gap-1 whitespace-nowrap text-[10px] text-fs-muted">
        <span className="sr-only">{tx("K 线涨跌颜色")}</span>
        <select
          value={candleColorMode}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "red-up" || v === "green-up") setCandleColorMode(v);
          }}
          title={tx("K 线涨跌颜色：红涨绿跌 / 红跌绿涨")}
          aria-label={tx("K 线涨跌颜色")}
          className="h-[22px] max-w-[6.5rem] cursor-pointer rounded border border-fs-border bg-fs-elevated px-1 py-0 text-[10px] text-fs-text focus:border-amber-600 focus:outline-none focus:ring-1 focus:ring-amber-600/40"
        >
          {KLINE_CANDLE_COLOR_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {tx(KLINE_CANDLE_COLOR_MODE_LABEL[mode])}
            </option>
          ))}
        </select>
      </label>
      <ChartLayersPanel primarySymbol={symbol} layersApi={layersApi} inlinePanel={Boolean(settingsPortalEl)} allowAdvanced={allowAdvancedLayers} />
      <div ref={overlayMenuRef} className={`relative flex ${settingsPortalEl ? "w-full flex-col items-start" : "items-center"}`}>
        <button
          type="button"
          onClick={() => setOverlayMenuOpen((o) => !o)}
          className={`flex items-center gap-1.5 rounded px-2 py-1 text-[11px] ${
            overlayMenuOpen
              ? "bg-fs-border text-fs-text"
              : "bg-fs-elevated text-fs-secondary hover:bg-fs-border"
          }`}
          aria-expanded={overlayMenuOpen}
          aria-haspopup="menu"
          title={tx("设置主图叠加（MA / BOLL 可同时显示）与各指标参数")}
        >
          <span className="text-fs-muted">{settingsPortalEl ? tx("主图叠加指标") : tx("指标")}</span>
          <span
            className={
              overlaySummary.length
                ? "font-medium text-fs-accent-text/95"
                : "text-fs-muted"
            }
          >
            {overlaySummary.length ? overlaySummary.join(" · ") : tx("无叠加")}
          </span>
          <span className="text-[10px] text-fs-muted" aria-hidden>
            ▾
          </span>
        </button>
        {overlayMenuOpen ? (
          <div
            role="menu"
            className={settingsPortalEl ? "mt-2 w-full rounded-md border border-fs-border bg-fs-bg p-2" : "absolute left-0 top-[calc(100%+6px)] z-[100] w-[19rem] rounded-md border border-fs-border bg-fs-bg p-3 shadow-xl"}
          >
            <div className="mb-1 text-[11px] font-medium text-fs-secondary">{tx("主图叠加（可同时显示）")}</div>
            <label className="flex items-center gap-2 py-1 text-[11px] text-fs-text">
              <input
                type="checkbox"
                checked={indicators.maOn}
                onChange={(e) => patchIndicators({ maOn: e.target.checked })}
              />
              <span className="w-9 shrink-0">MA</span>
              <input
                type="text"
                value={maPeriodsInput}
                onChange={(e) => setMaPeriodsInput(e.target.value)}
                onBlur={commitMaPeriods}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    commitMaPeriods();
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                placeholder="5, 10, 20"
                title={tx("均线周期，逗号分隔（最多 6 条）")}
                className="flex-1 rounded border border-fs-border bg-fs-elevated px-1.5 py-0.5 text-fs-text outline-none focus:border-fs-accent/70"
              />
            </label>
            <div className="flex items-center gap-2 py-1 text-[11px] text-fs-text">
              <input
                type="checkbox"
                checked={indicators.bollOn}
                onChange={(e) => patchIndicators({ bollOn: e.target.checked })}
              />
              <span className="w-9 shrink-0">BOLL</span>
              <IndicatorNumField
                label={tx("周期")}
                value={indicators.boll.period}
                min={2}
                max={250}
                onCommit={(n) =>
                  patchIndicators({
                    boll: { ...indicators.boll, period: n },
                  })
                }
              />
              <IndicatorNumField
                label={tx("倍数")}
                value={indicators.boll.mult}
                min={0.1}
                max={10}
                step={0.1}
                onCommit={(n) =>
                  patchIndicators({ boll: { ...indicators.boll, mult: n } })
                }
              />
            </div>

            <div className="mt-2 flex justify-end border-t border-fs-border pt-2">
              <button
                type="button"
                onClick={() =>
                  patchIndicators({
                    maOn: DEFAULT_INDICATOR_SETTINGS.maOn,
                    maPeriods: DEFAULT_INDICATOR_SETTINGS.maPeriods,
                    bollOn: DEFAULT_INDICATOR_SETTINGS.bollOn,
                    boll: DEFAULT_INDICATOR_SETTINGS.boll,
                  })
                }
                className="rounded px-2 py-0.5 text-[11px] text-fs-muted hover:bg-fs-elevated hover:text-fs-text"
              >{tx("恢复默认")}</button>
            </div>
          </div>
        ) : null}
      </div>
    </>
  );

  const chartToolbar = (
    <>
      {!settingsPortalEl ? chartSettings : null}
      <button
        type="button"
        onClick={() => setRangeStatsEnabled((v) => !v)}
        aria-pressed={rangeStatsEnabled}
        title={
          rangeStatsEnabled
            ? tx("关闭区间统计并隐藏面板。开启时：不按 Shift 左键拖拽可左右平移查看更早 K 线；按住 Shift 在主图拖拽划定区间")
            : tx("开启后在十字模式下：不按 Shift 左键拖拽平移；按住 Shift 拖拽划定区间统计")
        }
        className={`h-7 shrink-0 whitespace-nowrap rounded px-2 text-[11px] transition-colors md:h-auto md:py-1 ${
          rangeStatsEnabled
            ? "bg-fs-accent-soft text-fs-accent-text ring-1 ring-fs-accent/30 hover:bg-fs-accent-soft"
            : "bg-fs-elevated text-fs-muted hover:bg-fs-border hover:text-fs-text"
        }`}
      >{tx("区间统计")}</button>
      <button
        type="button"
        onClick={() => void handleScreenshot()}
        disabled={screenshotBusy}
        title={tx("截取主图与副图（含画线）到剪贴板")}
        className="h-7 shrink-0 whitespace-nowrap rounded border border-fs-border bg-fs-elevated px-2 text-[11px] font-medium text-fs-text transition hover:border-fs-accent/40 hover:bg-fs-accent-soft hover:text-fs-accent-text disabled:cursor-wait disabled:opacity-60 md:h-auto md:py-1"
      >
        <span className="md:hidden">{tx("截图")}</span><span className="hidden md:inline">{screenshotBusy ? tx("截图中…") : screenshotHint ? screenshotHint : tx("截图")}</span>
      </button>
      <span role="status" className="sr-only">{screenshotBusy ? tx("截图中…") : screenshotHint}</span>
      <MarketDrawingToolbar {...drawingApi} tool={tool} onTool={next => { setTool(next); toolRef.current = next; setPlotDraft(null); plotDraftRef.current = null; }} selectedId={selectedDrawingId} onSelect={setSelectedDrawingId} onChange={setDrawings} magnet={magnet} onMagnet={setMagnet} text={annotationText} onText={setAnnotationText} />
      {!eventViewFiltersControlled ? (
        <ChartEventMarkersToolbar
          prefs={eventViewFilters}
          onChange={setEventViewFilters}
        />
      ) : null}
    </>
  );

  return (
    <div
      className={`flex flex-col overflow-hidden rounded-lg border border-fs-border bg-fs-bg ${fillHeight ? "h-full min-h-0 flex-1" : ""}`}
    >
      {settingsPortalEl ? createPortal(chartSettings, settingsPortalEl) : null}
      {toolbarPortalEl ? (
        createPortal(chartToolbar, toolbarPortalEl)
      ) : (
        <div className="flex w-full flex-wrap items-center gap-2 border-b border-fs-border px-2 py-1.5">
          {chartToolbar}
        </div>
      )}

      <div
        ref={chartAreaRef}
        onPointerDown={handleRangePointerDown}
        className={
          fillHeight
            ? `relative min-h-0 w-full min-w-0 flex-1 ${tool === "cursor" ? "cursor-crosshair" : ""}`
            : `relative h-[520px] w-full min-w-0 ${tool === "cursor" ? "cursor-crosshair" : ""}`
        }
      >
        <div
          ref={wrapRef}
          className={
            fillHeight
              ? "absolute inset-0 min-h-[400px]"
              : "h-full w-full min-h-[520px]"
          }
        />
        {layersApi.derived.length > 0 ? (
          <div className="pointer-events-none absolute left-2 top-2 z-[18] flex max-w-[min(70%,20rem)] flex-col gap-0.5 rounded border border-fs-border/60 bg-white/85 px-2 py-1 text-[10px] shadow-sm backdrop-blur-[1px]">
            {layersApi.derived.map((d) => (
              <div key={d.layerId} className="flex items-center gap-1.5 truncate">
                <span
                  className="inline-block h-1.5 w-3 shrink-0 rounded-sm"
                  style={{ background: d.color }}
                />
                <span className="truncate text-fs-secondary">{tx(d.label)}</span>
                {d.lastValue != null ? (
                  <span className="ml-auto font-mono text-fs-text">
                    {d.lastValue.toPrecision(4)}
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
        {formulaDialogSlot != null ? (
          <FormulaIndicatorDialog
            slot={formulaDialogSlot}
            selected={slotPanes[formulaDialogSlot].content}
            formulas={allowFormulas ? savedFormulas : []}
            indicators={libraryIndicators}
            allowCustom={allowFormulas}
            candles={candles}
            volumes={actualVolumes}
            onApply={applyIndicator}
            onSave={storeFormula}
            onRemove={removeFormula}
            onClose={() => setFormulaDialogSlot(null)}
          />
        ) : null}
        {paneSettingsSlot != null ? (
          <SubPaneIndicatorSettings
            name={indicatorName(slotPanes[paneSettingsSlot].content)}
            parameters={indicatorParameters(slotPanes[paneSettingsSlot].content)}
            onSave={values => savePaneParameters(slotPanes[paneSettingsSlot].content, values)}
            onClose={() => setPaneSettingsSlot(null)}
          />
        ) : null}
        {([1, 2] as const).map(slot => {
          const geometry = slot === 1 ? subPaneToolbarGeom.slot1 : subPaneToolbarGeom.slot2;
          if (!slotPanes[slot].visible || !geometry) return null;
          return (
            <div
              key={slot}
              className="pointer-events-auto absolute inset-x-0 z-[25] flex items-center gap-1 border-b border-fs-border bg-white/95 px-2 backdrop-blur-[2px]"
              style={{ top: `var(--kline-sp${slot}-top, 0px)`, height: SUB_PANE_TOOLBAR_PX }}
            >
              {slot === 2 && splitterY?.sep12 != null ? (
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  title={tx("上下拖动：调节副图1与副图2高度（仅顶部窄条）")}
                  className="absolute inset-x-0 -top-1 z-[30] h-2 cursor-ns-resize touch-none border-t border-amber-500/45 hover:bg-amber-500/25"
                  onPointerDown={attachPaneSplitterDrag("12")}
                />
              ) : null}
              {renderSubPaneControls(slot)}
            </div>
          );
        })}
        {collapsedPaneBar ? (
          <div
            className="absolute inset-x-0 bottom-0 z-[25] flex items-center gap-1 overflow-hidden border-t border-fs-border bg-white px-2"
            style={{ height: COLLAPSED_SUB_PANE_BAR_PX }}
          >
            {([1, 2] as const).filter(slot => !slotPanes[slot].visible).map(slot => {
              const pane = slotPanes[slot];
              const label = indicatorName(pane.content);
              return (
                <div key={slot} className="flex min-w-0 max-w-full items-center gap-0.5">
                  <button
                    type="button"
                    className="min-h-11 min-w-0 truncate rounded px-2 text-xs text-fs-secondary hover:bg-fs-elevated"
                    title={tx("展开副图 {slot} · {name}", { slot, name: label })}
                    onClick={() => changeSubPane(slot, { ...pane, visible: true })}
                  >{tx("展开副图 {slot} · {name}", { slot, name: label })}</button>
                  <button
                    type="button"
                    className="min-h-11 shrink-0 rounded px-2 text-xs font-medium text-fs-accent-text hover:bg-fs-accent-soft"
                    aria-label={tx("副图 {slot} · 指标库", { slot })}
                    onClick={() => setFormulaDialogSlot(slot)}
                  >{tx("指标库")}</button>
                </div>
              );
            })}
          </div>
        ) : null}
        <div
          className="pointer-events-none absolute left-0 right-0 z-10 overflow-hidden"
          style={{
            top: mainPaneClip?.top ?? 0,
            height: mainPaneClip?.height ?? "100%",
          }}
        >
          <ChartDrawingOverlay
            chart={chartRef.current}
            candleSeries={candleRef.current}
            shapes={svgShapes}
            width={chartRef.current?.timeScale().width() ?? overlaySize.w}
            height={Math.max(
              1,
              mainPaneClip?.height ?? overlaySize.h,
            )}
            draftPreview={plotDraft}
            selectedShapeId={selectedDrawingId}
            visibleExtrema={visibleExtremaOverlay}
            onHandlePointerDown={handleDrawingAnchorDrag}
          />
        </div>
        {crosshairOhlcv && overlaySize.w > 0 ? (
          <div
            className={`pointer-events-none absolute top-2 z-[20] w-[min(92vw,220px)] rounded border border-fs-border bg-white/95 px-2.5 py-2 text-[11px] leading-snug text-fs-text shadow-lg backdrop-blur-sm ${
              crosshairOhlcv.cursorX < overlaySize.w / 2
                ? "right-2"
                : "left-2"
            }`}
          >
            <div className="mb-1.5 border-b border-fs-border pb-1 text-center font-mono text-fs-text">
              {crosshairOhlcv.timeLabel}
            </div>
            {(() => {
              const ch = crosshairOhlcv;
              if (payload?.observationOnly) return <div className="text-fs-text">{tx("日度收益率：")}<span className="font-mono">{fmtPriceCompact(ch.close)}%</span></div>;
              const delta = ch.close - ch.open;
              const pct =
                ch.open !== 0 ? (delta / ch.open) * 100 : 0;
              const upA = delta >= 0;
              const dColor = upA ? candleColors.up : candleColors.down;
              return (
                <div className="grid grid-cols-[2.5rem_1fr] gap-x-2 gap-y-0.5 text-fs-text">
                  <span className="text-fs-muted">{tx("开盘")}</span>
                  <span className="text-right font-mono text-fs-text">
                    {fmtPriceCompact(ch.open)}
                  </span>
                  <span className="text-fs-muted">{tx("最高")}</span>
                  <span
                    className="text-right font-mono"
                    style={{ color: candleColors.up }}
                  >
                    {fmtPriceCompact(ch.high)}
                  </span>
                  <span className="text-fs-muted">{tx("最低")}</span>
                  <span
                    className="text-right font-mono"
                    style={{ color: candleColors.down }}
                  >
                    {fmtPriceCompact(ch.low)}
                  </span>
                  <span className="text-fs-muted">{tx("收盘")}</span>
                  <span
                    className="text-right font-mono"
                    style={{ color: dColor }}
                  >
                    {fmtPriceCompact(ch.close)}
                  </span>
                  <span className="text-fs-muted">{tx("涨跌额")}</span>
                  <span
                    className="text-right font-mono"
                    style={{ color: dColor }}
                  >
                    {ch.open !== 0
                      ? `${delta >= 0 ? "+" : ""}${fmtPriceCompact(delta)}`
                      : "—"}
                  </span>
                  <span className="text-fs-muted">{tx("涨跌幅")}</span>
                  <span
                    className="text-right font-mono"
                    style={{ color: dColor }}
                  >
                    {ch.open !== 0
                      ? `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`
                      : "—"}
                  </span>
                  {payload?.volumeAvailable !== false ? <>
                    <span className="text-fs-muted">{tx("成交量")}</span>
                    <span className="text-right font-mono text-fs-secondary">{ch.volume == null || !Number.isFinite(ch.volume) ? "—" : fmtVolumeZh(ch.volume, locale)}</span>
                  </> : null}
                  {ch.layers?.map((ly) => (
                    <span key={ly.label} className="contents">
                      <span className="truncate text-fs-muted" style={{ color: ly.color }}>
                        {tx(ly.label)}
                      </span>
                      <span
                        className="text-right font-mono"
                        style={{ color: ly.color }}
                      >
                        {ly.value != null ? ly.value.toPrecision(4) : "—"}
                      </span>
                    </span>
                  ))}
                </div>
              );
            })()}
          </div>
        ) : null}
        {tool === "cursor" &&
        rangeStatsEnabled &&
        rangeEntries.length > 0
          ? rangeEntries.map((r, idx) => {
              void overlayLayoutTick;
              const chart = chartRef.current;
              if (!chart) return null;
              const px = computeRangeOverlayPx(chart, candles, r.i0, r.i1);
              if (!px) return null;
              return (
                <div
                  key={r.id}
                  className="pointer-events-none absolute left-0 right-0 z-[12]"
                  style={{
                    top: mainPaneClip?.top ?? 0,
                    height: mainPaneClip?.height ?? "100%",
                  }}
                >
                  <div
                    className="absolute top-0 bottom-0"
                    style={{
                      left: px.left,
                      width: px.width,
                      backgroundColor: `${r.color}28`,
                      borderLeft: `2px solid ${r.color}`,
                      borderRight: `2px solid ${r.color}`,
                    }}
                  />
                  <div
                    role="slider"
                    aria-label={tx("区间{v0}起点", { v0: idx + 1 })}
                    aria-orientation="horizontal"
                    aria-valuemin={0}
                    aria-valuemax={Math.max(0, candles.length - 1)}
                    aria-valuenow={r.i0}
                    title={tx("拖动调整区间起点")}
                    className="pointer-events-auto absolute top-0 bottom-0 z-[19] w-2.5 -translate-x-1/2 cursor-ew-resize touch-none hover:bg-white/10"
                    style={{ left: px.left }}
                    onPointerDown={attachRangeEdgeDrag(r.id, "left")}
                  />
                  <div
                    role="slider"
                    aria-label={tx("区间{v0}终点", { v0: idx + 1 })}
                    aria-orientation="horizontal"
                    aria-valuemin={0}
                    aria-valuemax={Math.max(0, candles.length - 1)}
                    aria-valuenow={r.i1}
                    title={tx("拖动调整区间终点")}
                    className="pointer-events-auto absolute top-0 bottom-0 z-[19] w-2.5 -translate-x-1/2 cursor-ew-resize touch-none hover:bg-white/10"
                    style={{ left: px.left + px.width }}
                    onPointerDown={attachRangeEdgeDrag(r.id, "right")}
                  />
                </div>
              );
            })
          : null}
        {tool === "cursor" && rangeStatsEnabled && rangeDragPx ? (
          <div
            className="pointer-events-none absolute left-0 right-0 z-[12]"
            style={{
              top: mainPaneClip?.top ?? 0,
              height: mainPaneClip?.height ?? "100%",
            }}
          >
            <div
              className="absolute top-0 bottom-0"
              style={{
                left: Math.min(rangeDragPx.x1, rangeDragPx.x2),
                width: Math.abs(rangeDragPx.x2 - rangeDragPx.x1),
                backgroundColor: `${rangeDragPx.draftColor}28`,
                borderLeft: `2px solid ${rangeDragPx.draftColor}`,
                borderRight: `2px solid ${rangeDragPx.draftColor}`,
              }}
            />
          </div>
        ) : null}
        {splitterY ? (
          <div
            role="separator"
            aria-orientation="horizontal"
            title={tx("上下拖动：调节主图与副图1高度（靠左青边）")}
            className="pointer-events-auto absolute left-0 right-0 z-[18] h-3 -translate-y-1/2 cursor-ns-resize touch-none border-l-4 border-fs-accent/55 hover:bg-fs-border/60"
            style={{ top: splitterY.sep01 }}
            onPointerDown={attachPaneSplitterDrag("01")}
          />
        ) : null}
      </div>

      {rangeStatsEnabled
        ? rangeEntries.map((r, idx) => (
            <KlineRangeStatsPanel
              key={r.id}
              stats={r.stats}
              layerStats={r.layerStats}
              title={rangePanelTitle(idx, tx)}
              accentColor={r.color}
              upColor={candleColors.up}
              downColor={candleColors.down}
              stackOffsetPx={idx * 28}
              onClose={() => removeRangeEntry(r.id)}
            />
          ))
        : null}

      <ChartTimeRangeBrush chart={chartApi} candles={candles} />
    </div>
  );
}
