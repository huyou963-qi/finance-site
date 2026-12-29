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
  LineSeries,
  LineType,
  type CandlestickData,
  type ISeriesMarkersPluginApi,
  type LineData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { ChartTimeRangeBrush } from "@/components/chart/ChartTimeRangeBrush";
import { ChartEventMarkersToolbar } from "@/components/chart/ChartEventMarkersToolbar";
import {
  StockChartEmptyState,
  StockChartErrorState,
  StockChartLoadingState,
  StockChartSubPaneChrome,
} from "@/components/chart/StockChartSubPaneChrome";
import { compileIndicatorFormula, type IndicatorProgram } from "@/lib/chart/indicatorFormula";
import {
  FORMULA_PRESETS,
  formulaVolumes,
  loadSavedFormulas,
  saveFormulas,
  type FormulaIndicatorId,
  type FormulaPreset,
  type SavedFormula,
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
import { useKlinePayload, KLINE_INITIAL_LIMIT } from "@/hooks/useKlinePayload";
import { MarketDrawingToolbar } from "@/components/chart/MarketDrawingToolbar";
import { createDrawing, pointCount, updateDrawingPoint, type DrawingTool, type MarketDrawing } from "@/lib/chart/marketDrawings";
import { useChartLayers } from "@/hooks/useChartLayers";
import { useVisibleFeatures } from "@/hooks/useVisibleFeatures";
import { MARKET_ADVANCED_OVERLAYS_FEATURE_ID } from "@/lib/access/featureCatalog";
import {
  layerSeriesAxisTitle,
  resolveDerivedLayerPlacements,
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
  computeRangeOverlayPx,
  rangeBarIndexAtPixel,
  computeVisibleRangeExtrema,
} from "@/lib/chart/klineRangeStats";
import {
  pickDrawingAt,
  type DrawingHitTarget,
} from "@/lib/chart/drawingHitTest";
import { copyElementScreenshotToClipboard } from "@/lib/copyElementScreenshot";
import {
  klineDebugLog,
  logCandleSeriesReport,
} from "@/lib/data/klineDebug";
import {
  bollinger,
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
import {
  floorBarIndexForTime,
  resolveKlineRemoteVisibleRange,
} from "@/lib/pageSyncChannel";
import type { PriceAdjustmentMode } from "@/lib/equity/priceAdjustment";
import {
  barMsForInterval,
  isKlineDateInterval,
  isKlineInterval,
  type KlineInterval,
} from "@/lib/data/klineShared";
import { randomUUID } from "@/lib/randomId";
import { KLINE, SITE } from "@/lib/siteTheme";
import { useTr } from "@/i18n/TextProvider";
import { useLocale } from "next-intl";
import {
  buildMarketScreenshotMeta,
  type ScreenshotClassicSubPane,
} from "@/lib/chart/marketScreenshotMeta";
import {
  chartTimeFormatter,
  formatBarTimeLabel,
  fmtPriceCompact,
  fmtVolumeZh,
  horzTimeToUnixSec,
} from "@/lib/chart/stockChartFormat";
import {
  appendSubPaneSeries,
  applySubPaneToolbarScaleMargins,
  COLLAPSED_SUB_PANE_BAR_PX,
  emptySubPanes,
  SUB_PANE_TOOLBAR_PX,
  updateSubPaneSeriesData,
  writeToolbarTopCssVars,
  type SubPaneHandles,
  type SubPaneIndicatorParams,
  type SubPaneSlot,
} from "@/lib/chart/subPaneSeries";
import {
  buildRangeStatEntry,
  derivedToLayerRangeInputs,
  RANGE_PALETTE,
  rangePanelTitle,
  serializeRangeEntriesToWire,
  wireSpecsToRangeEntries,
  type RangeStatEntry,
} from "@/lib/chart/rangeStatWire";

/** 可见逻辑索引左缘小于等于该值时尝试加载更早 K 线（与柱数无关，略放大以减少漏触发） */
const LOGICAL_PREFETCH_EDGE = 240;

export type StockChartWorkspaceProps = {
  formulaIndicatorsPreview?: boolean;
  symbol: string;
  /** 可选标的中文/全称，用于截图顶部标题 */
  symbolName?: string;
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
const FORMULA_PANE_PREFS_KEY = "market-formula-pane-selection-v1";
const DEFAULT_SUB_PANES: Record<SubPaneSlot, SubPaneState> = {
  1: { visible: false, content: "volume" },
  2: { visible: false, content: "kdj" },
};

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

export type PersistedDrawing = MarketDrawing;

const EMPTY_VOLUMES: number[] = [];

const KLINE_CHART_TEXT_COLOR = KLINE.text;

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

type LayerSubPaneGeom = {
  top: number;
  height: number;
  left: number;
  right: number;
};

/** 独立叠加副图顶部为左上角标签预留的像素高度（通过 scaleMargins 留白，避免遮挡曲线） */
const LAYER_SUBPANE_LABEL_RESERVE_PX = 28;

function sameLayerPaneGeom(
  a: Record<number, LayerSubPaneGeom>,
  b: Record<number, LayerSubPaneGeom>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    const idx = Number(key);
    const va = a[idx];
    const vb = b[idx];
    if (!va || !vb) return false;
    if (
      Math.abs(va.top - vb.top) > 0.5 ||
      Math.abs(va.height - vb.height) > 0.5 ||
      Math.abs(va.left - vb.left) > 0.5 ||
      Math.abs(va.right - vb.right) > 0.5
    ) {
      return false;
    }
  }
  return true;
}

function readPriceScaleWidth(
  chart: IChartApi,
  priceScaleId: "left" | "right",
): number {
  try {
    return Math.max(0, chart.priceScale(priceScaleId).width());
  } catch {
    return 0;
  }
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

/** 与 lightweight-charts 内部 MIN_PANE_HEIGHT 一致 */
const MIN_PANE_PX = 30;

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
  symbolName,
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

  const {
    payload,
    payloadRef,
    loading,
    klineError,
    historyExhaustedRef,
    loadMoreHistoryRef,
  } = useKlinePayload({
    symbol,
    interval,
    source,
    priceAdjustment,
    onKlineLoadSuccess,
    onAttributionChange,
  });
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
  /** 副图叠加指标所在 pane 的像素位置（相对 chart 容器），用于将标签定位在副图左上角 */
  const [layerPaneGeom, setLayerPaneGeom] = useState<
    Record<number, LayerSubPaneGeom>
  >({});
  const rangeDragRef = useRef<{ start: number; cur: number } | null>(null);
  /** 多点画线草稿 + 十字跟随预览（虚线辅助） */
  const [plotDraft, setPlotDraft] = useState<DrawingDraftPreview | null>(null);
  const plotDraftRef = useRef(plotDraft); plotDraftRef.current = plotDraft;

  const pageSyncEnabledRef = useRef(false);
  const suppressVisibleRangeBroadcastRef = useRef(false);
  const suppressUnlockRaf1Ref = useRef<number | null>(null);
  const suppressUnlockRaf2Ref = useRef<number | null>(null);
  /** 远端目标早于已加载 K 线时暂存，待 loadMoreHistory 补足后再对齐，防止被压扁到最左端几天 */
  const pendingRemoteVisibleRangeRef = useRef<{
    from: number;
    to: number;
    attempts: number;
    lastLen: number;
  } | null>(null);
  const remotePrefetchTimerRef = useRef<number | null>(null);
  const suppressCrosshairBroadcastRef = useRef(false);
  const suppressRangeSpecsBroadcastRef = useRef(false);

  const beginSuppressVisibleRangeBroadcast = useCallback(() => {
    suppressVisibleRangeBroadcastRef.current = true;
    if (suppressUnlockRaf1Ref.current != null) {
      cancelAnimationFrame(suppressUnlockRaf1Ref.current);
      suppressUnlockRaf1Ref.current = null;
    }
    if (suppressUnlockRaf2Ref.current != null) {
      cancelAnimationFrame(suppressUnlockRaf2Ref.current);
      suppressUnlockRaf2Ref.current = null;
    }
  }, []);

  /** 等两帧 rAF 后再解锁：覆盖 lightweight-charts 异步 _drawImpl 及内部二次 lightUpdate */
  const scheduleUnsuppressVisibleRangeBroadcast = useCallback(() => {
    if (suppressUnlockRaf1Ref.current != null) {
      cancelAnimationFrame(suppressUnlockRaf1Ref.current);
      suppressUnlockRaf1Ref.current = null;
    }
    if (suppressUnlockRaf2Ref.current != null) {
      cancelAnimationFrame(suppressUnlockRaf2Ref.current);
      suppressUnlockRaf2Ref.current = null;
    }
    suppressUnlockRaf1Ref.current = requestAnimationFrame(() => {
      suppressUnlockRaf1Ref.current = null;
      suppressUnlockRaf2Ref.current = requestAnimationFrame(() => {
        suppressUnlockRaf2Ref.current = null;
        suppressVisibleRangeBroadcastRef.current = false;
      });
    });
  }, []);

  useEffect(() => {
    return () => {
      if (suppressUnlockRaf1Ref.current != null) {
        cancelAnimationFrame(suppressUnlockRaf1Ref.current);
        suppressUnlockRaf1Ref.current = null;
      }
      if (suppressUnlockRaf2Ref.current != null) {
        cancelAnimationFrame(suppressUnlockRaf2Ref.current);
        suppressUnlockRaf2Ref.current = null;
      }
      if (remotePrefetchTimerRef.current != null) {
        window.clearTimeout(remotePrefetchTimerRef.current);
        remotePrefetchTimerRef.current = null;
      }
    };
  }, []);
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
  useEffect(() => {
    pageSyncEnabledRef.current = Boolean(pageSyncEnabled);
    if (!pageSyncEnabled) {
      pendingRemoteVisibleRangeRef.current = null;
      if (remotePrefetchTimerRef.current != null) {
        window.clearTimeout(remotePrefetchTimerRef.current);
        remotePrefetchTimerRef.current = null;
      }
    }
  }, [pageSyncEnabled]);

  useEffect(() => {
    pendingRemoteVisibleRangeRef.current = null;
    if (remotePrefetchTimerRef.current != null) {
      window.clearTimeout(remotePrefetchTimerRef.current);
      remotePrefetchTimerRef.current = null;
    }
  }, [symbol, source, interval, priceAdjustment]);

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
    const ac = new AbortController();
    setTtmPeError(null);

    const load = async () => {
      // 优先 SEC（与个股研究页同口径）；失败再回退 FMP
      try {
        const r = await fetch(
          `/api/data/chart-fundamentals?symbol=${encodeURIComponent(symbol.trim())}&metrics=ttmPe`,
          { signal: ac.signal },
        );
        const j = (await r.json().catch(() => ({}))) as {
          error?: string;
          daily?: { ttmPe?: { time: number; value: number }[] };
        };
        if (r.ok && (j.daily?.ttmPe?.length ?? 0) > 0) {
          if (ac.signal.aborted) return;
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
        if (ac.signal.aborted) return;
        /* fall through to FMP */
      }

      try {
        const r = await fetch(
          `/api/data/ttm-pe?symbol=${encodeURIComponent(symbol.trim())}`,
          { signal: ac.signal },
        );
        const j = (await r.json().catch(() => ({}))) as {
          error?: string;
          ttmTimeline?: TtmEpsPoint[];
          quarterlyPe?: QuarterlyPePoint[];
        };
        if (!r.ok) throw new Error(j.error ?? `${r.status}`);
        if (ac.signal.aborted) return;
        setSecTtmPeDaily([]);
        setTtmEpsTimeline(j.ttmTimeline ?? []);
        setQuarterlyPe(j.quarterlyPe ?? []);
      } catch (e) {
        if (ac.signal.aborted) return;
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
      ac.abort();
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

  const candleIndexByTime = useMemo(() => {
    const map = new Map<Time, number>();
    for (let i = 0; i < candles.length; i += 1) {
      map.set(candles[i]!.time, i);
    }
    return map;
  }, [candles]);
  const candleIndexByTimeRef = useRef(candleIndexByTime);
  candleIndexByTimeRef.current = candleIndexByTime;

  const txRef = useRef(tx);
  txRef.current = tx;
  const defaultNoteLabel = tx("备注");
  const defaultNoteRef = useRef(defaultNoteLabel);
  defaultNoteRef.current = defaultNoteLabel;
  const collapsedPaneBarRef = useRef(collapsedPaneBar);
  collapsedPaneBarRef.current = collapsedPaneBar;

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

    beginSuppressVisibleRangeBroadcast();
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

    const pending = pendingRemoteVisibleRangeRef.current;
    let appliedRange = false;
    if (pending && pageSyncEnabledRef.current) {
      const sortedTimes = candles.map((c) => c.time as number);
      const decision = resolveKlineRemoteVisibleRange({
        sortedTimes,
        from: pending.from,
        to: pending.to,
        historyExhausted: historyExhaustedRef.current,
      });
      if (decision.action === "apply") {
        pendingRemoteVisibleRangeRef.current = null;
        try {
          chart.timeScale().setVisibleRange({
            from: decision.range.from as Time,
            to: decision.range.to as Time,
          });
          appliedRange = true;
        } catch {
          /* ignore */
        }
      } else if (decision.action === "need-history") {
        if (decision.range) {
          try {
            chart.timeScale().setVisibleRange({
              from: decision.range.from as Time,
              to: decision.range.to as Time,
            });
            appliedRange = true;
          } catch {
            /* ignore */
          }
        }
        const grew = sortedTimes.length > pending.lastLen;
        if (grew && pending.attempts < 8 && !historyExhaustedRef.current) {
          pendingRemoteVisibleRangeRef.current = {
            ...pending,
            attempts: pending.attempts + 1,
            lastLen: sortedTimes.length,
          };
          if (remotePrefetchTimerRef.current != null) {
            window.clearTimeout(remotePrefetchTimerRef.current);
          }
          remotePrefetchTimerRef.current = window.setTimeout(() => {
            remotePrefetchTimerRef.current = null;
            if (pendingRemoteVisibleRangeRef.current && pageSyncEnabledRef.current) {
              loadMoreHistoryRef.current();
            }
          }, 60);
        } else {
          pendingRemoteVisibleRangeRef.current = null;
        }
      } else {
        pendingRemoteVisibleRangeRef.current = null;
      }
    }

    if (!appliedRange && vr) {
      try {
        chart.timeScale().setVisibleRange({
          from: vr.from,
          to: vr.to,
        });
      } catch {
        /* ignore */
      }
    }
    scheduleUnsuppressVisibleRangeBroadcast();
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
    beginSuppressVisibleRangeBroadcast,
    scheduleUnsuppressVisibleRangeBroadcast,
    historyExhaustedRef,
    loadMoreHistoryRef,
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

    const leftScaleWidth = readPriceScaleWidth(chart, "left");
    const rightScaleWidth = readPriceScaleWidth(chart, "right");
    const nextLayerPaneGeom: Record<number, LayerSubPaneGeom> = {};
    const placedLayers = resolveDerivedLayerPlacements(
      derivedLayersRef.current,
      subPane1.visible,
      subPane2.visible,
    );
    for (const placed of placedLayers) {
      if (placed.paneIndex <= 0) continue;
      const pane = panes[placed.paneIndex];
      const paneEl = pane?.getHTMLElement();
      if (!pane || !paneEl) continue;
      const pr = paneEl.getBoundingClientRect();
      const paneHeight = pane.getHeight() || pr.height;
      nextLayerPaneGeom[placed.paneIndex] = {
        top: pr.top - ar.top,
        height: paneHeight,
        left: leftScaleWidth,
        right: rightScaleWidth,
      };
      if (placed.isDedicatedSubpane && paneHeight > 0) {
        const topMargin = Math.max(
          0.18,
          Math.min(0.45, LAYER_SUBPANE_LABEL_RESERVE_PX / paneHeight),
        );
        try {
          chart.priceScale(placed.priceScaleId, placed.paneIndex).applyOptions({
            scaleMargins: { top: topMargin, bottom: 0.08 },
          });
        } catch {
          /* scale may not exist yet */
        }
      }
    }
    setLayerPaneGeom((prev) =>
      sameLayerPaneGeom(prev, nextLayerPaneGeom) ? prev : nextLayerPaneGeom,
    );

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
    const bottomReserve = collapsedPaneBarRef.current ? COLLAPSED_SUB_PANE_BAR_PX : 0;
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
        locale: locale === "en" ? "en-US" : "zh-CN",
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
    const placedLayersSnapshot = resolveDerivedLayerPlacements(
      derivedLayersRef.current,
      subPane1.visible,
      subPane2.visible,
    );
    const layerPaneCount = placedLayersSnapshot.filter(
      (layer) => layer.isDedicatedSubpane,
    ).length;
    for (let i = 0; i < layerPaneCount; i++) {
      const pane = chart.addPane();
      pane.setStretchFactor(layerPaneCount > 2 ? 15 : 22);
    }
    for (const d of placedLayersSnapshot) {
      const formattedTitle = d.unit ? `${d.label} · ${txRef.current(d.unit)}` : d.label;
      const s = chart.addSeries(
        LineSeries,
        {
          color: d.color,
          lineWidth: d.lineWidth,
          priceLineVisible: false,
          lastValueVisible: true,
          title: layerSeriesAxisTitle(d.paneIndex, formattedTitle),
          ...(d.fixedRange ? { autoscaleInfoProvider: () => ({ priceRange: d.fixedRange! }) } : {}),
          ...(d.unit === "%" ? { priceFormat: { type: "percent" as const } } : {}),
          priceScaleId: d.priceScaleId,
          lineType:
            d.style === "step" ? LineType.WithSteps : LineType.Simple,
        },
        d.paneIndex,
      );
      if (d.points.length) s.setData(d.renderPoints ?? d.points);
      nativeHandlesRef.current.layerSeries.push({ id: d.layerId, api: s });
      if (d.priceScaleId !== "right" && d.priceScaleId !== "left") {
        try {
          chart.priceScale(d.priceScaleId, d.paneIndex).applyOptions({
            scaleMargins: { top: 0.08, bottom: 0.08 },
          });
        } catch {
          /* scale may not exist until series attached */
        }
      }
    }

    const viewKey = `${source}:${symbol}:${interval}:${priceAdjustment}`;
    const previousView = chartViewRef.current;
    beginSuppressVisibleRangeBroadcast();
    if (previousView?.key === viewKey && previousView.range) {
      chart.timeScale().setVisibleRange(previousView.range);
    } else {
      chart.timeScale().fitContent();
    }
    scheduleUnsuppressVisibleRangeBroadcast();

    const ro = new ResizeObserver(() => {
      const area = chartAreaRef.current;
      const cr = chartRef.current;
      if (!area || !cr) return;
      const w = area.clientWidth;
      const reserve = collapsedPaneBarRef.current ? COLLAPSED_SUB_PANE_BAR_PX : 0;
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
        const drawing = createDrawing(tcur, points, id, annotationTextRef.current.trim() || defaultNoteRef.current);
        drawingApiRef.current.setDrawings(ds => [...ds, drawing]);
        plotDraftRef.current = null; setPlotDraft(null);
        setSelectedDrawingId(id); setTool("cursor"); toolRef.current = "cursor";
      }
    };

    chart.subscribeClick(clickHandler);

    let crosshairRafId: number | null = null;
    let pendingCrosshairOhlcv: CrosshairOhlcv | null | undefined = undefined;
    const scheduleCrosshairOhlcv = (next: CrosshairOhlcv | null) => {
      pendingCrosshairOhlcv = next;
      if (crosshairRafId != null) return;
      crosshairRafId = window.requestAnimationFrame(() => {
        crosshairRafId = null;
        if (pendingCrosshairOhlcv !== undefined) {
          setCrosshairOhlcv(pendingCrosshairOhlcv);
          pendingCrosshairOhlcv = undefined;
        }
      });
    };

    const clearCrosshairState = () => {
      scheduleCrosshairOhlcv(null);
      if (plotDraftRef.current) {
        setPlotDraft((p) => (p ? { ...p, hover: null } : p));
      }
      if (
        pageSyncEnabledRef.current &&
        !suppressCrosshairBroadcastRef.current
      ) {
        onLocalCrosshairTimeRef.current?.(null);
      }
    };

    const crosshairHandler: Parameters<
      IChartApi["subscribeCrosshairMove"]
    >[0] = (param) => {
      const se = candleRef.current;
      if (!se || param.point === undefined) {
        clearCrosshairState();
        return;
      }
      const t = param.time;
      if (t === undefined) {
        clearCrosshairState();
        return;
      }
      const idx = candleIndexByTimeRef.current.get(t) ?? -1;
      const fromMap = param.seriesData.get(se) as CandlestickData | undefined;
      const bar: CandlestickData | undefined =
        fromMap && typeof fromMap.open === "number"
          ? fromMap
          : idx >= 0
            ? candlesRef.current[idx]
            : undefined;
      if (!bar || typeof bar.open !== "number") {
        clearCrosshairState();
        return;
      }
      const vol = idx >= 0 ? (volumesRef.current[idx] ?? null) : null;
      scheduleCrosshairOhlcv({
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
      if (plotDraftRef.current) {
        const pt = param.point;
        const paneIndex = param.paneIndex ?? 0;
        const ph = chartRef.current?.panes()[0]?.getHeight() ?? null;
        if (!pt || paneIndex !== 0 || (ph !== null && (pt.y < 0 || pt.y > ph))) {
          setPlotDraft((prev) => (prev ? { ...prev, hover: null } : prev));
        } else {
          const hover = drawingPointAtPixel(chart, se, pt.x, pt.y, magnetRef.current);
          setPlotDraft((prev) => (prev ? { ...prev, hover } : prev));
        }
      }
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
      // 用户本地拖动/缩放优先，取消尚未完成的远端追补对齐
      pendingRemoteVisibleRangeRef.current = null;
      if (fromSec < toSec) {
        onLocalVisibleTimeRangeRef.current?.(fromSec, toSec);
      }
    };
    let overlayTickRafId: number | null = null;
    const logicalRangeHandler = () => {
      schedulePrefetchOlderBars();
      if (overlayTickRafId != null) return;
      overlayTickRafId = window.requestAnimationFrame(() => {
        overlayTickRafId = null;
        setOverlayLayoutTick((t) => t + 1);
      });
    };
    chart.timeScale().subscribeVisibleTimeRangeChange(visibleTimeRangeHandler);
    chart.timeScale().subscribeVisibleLogicalRangeChange(logicalRangeHandler);
    queueMicrotask(() => schedulePrefetchOlderBars());

    return () => {
      chartViewRef.current = { key: viewKey, range: chart.timeScale().getVisibleRange() };
      editingCleanup.current?.();
      if (prefetchOlderTimer != null) window.clearTimeout(prefetchOlderTimer);
      if (crosshairRafId != null) {
        cancelAnimationFrame(crosshairRafId);
        crosshairRafId = null;
      }
      if (overlayTickRafId != null) {
        cancelAnimationFrame(overlayTickRafId);
        overlayTickRafId = null;
      }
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
  }, [loading, symbol, source, locale, overlayStructKey, layersStructKey, subParams, program1, program2, preset1, preset2, unsupported1, unsupported2, subPane1.visible, subPane1.content, subPane2.visible, subPane2.content, interval, priceAdjustment, schedulePaneLayoutMetrics, payload?.pricePrecision, payload?.observationOnly, historyExhaustedRef, loadMoreHistoryRef, payloadRef, beginSuppressVisibleRangeBroadcast, scheduleUnsuppressVisibleRangeBroadcast]);

  useEffect(() => {
    const area = chartAreaRef.current;
    const cr = chartRef.current;
    if (!area || !cr) return;
    const w = area.clientWidth;
    const reserve = collapsedPaneBar ? COLLAPSED_SUB_PANE_BAR_PX : 0;
    const h = Math.max(180, area.clientHeight - reserve);
    cr.resize(w, h);
    setOverlaySize({ w, h });
    schedulePaneLayoutMetrics();
  }, [collapsedPaneBar, schedulePaneLayoutMetrics]);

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
    let markerFetchAbort: AbortController | null = null;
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
      const ac = new AbortController();
      markerFetchAbort = ac;
      void fetch(`/api/events/chart-markers?${qs}`, { signal: ac.signal })
        .then((r) => r.json())
        .then((j: { markers?: ChartEventMarker[]; error?: string }) => {
          if (!ac.signal.aborted) renderMarkers(j.markers ?? []);
        })
        .catch(() => {
          if (!ac.signal.aborted) renderMarkers([]);
        });
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      markerFetchAbort?.abort();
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
    const sortedTimes = candlesRef.current.map((c) => c.time as number);
    const decision = resolveKlineRemoteVisibleRange({
      sortedTimes,
      from: remoteVisibleTimeRange.from,
      to: remoteVisibleTimeRange.to,
      historyExhausted: historyExhaustedRef.current,
    });
    if (decision.action === "ignore") {
      pendingRemoteVisibleRangeRef.current = null;
      return;
    }
    if (decision.action === "need-history") {
      pendingRemoteVisibleRangeRef.current = {
        from: remoteVisibleTimeRange.from,
        to: remoteVisibleTimeRange.to,
        attempts: 1,
        lastLen: sortedTimes.length,
      };
      if (decision.range) {
        beginSuppressVisibleRangeBroadcast();
        try {
          chart.timeScale().setVisibleRange({
            from: decision.range.from as Time,
            to: decision.range.to as Time,
          });
        } catch {
          /* 库会按已有数据钳制 */
        }
        scheduleUnsuppressVisibleRangeBroadcast();
      }
      loadMoreHistoryRef.current();
      return;
    }

    pendingRemoteVisibleRangeRef.current = null;
    beginSuppressVisibleRangeBroadcast();
    try {
      chart.timeScale().setVisibleRange({
        from: decision.range.from as Time,
        to: decision.range.to as Time,
      });
    } catch {
      /* 库会按已有数据钳制 */
    }
    scheduleUnsuppressVisibleRangeBroadcast();
  }, [
    remoteVisibleTimeRange,
    remoteVisibleTimeRangeVersion,
    loading,
    symbol,
    pageSyncEnabled,
    beginSuppressVisibleRangeBroadcast,
    scheduleUnsuppressVisibleRangeBroadcast,
    historyExhaustedRef,
    loadMoreHistoryRef,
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
      const cssWidth = Math.max(1, Math.round(el.getBoundingClientRect().width));
      const placedLayers = resolveDerivedLayerPlacements(
        layersApi.derived,
        subPane1.visible,
        subPane2.visible,
      );
      const lastTime = candles.at(-1)?.time;
      const lastIndex =
        lastTime == null
          ? null
          : chartRef.current?.timeScale().timeToIndex(lastTime);
      const classicSubPanes: ScreenshotClassicSubPane[] = [];
      for (const slot of [1, 2] as const) {
        const pane = slot === 1 ? subPane1 : subPane2;
        const geom = slot === 1 ? subPaneToolbarGeom.slot1 : subPaneToolbarGeom.slot2;
        if (!pane.visible || !geom) continue;
        const classic = CLASSIC_INDICATORS.find((item) => item.id === pane.content);
        const preset = FORMULA_PRESETS.find((item) => item.id === pane.content);
        const label = classic
          ? tx(classic.name)
          : preset?.name ?? savedFormulas.find((item) => item.id === pane.content)?.name ?? tx("指标");
        const params = preset
          ? presetParameters(preset, presetSettings[preset.id])
          : (pane.content === "kdj" || pane.content === "macd" || pane.content === "rsi") &&
              classic &&
              "parameters" in classic
            ? classic.parameters.map((parameter) => ({
                ...parameter,
                value:
                  (indicators[pane.content as "kdj" | "macd" | "rsi"] as Readonly<Record<string, number>>)[
                    parameter.key
                  ] ?? parameter.initial,
              }))
            : [];
        const title = params.length
          ? `${label}(${params.map((p) => p.value).join(", ")})`
          : label;
        const handles = nativeHandlesRef.current.subPaneSeries[slot];
        const items: { label: string; value?: string; color: string }[] = [];
        if (handles?.content === pane.content) {
          for (const series of handles.series) {
            const options = series.options();
            if (!options.title) continue;
            const point = lastIndex == null ? null : series.dataByIndex(lastIndex);
            const value =
              point &&
              "value" in point &&
              typeof point.value === "number" &&
              Number.isFinite(point.value)
                ? series.priceFormatter().format(point.value)
                : undefined;
            const color =
              point && "color" in point && typeof point.color === "string"
                ? point.color
                : typeof options.color === "string"
                  ? options.color
                  : "#64748b";
            items.push({ label: tx(options.title), value, color });
          }
        }
        classicSubPanes.push({ top: geom.top, title, items });
      }
      const screenshotMeta = buildMarketScreenshotMeta({
        symbol,
        symbolName,
        interval,
        cssWidth,
        tx,
        indicators: {
          bollOn: indicators.bollOn,
          boll: indicators.boll,
          maOn: indicators.maOn,
          maPeriods: indicators.maPeriods,
          candleCount: candles.length,
        },
        placedLayers,
        layerPaneGeom,
        subPaneToolbarPx: SUB_PANE_TOOLBAR_PX,
        classicSubPanes,
      });
      await copyElementScreenshotToClipboard(el, {
        backgroundColor: "#ffffff",
        ...screenshotMeta,
      });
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
  }, [
    candles,
    indicators,
    interval,
    layerPaneGeom,
    layersApi.derived,
    presetSettings,
    savedFormulas,
    screenshotBusy,
    subPane1,
    subPane2,
    subPaneToolbarGeom,
    symbol,
    symbolName,
    tx,
  ]);

  useEffect(() => {
    return () => {
      if (screenshotHintTimerRef.current != null) {
        window.clearTimeout(screenshotHintTimerRef.current);
      }
    };
  }, []);

  if (!symbol.trim()) {
    return <StockChartEmptyState fillHeight={fillHeight} />;
  }

  if (klineError) {
    return <StockChartErrorState fillHeight={fillHeight} klineError={klineError} />;
  }

  if (loading || !payload) {
    return <StockChartLoadingState fillHeight={fillHeight} />;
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
        {(() => {
          const placed = resolveDerivedLayerPlacements(
            layersApi.derived,
            subPane1.visible,
            subPane2.visible,
          );
          const mainPaneLayers = placed.filter((d) => d.paneIndex === 0);
          const subPaneGroups = new Map<
            number,
            { isDedicatedSubpane: boolean; layers: typeof placed }
          >();
          for (const item of placed) {
            if (item.paneIndex <= 0) continue;
            const existing = subPaneGroups.get(item.paneIndex);
            if (existing) {
              existing.layers.push(item);
            } else {
              subPaneGroups.set(item.paneIndex, {
                isDedicatedSubpane: item.isDedicatedSubpane,
                layers: [item],
              });
            }
          }
          return (
            <>
              {mainPaneLayers.length > 0 ? (
                <div className="pointer-events-none absolute left-2 top-2 z-[18] flex max-w-[min(70%,20rem)] flex-col gap-0.5 rounded border border-fs-border/60 bg-white/85 px-2 py-1 text-[10px] shadow-sm backdrop-blur-[1px]">
                  {mainPaneLayers.map((d) => (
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
              {Array.from(subPaneGroups.entries()).map(([paneIndex, group]) => {
                const geom = layerPaneGeom[paneIndex];
                if (!geom) return null;
                const topOffset = group.isDedicatedSubpane
                  ? 6
                  : SUB_PANE_TOOLBAR_PX + 4;
                return (
                  <div
                    key={paneIndex}
                    className="pointer-events-none absolute z-[18] flex flex-col items-start gap-1"
                    style={{
                      top: geom.top + topOffset,
                      left: geom.left + 8,
                      right: geom.right + 8,
                    }}
                  >
                    {group.layers.map((d) => {
                      const labelText = d.unit
                        ? `${tx(d.label)} · ${tx(d.unit)}`
                        : tx(d.label);
                      const displayValue =
                        crosshairOhlcv?.time != null
                          ? (valueAtTime(d.points, crosshairOhlcv.time) ?? d.lastValue)
                          : d.lastValue;
                      return (
                        <div
                          key={d.layerId}
                          className="inline-flex max-w-full items-center gap-1.5 rounded border border-fs-border/60 bg-white/85 px-2 py-0.5 text-[11px] leading-tight shadow-sm backdrop-blur-[1px]"
                          title={labelText}
                        >
                          <span
                            className="inline-block h-2 w-2 shrink-0 rounded-full"
                            style={{ background: d.color }}
                          />
                          <span className="min-w-0 truncate text-fs-secondary">
                            {labelText}
                          </span>
                          {displayValue != null ? (
                            <span className="shrink-0 font-mono text-fs-text">
                              {d.unit === "%"
                                ? `${displayValue.toFixed(2)}%`
                                : displayValue.toPrecision(4)}
                            </span>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </>
          );
        })()}
        <StockChartSubPaneChrome
          slotPanes={slotPanes}
          slotUnavailable={slotUnavailable}
          subPaneToolbarGeom={subPaneToolbarGeom}
          splitterY={splitterY}
          collapsedPaneBar={collapsedPaneBar}
          formulaDialogSlot={formulaDialogSlot}
          paneSettingsSlot={paneSettingsSlot}
          libraryIndicators={libraryIndicators}
          allowFormulas={allowFormulas}
          savedFormulas={savedFormulas}
          candles={candles}
          volumes={actualVolumes}
          crosshairTime={crosshairOhlcv?.time ?? candles.at(-1)?.time}
          chart={chartRef.current}
          subPaneSeries={nativeHandlesRef.current.subPaneSeries}
          ttmPeError={ttmPeError}
          indicatorName={indicatorName}
          indicatorParameters={indicatorParameters}
          indicatorUnavailable={indicatorUnavailable}
          onChangeSubPane={changeSubPane}
          onOpenFormulaDialog={setFormulaDialogSlot}
          onOpenPaneSettings={setPaneSettingsSlot}
          onApplyIndicator={applyIndicator}
          onSaveFormula={storeFormula}
          onRemoveFormula={removeFormula}
          onSavePaneParameters={savePaneParameters}
          onAttachPaneSplitterDrag={attachPaneSplitterDrag}
        />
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
