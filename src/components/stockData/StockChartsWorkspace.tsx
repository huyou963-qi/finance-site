"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import type { EChartsType } from "echarts";
import ReactEChartsCore from "echarts-for-react/lib/core";
import { ChartCardFrame } from "@/components/chart/ChartCardFrame";
import {
  CollapsibleChartSidePanel,
  type SidePanelTabItem,
} from "@/components/chart/CollapsibleChartSidePanel";
import { useTr } from "@/i18n/TextProvider";
import { chartGridClass } from "@/lib/chart/chartGridLayout";
import { macroEcharts } from "@/lib/chart/macroEcharts";
import { randomUUID } from "@/lib/randomId";
import {
  MAX_STOCK_CHARTS,
  newStockChart,
  type StockChart,
  type StockChartBoard,
  type StockChartLayout,
  type StockChartMetric,
  type StockChartYears,
} from "@/lib/equity/stockData/chartConfig";
import {
  stockChartOption,
  stockChartTitle,
  stockChartUnit,
  type StockChartDisplayOptions,
} from "@/lib/equity/stockData/chartOption";
import type { StockChartResult } from "@/lib/equity/stockData/chartSeries";
import type { ColumnSpec } from "@/lib/equity/stockData/types";
import type { PickedStock } from "./StockPoolPanel";
import {
  STOCK_CHART_FREQUENCY_LABELS,
  StockChartSidePanel,
  type StockChartPropsSubTab,
  type StockChartSideTab,
} from "./StockChartSettings";

