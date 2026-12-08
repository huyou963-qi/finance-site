"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import type { EChartsType } from "echarts";
import ReactEChartsCore from "echarts-for-react/lib/core";
import { VerticalTabLabel } from "@/components/macro/VerticalTabLabel";
import { useTr } from "@/i18n/TextProvider";
import { macroEcharts } from "@/lib/chart/macroEcharts";
import { randomUUID } from "@/lib/randomId";
import {
  MAX_STOCK_CHARTS,
  newStockChart,
  STOCK_CHART_LAYOUTS,
  STOCK_CHART_YEARS,
  type StockChart,
  type StockChartBoard,
  type StockChartLayout,
  type StockChartYears,
} from "@/lib/equity/stockData/chartConfig";
import {
  stockChartOption,
  stockChartTitle,
  stockChartUnit,
  type StockChartDisplayOptions,
} from "@/lib/equity/stockData/chartOption";
import type { StockChartResult } from "@/lib/equity/stockData/chartSeries";
import type { PickedStock } from "./StockPoolPanel";
import {
  STOCK_CHART_FREQUENCY_LABELS,
  StockChartSidePanel,
  type StockChartPropsSubTab,
  type StockChartSideTab,
} from "./StockChartSettings";

type Props = {
  board: StockChartBoard;
  title?: string;
  stocks: readonly PickedStock[];
  editing: string | null;
  onEdit: (id: string | null) => void;
  onChange: (board: StockChartBoard) => void;
  onSample: () => void;
  onPickStocks: () => void;
};

const SIDE_MIN_PX = 260;
const SIDE_MAX_PX = 480;
const SIDE_DEFAULT_PX = 320;
const LINK_GROUP = "stock-data-charts-sync";

function resolveLayout(board: StockChartBoard): StockChartLayout {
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
  const noBaseline =
    !!chart.rebase && !!result && !result.baseDate && result.series.some(({ indicatorId }) => indicatorId === "px.close");

  return (
    <article
      onClick={onSelect}
      className={`flex min-h-[245px] min-w-0 cursor-pointer flex-col overflow-hidden rounded-md border bg-fs-bg transition-colors md:min-h-[220px] ${
        selected ? "border-fs-accent ring-1 ring-fs-accent/20" : "border-fs-border hover:border-fs-accent/45"
      }`}
    >
      <header className="flex shrink-0 items-center justify-between gap-2 px-2.5 pb-0.5 pt-1.5">
        <div className="flex min-w-0 items-baseline gap-1.5 truncate">
          <h3 className="truncate text-xs font-semibold tracking-tight text-fs-text">{title}</h3>
          <span className="truncate text-[10px] text-fs-muted">
            {granularity}
            {unit ? " · " + stockChartUnit(unit, tr) : ""}
            {axisLabel ? " / " + stockChartUnit(axisLabel, tr) : ""}
          </span>
        </div>
        <button
          type="button"
          aria-label={tr("设置 {title}", { title })}
          aria-pressed={selected}
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
          }}
          className={`shrink-0 rounded border px-1.5 py-0 text-[10px] leading-4 transition ${
            selected
              ? "border-fs-accent/40 bg-fs-accent-soft font-medium text-fs-accent-text"
              : "border-fs-border bg-fs-bg text-fs-muted hover:text-fs-text"
          }`}
        >
          {tr("图 {n}", { n: index + 1 })}
        </button>
      </header>
      <div className="min-h-0 flex-1 px-1 pb-1">
        {option && hasValues ? (
          <div className="h-full min-h-[200px] w-full" role="img" aria-label={title + " · " + symbols.join("、")}>
            <ReactEChartsCore
              echarts={macroEcharts}
              option={option}
              style={{ width: "100%", height: "100%" }}
              notMerge
              onChartReady={handleChartReady}
            />
          </div>
        ) : (
          <div className="flex h-full min-h-[200px] flex-col items-center justify-center gap-2 px-3 text-center text-xs text-fs-muted">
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
      </div>
      {noBaseline ? (
        <p className="shrink-0 px-2.5 pb-1 text-[10px] text-fs-muted">
          {tr("所选股票没有共同基期，股价按原值显示。")}
        </p>
      ) : null}
    </article>
  );
}

