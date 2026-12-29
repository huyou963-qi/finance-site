"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";
import type { EChartsType } from "echarts";
import ReactEChartsCore from "echarts-for-react/lib/core";
import { ChartCardFrame } from "@/components/chart/ChartCardFrame";
import {
  CollapsibleChartSidePanel,
  type SidePanelTabItem,
} from "@/components/chart/CollapsibleChartSidePanel";
import { MacroTimeRangeNavigator } from "@/components/MacroTimeRangeNavigator";
import { useTr } from "@/i18n/TextProvider";
import { chartGridClass } from "@/lib/chart/chartGridLayout";
import { macroEcharts } from "@/lib/chart/macroEcharts";
import { usrecSeriesToBands, type NberRecessionBand } from "@/lib/data/nberRecessionBands";
import { randomUUID } from "@/lib/randomId";
import {
  newStockChart,
  stockChartFrequencies,
  type StockChart,
  type StockChartBoard,
  type StockChartFrequency,
  type StockChartLayout,
  type StockChartMetric,
  type StockChartYears,
} from "@/lib/equity/stockData/chartConfig";
import {
  findSyncedCategoryIndex,
  stockCategoryAnchorIso,
} from "@/lib/equity/stockData/chartCrosshairSync";
import {
  stockChartOption,
  stockChartTitle,
  stockChartUnit,
  type StockChartDisplayOptions,
} from "@/lib/equity/stockData/chartOption";
import {
  canCacheStockChartPerSymbol,
  categoriesEqual,
  chartWithMetric,
  indexChartSeriesBySymbol,
  mergeCachedStockChartResult,
  type StockChartResult,
  type StockChartSeries,
} from "@/lib/equity/stockData/chartSeries";
import type { ColumnSpec } from "@/lib/equity/stockData/types";
import type { PickedStock } from "./StockPoolPanel";
import {
  STOCK_CHART_FREQUENCY_LABELS,
  StockChartSidePanel,
  type StockChartPropsSubTab,
  type StockChartSideTab,
} from "./StockChartSettings";

export type StockChartTimelineBounds = {
  min: string | null;
  max: string | null;
  from: string | null;
  to: string | null;
};

type Props = {
  board: StockChartBoard;
  stocks: readonly PickedStock[];
  tableColumns: readonly ColumnSpec[];
  editing: string | null;
  chartCaptureRef?: RefObject<HTMLDivElement | null>;
  showRecessionShading: boolean;
  pageSyncEnabled: boolean;
  remoteCrosshairTimeLabel: string | null;
  remoteCrosshairVersion: number;
  onLocalCrosshairTimeLabel: (timeLabel: string | null) => void;
  remoteVisibleRange: {
    startPct: number | null;
    endPct: number | null;
    fromLabel: string | null;
    toLabel: string | null;
  } | null;
  remoteVisibleRangeVersion: number;
  onLocalVisibleRange: (payload: {
    startPct: number;
    endPct: number;
    fromLabel: string | null;
    toLabel: string | null;
  }) => void;
  dateRangeOverride: { from: string; to: string; version: number } | null;
  onTimelineBoundsChange: (bounds: StockChartTimelineBounds) => void;
  mobileSheetOpen: boolean;
  onMobileSheetOpenChange: (open: boolean) => void;
  onEdit: (id: string | null) => void;
  onChange: (board: StockChartBoard) => void;
  onSample: () => void;
  onPickStocks: () => void;
  onPickIndicators: () => void;
};

const SIDE_MIN_PX = 260;
const SIDE_MAX_PX = 480;
const SIDE_DEFAULT_PX = 320;

type RegisteredStockChart = {
  id: string;
  chart: EChartsType;
  frequency: StockChartFrequency;
  categories: readonly string[];
};