type Props = {
  board: StockChartBoard;
  stocks: readonly PickedStock[];
  tableColumns: readonly ColumnSpec[];
  editing: string | null;
  linkCrosshair: boolean;
  onLinkCrosshairChange: (next: boolean) => void;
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
const LINK_GROUP = "stock-data-charts-sync";

export function resolveStockChartLayout(board: StockChartBoard): StockChartLayout {
  if (board.layout) return board.layout;
  const n = board.charts.length;
  if (n <= 1) return 1;
  if (n === 2) return 2;
  if (n <= 4) return 4;
  return 6;
}

function StockChartCard({
  index,
  chart,
  years,
  symbols,
  palette,
  display,
  selected,
  linkCrosshair,
  onSelect,
}: {
  index: number;
  chart: StockChart;
  years: StockChartYears;
  symbols: readonly string[];
  palette: readonly string[];
  display: StockChartDisplayOptions;
  selected: boolean;
  linkCrosshair: boolean;
  onSelect: () => void;
}) {
  const tr = useTr();
  const fallbackError = tr("图表取数失败，请稍后重试");
  const [snapshot, setSnapshot] = useState<{ key: string; data?: StockChartResult; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const chartInstanceRef = useRef<EChartsType | null>(null);

  // Chart styling & legend layout are local concerns and never rerun a market-data query.
  const request = JSON.stringify({
    symbols,
    years: chart.years ?? years,
    chart: {
      ...chart,
      colors: undefined,
      showLegend: undefined,
      legendPosition: undefined,
      style: chart.mode === "history" ? "line" : "bar",
    },
  });

  useEffect(() => {
    if (!symbols.length) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/equity/stock-data/charts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: request,
          signal: controller.signal,
        });
        const payload = await response.json();
        if (controller.signal.aborted) return;
        setSnapshot(
          response.ok ? { key: request, data: payload } : { key: request, error: payload.error || fallbackError },
        );
      } catch {
        if (!controller.signal.aborted) setSnapshot({ key: request, error: fallbackError });
      }
    })();
    return () => controller.abort();
  }, [request, symbols.length, attempt, fallbackError]);

  useEffect(() => {
    const inst = chartInstanceRef.current;
    if (!inst || inst.isDisposed()) return;
    inst.group = linkCrosshair ? LINK_GROUP : "";
  }, [linkCrosshair]);

  const handleChartReady = useCallback(
    (inst: EChartsType) => {
      chartInstanceRef.current = inst;
      inst.group = linkCrosshair ? LINK_GROUP : "";
    },
    [linkCrosshair],
  );

  const current = snapshot?.key === request ? snapshot : null;
  const result = current?.data;
  const title = stockChartTitle(chart, tr);
  const option = useMemo(
    () => (result ? stockChartOption(result, chart, palette, tr, true, display) : undefined),
    [result, chart, palette, tr, display],
  );
  const hasValues = result?.series.some((series) => series.points.some((point) => point.value !== null));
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
        <div className="h-full min-h-0 w-full" role="img" aria-label={title + " · " + symbols.join("、")}>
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
  linkCrosshair,
  onLinkCrosshairChange,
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

  const palette = useMemo(() => stocks.map((item) => item.symbol), [stocks]);
  const symbols = useMemo(
    () => (board.symbols ? palette.filter((symbol) => board.symbols!.includes(symbol)) : palette.slice(0, 3)),
    [board.symbols, palette],
  );
  const effectiveLayout = resolveStockChartLayout(board);
  const activeChart = useMemo(
    () => board.charts.find((c) => c.id === editing) ?? board.charts[0],
    [board.charts, editing],
  );
  const boardDisplay = useMemo<StockChartDisplayOptions>(
    () => ({ showLegend: board.showLegend ?? true, legendPosition: board.legendPosition ?? "bottom" }),
    [board.showLegend, board.legendPosition],
  );

  useEffect(() => {
    if (linkCrosshair) {
      macroEcharts.connect(LINK_GROUP);
    } else {
      macroEcharts.disconnect(LINK_GROUP);
    }
    return () => {
      macroEcharts.disconnect(LINK_GROUP);
    };
  }, [linkCrosshair]);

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

  const addChartWithMetric = (metric: StockChartMetric = { indicatorId: "px.close" }) => {
    if (board.charts.length >= MAX_STOCK_CHARTS) return;
    const chart = newStockChart(randomUUID().slice(0, 8), metric);
    onChange({ ...board, charts: [...board.charts, chart] });
    onEdit(chart.id);
    setSideTab("settings");
    setPropsSubTab("single");
    setSideOpen(true);
  };

  const removeChart = (id: string) => {
    const remaining = board.charts.filter((c) => c.id !== id);
    onChange({ ...board, charts: remaining });
    onEdit(remaining[0]?.id ?? null);
  };

  const handleSelectCard = (id: string, openDrawerOnMobile = false) => {
    onEdit(id);
    if (sideTab === "settings") setPropsSubTab("single");
    if (openDrawerOnMobile) {
      setSideTab("settings");
      setPropsSubTab("single");
      onMobileSheetOpenChange(true);
    }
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
      linkCrosshair={linkCrosshair}
      onLinkCrosshairChange={onLinkCrosshairChange}
      tableColumns={tableColumns}
      stocks={stocks}
      symbols={symbols}
      palette={palette}
      activeChart={activeChart}
      indicatorAxis={indicatorAxis}
      onIndicatorAxisChange={setIndicatorAxis}
      onSelectChart={(id) => onEdit(id)}
      onBoardChange={onChange}
      onAddChartWithMetric={addChartWithMetric}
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
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-fs-bg/40 p-1.5 sm:p-2 md:overflow-hidden">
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
            <div className={`${chartGridClass(effectiveLayout)} md:overflow-hidden`}>
              {board.charts.map((chart, index) => (
                <StockChartCard
                  key={chart.id}
                  index={index}
                  chart={chart}
                  years={board.years}
                  symbols={symbols}
                  palette={palette}
                  display={boardDisplay}
                  selected={activeChart?.id === chart.id}
                  linkCrosshair={linkCrosshair}
                  onSelect={() => handleSelectCard(chart.id, true)}
                />
              ))}
            </div>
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