export default function StockChartsWorkspace({
  board,
  title,
  stocks,
  editing,
  onEdit,
  onChange,
  onSample,
  onPickStocks,
}: Props) {
  const tr = useTr();
  const [sideOpen, setSideOpen] = useState(true);
  const [sideWidthPx, setSideWidthPx] = useState(SIDE_DEFAULT_PX);
  const [sideTab, setSideTab] = useState<StockChartSideTab>("settings");
  const [propsSubTab, setPropsSubTab] = useState<StockChartPropsSubTab>("single");
  const [indicatorAxis, setIndicatorAxis] = useState<"primary" | "secondary">("primary");
  const [linkCrosshair, setLinkCrosshair] = useState(true);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);

  const palette = useMemo(() => stocks.map((item) => item.symbol), [stocks]);
  const symbols = useMemo(
    () => (board.symbols ? palette.filter((symbol) => board.symbols!.includes(symbol)) : palette.slice(0, 3)),
    [board.symbols, palette],
  );
  const effectiveLayout = resolveLayout(board);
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

  const addChart = (indicatorId = "px.close") => {
    if (board.charts.length >= MAX_STOCK_CHARTS) return;
    const chart = newStockChart(randomUUID().slice(0, 8), { indicatorId });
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

  const handleSelectCard = (id: string) => {
    onEdit(id);
    if (sideTab === "settings") setPropsSubTab("single");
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

  const gridClass =
    effectiveLayout === 1
      ? "grid-cols-1"
      : effectiveLayout === 2
        ? "grid-cols-1 md:grid-cols-2"
        : effectiveLayout === 4
          ? "grid-cols-1 md:grid-cols-2 md:grid-rows-2"
          : "grid-cols-1 md:grid-cols-2 xl:grid-cols-3";

  const sideTabs: { id: StockChartSideTab; label: string }[] = [
    { id: "settings", label: tr("图形设置") },
    { id: "indicators", label: tr("指标") },
    { id: "stocks", label: tr("股票") },
  ];

  const sidePanelContent = (
    <StockChartSidePanel
      sideTab={sideTab}
      propsSubTab={propsSubTab}
      board={board}
      effectiveLayout={effectiveLayout}
      linkCrosshair={linkCrosshair}
      onLinkCrosshairChange={setLinkCrosshair}
      stocks={stocks}
      symbols={symbols}
      palette={palette}
      activeChart={activeChart}
      indicatorAxis={indicatorAxis}
      onIndicatorAxisChange={setIndicatorAxis}
      onSelectChart={(id) => onEdit(id)}
      onBoardChange={onChange}
      onAddChartWithMetric={addChart}
      onRemoveChart={removeChart}
      onOpenIndicators={openIndicatorsForAxis}
      onPickStocks={onPickStocks}
    />
  );

  return (
    <section aria-label={tr("股票图表工作区")} className="flex min-h-0 flex-1 flex-col bg-fs-bg text-fs-text">
      {/* 紧凑控制条（对齐宏观图表页） */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-fs-border bg-fs-bg px-2.5 py-1.5 md:px-4">
        <h2 className="mr-1 truncate text-xs font-semibold text-fs-text sm:text-sm">
          {title || tr("自定义图表")}
        </h2>
        <span className="hidden h-4 w-px bg-fs-border md:inline-block" aria-hidden="true" />
        <div className="hidden items-center gap-1.5 md:flex">
          <span className="text-[11px] text-fs-muted">{tr("布局")}</span>
          <div role="group" aria-label={tr("布局")} className="flex gap-0.5 rounded-md border border-fs-border bg-fs-elevated p-0.5">
            {STOCK_CHART_LAYOUTS.map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={effectiveLayout === n}
                onClick={() => onChange({ ...board, layout: n })}
                className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                  effectiveLayout === n
                    ? "bg-fs-bg text-fs-accent-text shadow-xs"
                    : "text-fs-muted hover:text-fs-text"
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="hidden text-[11px] text-fs-muted sm:inline">{tr("区间")}</span>
          <div role="group" aria-label={tr("模板区间")} className="flex gap-0.5 rounded-md border border-fs-border bg-fs-elevated p-0.5">
            {STOCK_CHART_YEARS.map((y) => (
              <button
                key={y}
                type="button"
                aria-pressed={board.years === y}
                onClick={() => onChange({ ...board, years: y })}
                className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                  board.years === y
                    ? "bg-fs-bg text-fs-accent-text shadow-xs"
                    : "text-fs-muted hover:text-fs-text"
                }`}
              >
                {tr("{years}年", { years: y })}
              </button>
            ))}
          </div>
        </div>
        <label className="hidden cursor-pointer items-center gap-1.5 text-[11px] text-fs-secondary lg:inline-flex">
          <input
            type="checkbox"
            className="accent-fs-accent"
            checked={linkCrosshair}
            onChange={(e) => setLinkCrosshair(e.target.checked)}
          />
          {tr("十字线联动")}
        </label>
        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setMobileSheetOpen(true)}
            className="min-h-8 rounded-md border border-fs-border bg-fs-bg px-2.5 text-xs font-medium text-fs-text hover:bg-fs-elevated md:hidden"
          >
            {tr("设置")}
          </button>
          <button
            type="button"
            disabled={board.charts.length >= MAX_STOCK_CHARTS}
            onClick={() => addChart()}
            className="min-h-8 rounded-md bg-fs-accent px-2.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-45"
          >
            + {tr("添加图表")}
          </button>
        </div>
      </div>

      {/* 主体：左侧高密度画布 + 右侧可折叠分栏 */}
      <div className="flex min-h-0 flex-1 flex-row items-stretch">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-fs-bg/40 p-1.5 sm:p-2">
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
            <div className={`grid min-h-0 flex-1 gap-1.5 ${gridClass}`}>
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
                  onSelect={() => handleSelectCard(chart.id)}
                />
              ))}
            </div>
          )}
        </div>

        {/* 桌面端：右侧可拖拽/可折叠侧栏（对齐 MacroDesktopChartsPane） */}
        {sideOpen ? (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              title={tr("拖拽调节宽度")}
              onMouseDown={startResize}
              className="group hidden w-1.5 shrink-0 cursor-col-resize border-x border-fs-border bg-fs-elevated/90 hover:bg-fs-accent-soft md:block"
            >
              <span className="mx-auto block h-full w-px bg-fs-border group-hover:bg-fs-accent" />
            </div>
            <aside
              aria-label={tr("图表配置面板")}
              className="hidden min-h-0 shrink-0 flex-col overflow-hidden border-l border-fs-border bg-fs-bg md:flex"
              style={{ width: sideWidthPx }}
            >
              <div className="flex shrink-0 flex-col gap-1.5 border-b border-fs-border px-2 py-1.5">
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 flex-1 gap-0.5 rounded-md border border-fs-border/90 bg-fs-elevated p-0.5">
                    {sideTabs.map(({ id, label }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setSideTab(id)}
                        className={`flex-1 rounded px-2 py-0.5 text-[11px] font-medium transition ${
                          sideTab === id
                            ? "bg-fs-accent-soft text-fs-accent-text ring-1 ring-fs-accent/25"
                            : "text-fs-muted hover:text-fs-text"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSideOpen(false)}
                    className="shrink-0 rounded border border-fs-border px-2 py-0.5 text-[11px] text-fs-muted hover:text-fs-text"
                  >
                    {tr("收起")}
                  </button>
                </div>
                {sideTab === "settings" ? (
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
                ) : null}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2.5">{sidePanelContent}</div>
            </aside>
          </>
        ) : (
          <div className="hidden w-10 shrink-0 flex-col border-l border-fs-border bg-fs-bg/90 md:flex">
            <button
              type="button"
              onClick={() => openSideTab("settings")}
              className="flex flex-1 flex-col items-center justify-center gap-0.5 py-3 text-[11px] leading-tight text-fs-muted transition hover:bg-fs-elevated hover:text-fs-text"
              title={tr("展开图形设置")}
            >
              <VerticalTabLabel text={"图形设置" /* i18n-ignore: 组件内自行翻译 */} />
            </button>
            <button
              type="button"
              onClick={() => openSideTab("indicators")}
              className="flex flex-1 flex-col items-center justify-center gap-0.5 border-t border-fs-border py-3 text-[11px] leading-tight text-fs-muted transition hover:bg-fs-elevated hover:text-fs-text"
              title={tr("展开指标")}
            >
              <VerticalTabLabel text={"指标" /* i18n-ignore: 组件内自行翻译 */} />
            </button>
            <button
              type="button"
              onClick={() => openSideTab("stocks")}
              className="flex flex-1 flex-col items-center justify-center gap-0.5 border-t border-fs-border py-3 text-[11px] leading-tight text-fs-muted transition hover:bg-fs-elevated hover:text-fs-text"
              title={tr("展开股票")}
            >
              <VerticalTabLabel text={"股票" /* i18n-ignore: 组件内自行翻译 */} />
            </button>
          </div>
        )}
      </div>

      {/* 移动端：底部抽屉（与桌面端右侧栏完全同构） */}
      {mobileSheetOpen ? (
        <div
          className="fixed inset-0 z-[180] flex flex-col justify-end bg-black/30 md:hidden"
          role="presentation"
          onClick={() => setMobileSheetOpen(false)}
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
                  onClick={() => setMobileSheetOpen(false)}
                  className="min-h-8 shrink-0 rounded-md border border-fs-border px-2.5 text-xs font-medium text-fs-text"
                >
                  {tr("完成")}
                </button>
              </div>
              {sideTab === "settings" ? (
                <div className="flex gap-0.5 rounded-md border border-fs-border bg-fs-elevated p-0.5">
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
                      className={`min-h-7 flex-1 rounded px-2 text-xs font-medium transition ${
                        propsSubTab === id
                          ? "bg-fs-accent-soft text-fs-accent-text ring-1 ring-fs-accent/25"
                          : "text-fs-muted"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">{sidePanelContent}</div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