function numericFromDataItem(raw: unknown): number | null {
  let v: unknown = raw;
  if (v != null && typeof v === "object" && !Array.isArray(v)) {
    v = (v as { value?: unknown }).value;
  }
  if (Array.isArray(v)) v = v[v.length - 1];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function anchorSeriesInfoAt(
  chart: EChartsType,
  dataIndex: number,
): { seriesIndex: number; hasFiniteValue: boolean } {
  const opt = chart.getOption() as
    | {
        series?: Array<{ name?: string; data?: unknown[] }>;
        legend?: Array<{ selected?: Record<string, boolean> }> | { selected?: Record<string, boolean> };
      }
    | undefined;
  const series = opt?.series;
  if (!Array.isArray(series) || series.length === 0) {
    return { seriesIndex: -1, hasFiniteValue: false };
  }
  const legendObj = Array.isArray(opt?.legend) ? opt.legend[0] : opt?.legend;
  const selected = legendObj?.selected;
  const isVisible = (name?: string) =>
    name && selected && Object.hasOwn(selected, name) ? selected[name] !== false : true;

  for (let i = 0; i < series.length; i++) {
    if (!isVisible(series[i]?.name)) continue;
    const d = series[i]?.data;
    if (!Array.isArray(d) || dataIndex < 0 || dataIndex >= d.length) continue;
    if (numericFromDataItem(d[dataIndex]) !== null) {
      return { seriesIndex: i, hasFiniteValue: true };
    }
  }
  for (let i = 0; i < series.length; i++) {
    const d = series[i]?.data;
    if (!Array.isArray(d) || dataIndex < 0 || dataIndex >= d.length) continue;
    if (numericFromDataItem(d[dataIndex]) !== null) {
      return { seriesIndex: i, hasFiniteValue: true };
    }
  }
  for (let i = 0; i < series.length; i++) {
    if (!isVisible(series[i]?.name)) continue;
    const d = series[i]?.data;
    if (Array.isArray(d) && dataIndex >= 0 && dataIndex < d.length) {
      return { seriesIndex: i, hasFiniteValue: false };
    }
  }
  const first = series[0]?.data;
  if (Array.isArray(first) && dataIndex >= 0 && dataIndex < first.length) {
    return { seriesIndex: 0, hasFiniteValue: false };
  }
  return { seriesIndex: -1, hasFiniteValue: false };
}

function dispatchCrosshairTip(chart: EChartsType, dataIndex: number) {
  if (chart.isDisposed() || dataIndex < 0) return;
  const { seriesIndex, hasFiniteValue } = anchorSeriesInfoAt(chart, dataIndex);
  try {
    if (hasFiniteValue && seriesIndex >= 0) {
      chart.dispatchAction(
        {
          type: "updateAxisPointer",
          currTrigger: "mousemove",
          seriesIndex,
          dataIndex,
          axesInfo: [{ axisDim: "x", axisIndex: 0, value: dataIndex }],
        },
        { silent: true },
      );
      return;
    }
    const px = chart.convertToPixel({ xAxisIndex: 0 }, dataIndex);
    const x = Array.isArray(px) ? px[0] : px;
    const h = chart.getHeight();
    if (typeof x === "number" && Number.isFinite(x) && h > 0) {
      let y = h * 0.45;
      for (const ratio of [0.45, 0.3, 0.6, 0.2, 0.75]) {
        const candidate = h * ratio;
        if (chart.containPixel({ gridIndex: 0 }, [x, candidate])) {
          y = candidate;
          break;
        }
      }
      chart.dispatchAction(
        {
          type: "updateAxisPointer",
          currTrigger: "mousemove",
          x,
          y,
          axesInfo: [{ axisDim: "x", axisIndex: 0, value: dataIndex }],
        },
        { silent: true },
      );
      return;
    }
    if (seriesIndex >= 0) {
      chart.dispatchAction({ type: "showTip", seriesIndex, dataIndex }, { silent: true });
    }
  } catch {
    /* 图表尚未完成布局时忽略 */
  }
}

function hideCrosshairTip(chart: EChartsType) {
  if (chart.isDisposed()) return;
  try {
    chart.dispatchAction({ type: "updateAxisPointer", currTrigger: "leave" }, { silent: true });
    chart.dispatchAction({ type: "hideTip" }, { silent: true });
  } catch {
    /* ignore */
  }
}

export function resolveStockChartLayout(board: StockChartBoard): StockChartLayout {
  if (board.layout) return board.layout;
  const n = board.charts.length;
  if (n <= 1) return 1;
  if (n === 2) return 2;
  if (n === 3) return 3;
  if (n === 4) return 4;
  if (n === 5) return 5;
  return 6;
}

function categoryToIsoDate(label: string): string | null {
  return stockCategoryAnchorIso(label);
}

function sliceResultByDateRange(
  result: StockChartResult,
  mode: StockChart["mode"],
  from: string | null,
  to: string | null,
): StockChartResult {
  if (mode !== "history" || (!from && !to)) return result;
  const keep: number[] = [];
  result.categories.forEach((cat, i) => {
    const iso = categoryToIsoDate(cat);
    if (!iso || ((!from || iso >= from) && (!to || iso <= to))) {
      keep.push(i);
    }
  });
  if (keep.length === 0 || keep.length === result.categories.length) return result;
  return {
    ...result,
    categories: keep.map((i) => result.categories[i]!),
    series: result.series.map((s) => ({ ...s, points: keep.map((i) => s.points[i]!) })),
  };
}

function dateRangeToPct(
  timeline: readonly string[],
  from: string | null,
  to: string | null,
): { start: number; end: number } | null {
  const n = timeline.length;
  if (n < 2 || (!from && !to)) return null;
  let startIdx = 0;
  if (from) {
    const found = timeline.findIndex((d) => d >= from);
    startIdx = found >= 0 ? found : n - 1;
  }
  let endIdx = n - 1;
  if (to) {
    let found = -1;
    for (let i = n - 1; i >= 0; i--) {
      if (timeline[i]! <= to) {
        found = i;
        break;
      }
    }
    endIdx = found >= 0 ? found : 0;
  }
  if (endIdx <= startIdx) {
    if (startIdx < n - 1) endIdx = startIdx + 1;
    else startIdx = Math.max(0, endIdx - 1);
  }
  return {
    start: (startIdx / (n - 1)) * 100,
    end: (endIdx / (n - 1)) * 100,
  };
}

function StockChartCard({
  index,
  chart,
  years,
  symbols,
  palette,
  display,
  visibleFrom,
  visibleTo,
  selected,
  onRegisterChart,
  onCategoriesLoaded,
  onSelect,
}: {
  index: number;
  chart: StockChart;
  years: StockChartYears;
  symbols: readonly string[];
  palette: readonly string[];
  display: StockChartDisplayOptions;
  visibleFrom: string | null;
  visibleTo: string | null;
  selected: boolean;
  onRegisterChart: (chartId: string, entry: RegisteredStockChart | null) => void;
  onCategoriesLoaded: (chartId: string, dates: string[]) => void;
  onSelect: () => void;
}) {
  const tr = useTr();
  const fallbackError = tr("图表取数失败，请稍后重试");
  const [snapshot, setSnapshot] = useState<{
    key: string;
    specKey: string;
    data?: StockChartResult;
    error?: string;
    pending?: boolean;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [chartReadyRev, setChartReadyRev] = useState(0);
  const chartInstanceRef = useRef<EChartsType | null>(null);
  const symbolCacheRef = useRef<{
    specKey: string;
    categories: string[];
    generatedAt: string;
    bySymbol: Map<string, StockChartSeries[]>;
  } | null>(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  // Local presentation/axis/title settings never rerun a market-data query.
  const effectiveYears = chart.years ?? years;
  const normalizedChart = useMemo(
    () => ({
      ...chart,
      title: undefined,
      colors: undefined,
      showLegend: undefined,
      legendPosition: undefined,
      yMin: undefined,
      yMax: undefined,
      yLog: undefined,
      showEndLabel: undefined,
      style: chart.mode === "history" ? ("line" as const) : ("bar" as const),
    }),
    [chart],
  );
  const specKey = useMemo(
    () => JSON.stringify({ years: effectiveYears, chart: normalizedChart }),
    [effectiveYears, normalizedChart],
  );
  const symbolsKey = symbols.join(",");
  const requestKey = `${specKey}\0${symbolsKey}`;
  const canIncremental = canCacheStockChartPerSymbol(chart);

  useEffect(() => {
    if (!symbols.length) return;
    const requestedSymbols = symbolsKey.split(",").filter(Boolean);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;

    const fetchChart = async (targetSymbols: string[]): Promise<{ ok: boolean; payload: StockChartResult & { error?: string } }> => {
      const response = await fetch("/api/equity/stock-data/charts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbols: targetSymbols, years: effectiveYears, chart: normalizedChart }),
        signal: controller.signal,
      });
      const payload = (await response.json()) as StockChartResult & { error?: string };
      return { ok: response.ok, payload };
    };

    if (canIncremental) {
      const cache = symbolCacheRef.current?.specKey === specKey ? symbolCacheRef.current : null;
      const missing = cache ? requestedSymbols.filter((s) => !cache.bySymbol.has(s)) : requestedSymbols;

      if (cache && missing.length === 0) {
        setSnapshot({
          key: requestKey,
          specKey,
          data: mergeCachedStockChartResult(cache.categories, cache.generatedAt, requestedSymbols, cache.bySymbol),
          pending: false,
        });
        return () => controller.abort();
      }

      if (cache && missing.length < requestedSymbols.length) {
        const cachedSymbols = requestedSymbols.filter((s) => cache.bySymbol.has(s));
        setSnapshot({
          key: requestKey,
          specKey,
          data: mergeCachedStockChartResult(cache.categories, cache.generatedAt, cachedSymbols, cache.bySymbol),
          pending: true,
        });
      }

      void (async () => {
        try {
          const { ok, payload } = await fetchChart(missing);
          if (controller.signal.aborted) return;
          if (!ok) {
            setSnapshot({ key: requestKey, specKey, error: payload.error || fallbackError, pending: false });
            return;
          }
          const existing = symbolCacheRef.current?.specKey === specKey ? symbolCacheRef.current : null;
          if (existing && categoriesEqual(existing.categories, payload.categories)) {
            for (const [sym, list] of indexChartSeriesBySymbol(missing, payload)) {
              existing.bySymbol.set(sym, list);
            }
            existing.generatedAt = payload.generatedAt;
            setSnapshot({
              key: requestKey,
              specKey,
              data: mergeCachedStockChartResult(existing.categories, existing.generatedAt, requestedSymbols, existing.bySymbol),
              pending: false,
            });
            return;
          }
          if (missing.length === requestedSymbols.length) {
            symbolCacheRef.current = {
              specKey,
              categories: payload.categories,
              generatedAt: payload.generatedAt,
              bySymbol: indexChartSeriesBySymbol(requestedSymbols, payload),
            };
            setSnapshot({ key: requestKey, specKey, data: payload, pending: false });
            return;
          }
          // Categories shifted (e.g., crossed a day/quarter boundary): refetch full symbol set cleanly.
          const full = await fetchChart(requestedSymbols);
          if (controller.signal.aborted) return;
          if (!full.ok) {
            setSnapshot({ key: requestKey, specKey, error: full.payload.error || fallbackError, pending: false });
            return;
          }
          symbolCacheRef.current = {
            specKey,
            categories: full.payload.categories,
            generatedAt: full.payload.generatedAt,
            bySymbol: indexChartSeriesBySymbol(requestedSymbols, full.payload),
          };
          setSnapshot({ key: requestKey, specKey, data: full.payload, pending: false });
        } catch {
          if (!controller.signal.aborted) setSnapshot({ key: requestKey, specKey, error: fallbackError, pending: false });
        }
      })();
      return () => controller.abort();
    }

    // Non-incremental charts (snapshot / day / rebase / index100): debounce rapid symbol toggles on an already-loaded card.
    const sameSpecLoaded = snapshotRef.current?.specKey === specKey && Boolean(snapshotRef.current?.data);
    const run = async () => {
      try {
        const { ok, payload } = await fetchChart(requestedSymbols);
        if (controller.signal.aborted) return;
        setSnapshot(
          ok
            ? { key: requestKey, specKey, data: payload, pending: false }
            : { key: requestKey, specKey, error: payload.error || fallbackError, pending: false },
        );
      } catch {
        if (!controller.signal.aborted) setSnapshot({ key: requestKey, specKey, error: fallbackError, pending: false });
      }
    };
    if (sameSpecLoaded) {
      timer = setTimeout(() => void run(), 150);
    } else {
      void run();
    }
    return () => {
      if (timer) clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- specKey/symbolsKey capture chart+years+symbols
  }, [requestKey, specKey, symbolsKey, symbols.length, canIncremental, attempt, fallbackError]);

  const current = snapshot?.key === requestKey ? snapshot : null;
  const rawResult = current?.data;
  const isUpdatingPartial = Boolean(current?.pending && rawResult);

  useEffect(() => {
    if (chart.mode !== "history" || !rawResult?.categories.length) {
      onCategoriesLoaded(chart.id, []);
      return;
    }
    const dates = rawResult.categories
      .map(categoryToIsoDate)
      .filter((d): d is string => d !== null);
    onCategoriesLoaded(chart.id, dates);
  }, [chart.id, chart.mode, rawResult, onCategoriesLoaded]);

  const result = useMemo(
    () => (rawResult ? sliceResultByDateRange(rawResult, chart.mode, visibleFrom, visibleTo) : undefined),
    [rawResult, chart.mode, visibleFrom, visibleTo],
  );

  const handleChartReady = useCallback((inst: EChartsType) => {
    chartInstanceRef.current = inst;
    setChartReadyRev((rev) => rev + 1);
  }, []);

  const title = stockChartTitle(chart, tr);
  const option = useMemo(
    () => (result ? stockChartOption(result, chart, palette, tr, true, display) : undefined),
    [result, chart, palette, tr, display],
  );
  const hasValues = result?.series.some((series) => series.points.some((point) => point.value !== null));
  const chartActive = Boolean(option && hasValues);

  useEffect(() => {
    if (!chartActive) {
      chartInstanceRef.current = null;
      onRegisterChart(chart.id, null);
      return;
    }
    const inst = chartInstanceRef.current;
    if (chart.mode === "history" && inst && !inst.isDisposed() && result?.categories.length) {
      onRegisterChart(chart.id, {
        id: chart.id,
        chart: inst,
        frequency: chart.frequency,
        categories: result.categories,
      });
    } else {
      onRegisterChart(chart.id, null);
    }
  }, [chartActive, chart.id, chart.mode, chart.frequency, result?.categories, chartReadyRev, onRegisterChart]);

  useEffect(() => {
    return () => {
      chartInstanceRef.current = null;
      onRegisterChart(chart.id, null);
    };
  }, [chart.id, onRegisterChart]);
  const primary = result?.series.filter(({ axis }) => axis === "left") ?? [];
  const unit = primary[0]?.unit;
  const granularity =
    chart.mode === "snapshot" ? tr("同期比较") : tr(STOCK_CHART_FREQUENCY_LABELS[chart.frequency]);
  const axisLabel = chart.secondary && unit && result?.series.find(({ axis }) => axis === "right")?.unit;
  const subtitle = `${granularity}${unit ? " · " + stockChartUnit(unit, tr) : ""}${axisLabel ? " / " + stockChartUnit(axisLabel, tr) : ""}`;
  const noBaseline =
    !!chart.rebase && !!result && !result.baseDate && result.series.some(({ indicatorId }) => indicatorId === "px.close");

  return (
    <ChartCardFrame
      title={title}
      subtitle={subtitle}
      badge={tr("图 {n}", { n: index + 1 })}
      badgeAriaLabel={tr("设置 {title}", { title })}
      selected={selected}
      onSelect={onSelect}
      className="h-[245px] md:h-full md:min-h-0"
      footer={
        noBaseline ? (
          <p className="shrink-0 px-2.5 pb-1 text-[10px] text-fs-muted">
            {tr("所选股票没有共同基期，股价按原值显示。")}
          </p>
        ) : null
      }
    >
      {option && hasValues ? (
        <div
          className={`h-full min-h-0 w-full transition-opacity ${isUpdatingPartial ? "opacity-80" : ""}`}
          role="img"
          aria-busy={isUpdatingPartial || undefined}
          aria-label={title + " · " + symbols.join("、")}
        >
          <ReactEChartsCore
            echarts={macroEcharts}
            option={option}
            style={{ width: "100%", height: "100%" }}
            notMerge
            onChartReady={handleChartReady}
          />
        </div>
      ) : (
        <div className="flex h-full min-h-0 flex-col items-center justify-center gap-2 px-3 text-center text-xs text-fs-muted">
          {!symbols.length
            ? tr("请选择要画图的股票")
            : current?.error
              ? tr(current.error)
              : result
                ? tr("所选范围内没有可绘制的数据")
                : tr("正在读取图表数据…")}
          {current?.error ? (
            <button
              type="button"
              className="min-h-8 rounded-md border border-fs-border bg-fs-bg px-2.5 text-xs text-fs-text hover:bg-fs-elevated"
              onClick={(e) => {
                e.stopPropagation();
                symbolCacheRef.current = null;
                setSnapshot(null);
                setAttempt((n) => n + 1);
              }}
            >
              {tr("重试")}
            </button>
          ) : null}
        </div>
      )}
    </ChartCardFrame>
  );
}

export default function StockChartsWorkspace({
  board,
  stocks,
  tableColumns,
  editing,
  chartCaptureRef,
  showRecessionShading,
  pageSyncEnabled,
  remoteCrosshairTimeLabel,
  remoteCrosshairVersion,
  onLocalCrosshairTimeLabel,
  remoteVisibleRange,
  remoteVisibleRangeVersion,
  onLocalVisibleRange,
  dateRangeOverride,
  onTimelineBoundsChange,
  mobileSheetOpen,
  onMobileSheetOpenChange,
  onEdit,
  onChange,
  onSample,
  onPickStocks,
  onPickIndicators,
}: Props) {
  const tr = useTr();
  const [sideOpen, setSideOpen] = useState(true);
  const [sideWidthPx, setSideWidthPx] = useState(SIDE_DEFAULT_PX);
  const [sideTab, setSideTab] = useState<StockChartSideTab>("settings");
  const [propsSubTab, setPropsSubTab] = useState<StockChartPropsSubTab>("single");
  const [indicatorAxis, setIndicatorAxis] = useState<"primary" | "secondary">("primary");
  const [selectedEmptySlot, setSelectedEmptySlot] = useState<number | null>(null);
  const [recessionBands, setRecessionBands] = useState<NberRecessionBand[]>([]);
  const [datesByChart, setDatesByChart] = useState<Record<string, string[]>>({});
  const [rangePct, setRangePct] = useState<{ start: number; end: number }>({ start: 0, end: 100 });

  const chartsMapRef = useRef<Map<string, RegisteredStockChart>>(new Map());
  const [registerRev, setRegisterRev] = useState(0);
  const syncingCrosshairRef = useRef(false);
  const activeSourceIdRef = useRef<string | null>(null);
  const pageSyncEnabledRef = useRef(pageSyncEnabled);
  const onLocalCrosshairRef = useRef(onLocalCrosshairTimeLabel);
  useEffect(() => {
    pageSyncEnabledRef.current = pageSyncEnabled;
  }, [pageSyncEnabled]);
  useEffect(() => {
    onLocalCrosshairRef.current = onLocalCrosshairTimeLabel;
  }, [onLocalCrosshairTimeLabel]);

  const handleRegisterChart = useCallback((chartId: string, entry: RegisteredStockChart | null) => {
    const map = chartsMapRef.current;
    const prev = map.get(chartId);
    if (!entry) {
      if (!prev) return;
      map.delete(chartId);
      setRegisterRev((rev) => rev + 1);
      return;
    }
    map.set(chartId, entry);
    if (!prev || prev.chart !== entry.chart) {
      setRegisterRev((rev) => rev + 1);
    }
  }, []);

  // 按时间（而非 ECharts connect 的原始下标）跨频率同步同页多图十字线与 tooltip
  useEffect(() => {
    const entries = [...chartsMapRef.current.values()].filter((e) => !e.chart.isDisposed());
    if (entries.length === 0) return;

    const cleanups: Array<() => void> = [];

    const hideSiblings = (sourceId: string) => {
      syncingCrosshairRef.current = true;
      try {
        for (const target of chartsMapRef.current.values()) {
          if (target.id === sourceId || target.chart.isDisposed()) continue;
          hideCrosshairTip(target.chart);
        }
      } finally {
        syncingCrosshairRef.current = false;
      }
    };

    for (const { id: chartId, chart: inst } of entries) {
      const onAxisPointer = (event: { axesInfo?: Array<{ axisDim?: string; value?: number }> }) => {
        if (syncingCrosshairRef.current) return;
        const source = chartsMapRef.current.get(chartId);
        if (!source || source.chart.isDisposed()) return;

        const xInfo = event.axesInfo?.find((a) => a.axisDim === "x") ?? event.axesInfo?.[0];
        const rawVal = xInfo?.value;
        const idx = typeof rawVal === "number" && Number.isFinite(rawVal) ? Math.round(rawVal) : -1;

        if (idx < 0 || idx >= source.categories.length) {
          if (activeSourceIdRef.current === chartId) {
            activeSourceIdRef.current = null;
            hideSiblings(chartId);
            if (pageSyncEnabledRef.current) onLocalCrosshairRef.current(null);
          }
          return;
        }

        activeSourceIdRef.current = chartId;
        const sourceLabel = source.categories[idx]!;
        syncingCrosshairRef.current = true;
        try {
          for (const target of chartsMapRef.current.values()) {
            if (target.id === chartId || target.chart.isDisposed()) continue;
            const targetIdx = findSyncedCategoryIndex(
              target.categories,
              target.frequency,
              sourceLabel,
              source.frequency,
            );
            if (targetIdx >= 0) {
              dispatchCrosshairTip(target.chart, targetIdx);
            } else {
              hideCrosshairTip(target.chart);
            }
          }
        } finally {
          syncingCrosshairRef.current = false;
        }

        if (pageSyncEnabledRef.current) {
          const anchorIso = stockCategoryAnchorIso(sourceLabel, source.frequency);
          if (anchorIso) onLocalCrosshairRef.current(anchorIso);
        }
      };

      const onGlobalOut = () => {
        if (syncingCrosshairRef.current || activeSourceIdRef.current !== chartId) return;
        activeSourceIdRef.current = null;
        hideSiblings(chartId);
        if (pageSyncEnabledRef.current) onLocalCrosshairRef.current(null);
      };

      inst.on("updateAxisPointer", onAxisPointer as never);
      const zr = inst.getZr();
      zr.on("globalout", onGlobalOut);
      cleanups.push(() => {
        if (!inst.isDisposed()) {
          inst.off("updateAxisPointer", onAxisPointer as never);
          inst.getZr().off("globalout", onGlobalOut);
        }
      });
    }

    return () => {
      cleanups.forEach((fn) => fn());
    };
  }, [registerRev]);

  useEffect(() => {
    if (!pageSyncEnabled || !remoteCrosshairVersion) return;
    syncingCrosshairRef.current = true;
    try {
      for (const target of chartsMapRef.current.values()) {
        if (target.chart.isDisposed()) continue;
        if (!remoteCrosshairTimeLabel) {
          hideCrosshairTip(target.chart);
          continue;
        }
        const idx = findSyncedCategoryIndex(
          target.categories,
          target.frequency,
          remoteCrosshairTimeLabel,
        );
        if (idx >= 0) {
          dispatchCrosshairTip(target.chart, idx);
        } else {
          hideCrosshairTip(target.chart);
        }
      }
    } finally {
      syncingCrosshairRef.current = false;
    }
  }, [pageSyncEnabled, remoteCrosshairTimeLabel, remoteCrosshairVersion, registerRev]);

  useEffect(() => {
    if (!showRecessionShading || recessionBands.length > 0) return;
    let cancelled = false;
    fetch("/api/data/macro?source=unified&series=fred:USREC")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { categories?: string[]; series?: Array<{ key?: string; data?: (number | null)[] }> } | null) => {
        if (cancelled || !data?.categories || !data.series?.length) return;
        const series = data.series.find((s) => s.key === "fred:USREC") ?? data.series[0];
        if (!series?.data) return;
        setRecessionBands(usrecSeriesToBands(data.categories, series.data));
      })
      .catch(() => {
        if (!cancelled) setRecessionBands([]);
      });
    return () => {
      cancelled = true;
    };
  }, [showRecessionShading, recessionBands.length]);

  const handleCategoriesLoaded = useCallback((chartId: string, dates: string[]) => {
    setDatesByChart((prev) => {
      const existing = prev[chartId];
      if (
        existing &&
        existing.length === dates.length &&
        existing[0] === dates[0] &&
        existing[existing.length - 1] === dates[dates.length - 1]
      ) {
        return prev;
      }
      return { ...prev, [chartId]: dates };
    });
  }, []);

  const effectiveLayout = resolveStockChartLayout(board);
  const visibleCharts = useMemo(
    () => board.charts.slice(0, effectiveLayout),
    [board.charts, effectiveLayout],
  );

  const timelineDates = useMemo(() => {
    const activeIds = new Set(visibleCharts.map((c) => c.id));
    const all = new Set<string>();
    for (const [id, dates] of Object.entries(datesByChart)) {
      if (!activeIds.has(id)) continue;
      for (const d of dates) all.add(d);
    }
    return [...all].sort();
  }, [visibleCharts, datesByChart]);

  const visibleBounds = useMemo<StockChartTimelineBounds>(() => {
    const n = timelineDates.length;
    if (n === 0) return { min: null, max: null, from: null, to: null };
    const startIdx = Math.max(0, Math.min(n - 1, Math.round((rangePct.start / 100) * (n - 1))));
    const endIdx = Math.max(startIdx, Math.min(n - 1, Math.round((rangePct.end / 100) * (n - 1))));
    return {
      min: timelineDates[0]!,
      max: timelineDates[n - 1]!,
      from: timelineDates[startIdx]!,
      to: timelineDates[endIdx]!,
    };
  }, [timelineDates, rangePct]);

  useEffect(() => {
    onTimelineBoundsChange(visibleBounds);
  }, [visibleBounds, onTimelineBoundsChange]);

  const handleRangePctChange = useCallback(
    (next: { start: number; end: number }) => {
      setRangePct(next);
      if (pageSyncEnabled && timelineDates.length > 1) {
        const n = timelineDates.length;
        const sIdx = Math.max(0, Math.min(n - 1, Math.round((next.start / 100) * (n - 1))));
        const eIdx = Math.max(sIdx, Math.min(n - 1, Math.round((next.end / 100) * (n - 1))));
        onLocalVisibleRange({
          startPct: next.start,
          endPct: next.end,
          fromLabel: timelineDates[sIdx] ?? null,
          toLabel: timelineDates[eIdx] ?? null,
        });
      }
    },
    [pageSyncEnabled, timelineDates, onLocalVisibleRange],
  );

  const lastOverrideRef = useRef(0);
  useEffect(() => {
    if (!dateRangeOverride || dateRangeOverride.version === lastOverrideRef.current) return;
    lastOverrideRef.current = dateRangeOverride.version;
    const next = dateRangeToPct(timelineDates, dateRangeOverride.from, dateRangeOverride.to);
    if (next) handleRangePctChange(next);
  }, [dateRangeOverride, timelineDates, handleRangePctChange]);

  const lastRemoteRangeRef = useRef(0);
  useEffect(() => {
    if (!pageSyncEnabled || !remoteVisibleRange || remoteVisibleRangeVersion === lastRemoteRangeRef.current) return;
    lastRemoteRangeRef.current = remoteVisibleRangeVersion;
    const fromIso = remoteVisibleRange.fromLabel
      ? (categoryToIsoDate(remoteVisibleRange.fromLabel) ?? remoteVisibleRange.fromLabel)
      : null;
    const toIso = remoteVisibleRange.toLabel
      ? (categoryToIsoDate(remoteVisibleRange.toLabel) ?? remoteVisibleRange.toLabel)
      : null;
    const byDate = dateRangeToPct(timelineDates, fromIso, toIso);
    if (byDate) {
      setRangePct(byDate);
    } else if (remoteVisibleRange.startPct != null && remoteVisibleRange.endPct != null) {
      setRangePct({ start: remoteVisibleRange.startPct, end: remoteVisibleRange.endPct });
    }
  }, [pageSyncEnabled, remoteVisibleRange, remoteVisibleRangeVersion, timelineDates]);

  const palette = useMemo(() => stocks.map((item) => item.symbol), [stocks]);
  const symbols = useMemo(
    () => (board.symbols ? palette.filter((symbol) => board.symbols!.includes(symbol)) : palette.slice(0, 3)),
    [board.symbols, palette],
  );

  const editingIndex = editing ? board.charts.findIndex((c) => c.id === editing) : -1;
  const activeSlotIndex =
    selectedEmptySlot != null && selectedEmptySlot < effectiveLayout
      ? selectedEmptySlot
      : editingIndex >= 0
        ? editingIndex
        : 0;
  const activeChart = board.charts[activeSlotIndex];

  const boardDisplay = useMemo<StockChartDisplayOptions>(
    () => ({
      showLegend: board.showLegend ?? true,
      legendPosition: board.legendPosition ?? "bottom",
      showEndLabel: board.showEndLabel ?? false,
      boardColors: board.colors,
      showRecessionShading,
      recessionBands,
    }),
    [board.showLegend, board.legendPosition, board.showEndLabel, board.colors, showRecessionShading, recessionBands],
  );

  const isTrimmed = rangePct.start > 0.1 || rangePct.end < 99.9;
  const visibleFrom = isTrimmed ? visibleBounds.from : null;
  const visibleTo = isTrimmed ? visibleBounds.to : null;

  const startResize = useCallback(
    (e: ReactMouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = sideWidthPx;
      const onMove = (ev: MouseEvent) => {
        const next = Math.min(SIDE_MAX_PX, Math.max(SIDE_MIN_PX, startW + (startX - ev.clientX)));
        setSideWidthPx(next);
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [sideWidthPx],
  );

  const handleSelectSlot = (slotIndex: number) => {
    const existing = board.charts[slotIndex];
    if (existing) {
      setSelectedEmptySlot(null);
      onEdit(existing.id);
    } else {
      setSelectedEmptySlot(slotIndex);
      onEdit(null);
    }
  };

  const handleAssignMetricToSlot = (
    slotIndex: number,
    metric: StockChartMetric,
    axis: "primary" | "secondary",
  ) => {
    const target = board.charts[slotIndex];
    if (!target) {
      const created = newStockChart(randomUUID().slice(0, 8), metric);
      onChange({ ...board, charts: [...board.charts, created] });
      setSelectedEmptySlot(null);
      onEdit(created.id);
      return;
    }
    if (axis === "secondary") {
      const sameSecondary =
        target.secondary?.indicatorId === metric.indicatorId &&
        (target.secondary?.transform ?? "none") === (metric.transform ?? "none");
      if (sameSecondary) {
        onChange({
          ...board,
          charts: board.charts.map((c) => (c.id === target.id ? { ...c, secondary: undefined } : c)),
        });
        return;
      }
      const samePrimary =
        target.primary.indicatorId === metric.indicatorId &&
        (target.primary.transform ?? "none") === (metric.transform ?? "none");
      if (samePrimary || !stockChartFrequencies(metric.indicatorId).includes(target.frequency)) return;
      onChange({
        ...board,
        charts: board.charts.map((c) => (c.id === target.id ? { ...c, secondary: metric } : c)),
      });
      return;
    }
    const updated = chartWithMetric(target, metric);
    onChange({
      ...board,
      charts: board.charts.map((c) => (c.id === target.id ? updated : c)),
    });
  };

  const handleMoveChart = (fromIndex: number, toIndex: number) => {
    if (fromIndex < 0 || toIndex < 0 || fromIndex >= board.charts.length || toIndex >= board.charts.length) return;
    const next = [...board.charts];
    const [moved] = next.splice(fromIndex, 1);
    if (!moved) return;
    next.splice(toIndex, 0, moved);
    onChange({ ...board, charts: next });
    onEdit(moved.id);
  };

  const removeChart = (id: string) => {
    const remaining = board.charts.filter((c) => c.id !== id);
    onChange({ ...board, charts: remaining });
    setSelectedEmptySlot(null);
    onEdit(remaining[0]?.id ?? null);
  };

  const handleSelectCard = (id: string, openDrawerOnMobile = false) => {
    setSelectedEmptySlot(null);
    onEdit(id);
    if (sideTab === "settings" && propsSubTab === "global") setPropsSubTab("single");
    if (openDrawerOnMobile) {
      setSideTab("settings");
      setPropsSubTab("single");
      onMobileSheetOpenChange(true);
    }
  };

  const handleSelectEmptySlot = (slotIndex: number) => {
    setSelectedEmptySlot(slotIndex);
    onEdit(null);
    setSideTab("indicators");
    setSideOpen(true);
    onMobileSheetOpenChange(true);
  };

  const openSideTab = (tab: StockChartSideTab) => {
    setSideTab(tab);
    setSideOpen(true);
  };

  const openIndicatorsForAxis = (axis: "primary" | "secondary") => {
    setIndicatorAxis(axis);
    setSideTab("indicators");
    setSideOpen(true);
  };

  const sideTabs: SidePanelTabItem<StockChartSideTab>[] = [
    {
      id: "settings",
      label: tr("图形设置"),
      railText: "图形设置" /* i18n-ignore: VerticalTabLabel 内部翻译 */,
      railTitle: tr("展开图形设置"),
    },
    {
      id: "indicators",
      label: tr("指标"),
      railText: "指标" /* i18n-ignore: VerticalTabLabel 内部翻译 */,
      railTitle: tr("展开指标"),
    },
    {
      id: "stocks",
      label: tr("股票"),
      railText: "股票" /* i18n-ignore: VerticalTabLabel 内部翻译 */,
      railTitle: tr("展开股票"),
    },
  ];

  const settingsSubHeader =
    sideTab === "settings" ? (
      <div className="flex min-w-0 gap-0.5 rounded-md border border-fs-border/90 bg-fs-elevated p-0.5">
        {(
          [
            { id: "global" as const, label: tr("全图设置") },
            { id: "single" as const, label: tr("单图设置") },
            { id: "axis" as const, label: tr("轴设置") },
          ] as const
        ).map(({ id, label }) => (
          <button
            key={id}
            type="button"
            onClick={() => setPropsSubTab(id)}
            className={`flex-1 rounded px-2 py-0.5 text-[11px] font-medium transition ${
              propsSubTab === id
                ? "bg-fs-accent-soft text-fs-accent-text ring-1 ring-fs-accent/25"
                : "text-fs-muted hover:text-fs-text"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    ) : null;

  const sidePanelContent = (
    <StockChartSidePanel
      sideTab={sideTab}
      propsSubTab={propsSubTab}
      board={board}
      effectiveLayout={effectiveLayout}
      tableColumns={tableColumns}
      stocks={stocks}
      symbols={symbols}
      palette={palette}
      activeSlotIndex={activeSlotIndex}
      activeChart={activeChart}
      indicatorAxis={indicatorAxis}
      onIndicatorAxisChange={setIndicatorAxis}
      onSelectSlot={handleSelectSlot}
      onMoveChart={handleMoveChart}
      onBoardChange={onChange}
      onAssignMetricToSlot={handleAssignMetricToSlot}
      onRemoveChart={removeChart}
      onOpenIndicators={openIndicatorsForAxis}
      onPickStocks={onPickStocks}
      onPickIndicators={onPickIndicators}
    />
  );

  return (
    <section
      aria-label={tr("股票图表工作区")}
      className="flex min-h-0 flex-1 flex-col bg-fs-bg text-fs-text md:overflow-hidden"
    >
      <div className="flex min-h-0 flex-1 flex-row items-stretch md:overflow-hidden">
        <div
          ref={chartCaptureRef}
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-1 overflow-y-auto bg-fs-bg/40 p-1.5 sm:p-2 md:overflow-hidden"
        >
          {board.charts.length === 0 ? (
            <div className="flex min-h-[260px] flex-1 flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-fs-border bg-fs-bg p-5 text-center">
              <p className="text-sm font-medium text-fs-text">{tr("用当前股票画图，或从半导体模板开始。")}</p>
              <button
                type="button"
                className="min-h-9 rounded-md border border-fs-border bg-fs-bg px-3 text-xs font-medium text-fs-text hover:bg-fs-elevated"
                onClick={onSample}
              >
                {tr("应用半导体四图模板")}
              </button>
            </div>
          ) : (
            <>
              <div className={`${chartGridClass(effectiveLayout)} md:overflow-hidden`}>
                {Array.from({ length: effectiveLayout }, (_, slotIndex) => {
                  const chart = board.charts[slotIndex];
                  if (!chart) {
                    return (
                      <ChartCardFrame
                        key={`empty-slot-${slotIndex}`}
                        title={tr("空槽位")}
                        badge={tr("图 {n}", { n: slotIndex + 1 })}
                        selected={activeSlotIndex === slotIndex}
                        onSelect={() => handleSelectEmptySlot(slotIndex)}
                        className="h-[245px] border-dashed md:h-full md:min-h-0"
                      >
                        <div className="flex h-full min-h-0 flex-col items-center justify-center gap-1 px-3 text-center text-xs text-fs-muted">
                          <span>{tr("此图暂无指标")}</span>
                          <span className="text-[11px] text-fs-accent-text">{tr("点击前往「指标」页分配")}</span>
                        </div>
                      </ChartCardFrame>
                    );
                  }
                  return (
                    <StockChartCard
                      key={chart.id}
                      index={slotIndex}
                      chart={chart}
                      years={board.years}
                      symbols={symbols}
                      palette={palette}
                      display={boardDisplay}
                      visibleFrom={visibleFrom}
                      visibleTo={visibleTo}
                      selected={activeSlotIndex === slotIndex}
                      onRegisterChart={handleRegisterChart}
                      onCategoriesLoaded={handleCategoriesLoaded}
                      onSelect={() => handleSelectCard(chart.id, true)}
                    />
                  );
                })}
              </div>
              {timelineDates.length > 1 ? (
                <MacroTimeRangeNavigator
                  categories={timelineDates}
                  rangePct={rangePct}
                  onRangePctChange={handleRangePctChange}
                />
              ) : null}
            </>
          )}
        </div>

        <CollapsibleChartSidePanel
          open={sideOpen}
          asideStyle={{ width: sideWidthPx }}
          onStartResize={startResize}
          onCollapse={() => setSideOpen(false)}
          onExpand={() => setSideOpen(true)}
          ariaLabel={tr("图表配置面板")}
          resizeTitle={tr("拖拽调节宽度")}
          collapseTitle={tr("折叠图表配置")}
          expandTitle={tr("展开图表配置")}
          tabs={sideTabs}
          activeTab={sideTab}
          onTabChange={setSideTab}
          onOpenTab={openSideTab}
          subHeader={settingsSubHeader}
        >
          {sidePanelContent}
        </CollapsibleChartSidePanel>
      </div>

      {/* 移动端：底部抽屉（与桌面端右侧栏完全同构） */}
      {mobileSheetOpen ? (
        <div
          className="fixed inset-0 z-[180] flex flex-col justify-end bg-black/30 md:hidden"
          role="presentation"
          onClick={() => onMobileSheetOpenChange(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={tr("图表配置面板")}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[78vh] flex-col rounded-t-2xl border-t border-fs-border bg-fs-bg shadow-xl"
          >
            <div className="mx-auto my-2 h-1 w-10 rounded-full bg-fs-border" aria-hidden="true" />
            <div className="flex shrink-0 flex-col gap-1.5 border-b border-fs-border px-3 pb-2">
              <div className="flex items-center gap-2">
                <div className="flex min-w-0 flex-1 gap-0.5 rounded-md border border-fs-border bg-fs-elevated p-0.5">
                  {sideTabs.map(({ id, label }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSideTab(id)}
                      className={`min-h-8 flex-1 rounded px-2 text-xs font-medium transition ${
                        sideTab === id
                          ? "bg-fs-accent-soft text-fs-accent-text ring-1 ring-fs-accent/25"
                          : "text-fs-muted"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => onMobileSheetOpenChange(false)}
                  className="min-h-8 shrink-0 rounded-md border border-fs-border px-2.5 text-xs font-medium text-fs-text"
                >
                  {tr("完成")}
                </button>
              </div>
              {settingsSubHeader}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">{sidePanelContent}</div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
