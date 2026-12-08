"use client";

import { useMemo, useState } from "react";
import { useTr } from "@/i18n/TextProvider";
import {
  defaultStockChartFrequency,
  isStockChartMetric,
  MAX_STOCK_CHART_SYMBOLS,
  STOCK_CHART_LAYOUTS,
  STOCK_CHART_YEARS,
  stockChartFrequencies,
  type StockChart,
  type StockChartBoard,
  type StockChartFrequency,
  type StockChartLayout,
  type StockChartLegendPosition,
  type StockChartMetric,
  type StockChartYears,
} from "@/lib/equity/stockData/chartConfig";
import { chartWindow, chartWithMetric, recentFiscalQuarter } from "@/lib/equity/stockData/chartSeries";
import { stockChartColor, stockChartTitle } from "@/lib/equity/stockData/chartOption";
import { getIndicator, INDICATORS, RANGE_PRESET_LABELS } from "@/lib/equity/stockData/indicatorRegistry";
import { RANGE_PRESETS, type RangePreset } from "@/lib/equity/stockData/types";
import type { PickedStock } from "./StockPoolPanel";

export const STOCK_CHART_FREQUENCY_LABELS: Record<StockChartFrequency, string> = {
  quarter: "按财季",
  year: "按财年",
  day: "按交易日",
  week: "按周末取样",
  month: "按月末取样",
  calendarQuarter: "按自然季末取样",
};

export type StockChartSideTab = "settings" | "indicators" | "stocks";
export type StockChartPropsSubTab = "global" | "single";

const field =
  "mt-1 block min-h-9 w-full min-w-0 rounded-md border border-fs-border bg-fs-bg px-2 text-xs text-fs-text focus:border-fs-accent focus:outline-none";

const eligible = INDICATORS.filter(({ id }) => isStockChartMetric(id));
const categories = [...new Set(eligible.map(({ path }) => path[0]!))];

function legendOverrideValue(chart: StockChart): "inherit" | "bottom" | "top" | "hide" {
  if (chart.showLegend === false) return "hide";
  if (chart.legendPosition === "bottom") return "bottom";
  if (chart.legendPosition === "top") return "top";
  return "inherit";
}

export function StockChartSettings({
  chart,
  charts,
  symbols,
  palette,
  onSelectChart,
  onChange,
  onRemove,
  onOpenIndicators,
}: {
  chart: StockChart;
  charts: readonly StockChart[];
  symbols: readonly string[];
  palette: readonly string[];
  onSelectChart: (id: string) => void;
  onChange: (chart: StockChart) => void;
  onRemove: () => void;
  onOpenIndicators: (axis: "primary" | "secondary") => void;
}) {
  const tr = useTr();
  const primary = getIndicator(chart.primary.indicatorId)!;
  const today = new Date().toISOString().slice(0, 10);
  const fiscal = chart.fiscalQuarter ?? recentFiscalQuarter(today);
  const frequencies = stockChartFrequencies(primary.id);
  const secondaryCandidates = eligible.filter(
    ({ id }) => id !== primary.id && stockChartFrequencies(id).includes(chart.frequency),
  );
  const changeMetric = (axis: "primary" | "secondary", metric: StockChartMetric) =>
    onChange({ ...chart, [axis]: metric });
  const history = chart.mode === "history";
  const hasPrice = primary.id === "px.close" || chart.secondary?.indicatorId === "px.close";
  const range = chart.primary.range ?? { kind: "preset", preset: "ytd" };
  const custom = range.kind === "custom" ? range : { kind: "custom" as const, ...chartWindow(today, 1) };

  const label = (id: string) => tr(getIndicator(id)?.label ?? id);
  const optionGroups = categories.map((category) => (
    <optgroup key={category} label={tr(category)}>
      {eligible
        .filter(({ path }) => path[0] === category)
        .map(({ id }) => (
          <option value={id} key={id}>
            {label(id)}
          </option>
        ))}
    </optgroup>
  ));

  const metricParameters = (axis: "primary" | "secondary", metric: StockChartMetric) => {
    const def = getIndicator(metric.indicatorId)!;
    return (
      <>
        {def.params.includes("basis") && (!history || chart.frequency === "quarter") ? (
          <label className="min-w-0 text-[11px] text-fs-muted">
            {axis === "primary" ? tr("主指标财务口径") : tr("右轴财务口径")}
            <select
              className={field}
              value={metric.basis ?? "single"}
              onChange={(e) =>
                changeMetric(axis, { ...metric, basis: e.target.value === "ttm" ? "ttm" : "single" })
              }
            >
              <option value="single">{tr("单季")}</option>
              <option value="ttm">TTM</option>
            </select>
          </label>
        ) : null}
        {def.params.includes("adjust") ? (
          <label className="min-w-0 text-[11px] text-fs-muted">
            {axis === "primary" ? tr("主指标复权方式") : tr("右轴复权方式")}
            <select
              className={field}
              value={metric.adjust ?? "forward"}
              onChange={(e) =>
                changeMetric(axis, { ...metric, adjust: e.target.value === "none" ? "none" : "forward" })
              }
            >
              <option value="forward">{tr("前复权")}</option>
              <option value="none">{tr("不复权")}</option>
            </select>
          </label>
        ) : null}
      </>
    );
  };

  return (
    <div className="space-y-3 text-fs-secondary">
      {/* 当前编辑图卡切换 */}
      {charts.length > 1 ? (
        <div>
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="font-semibold text-fs-text">{tr("当前编辑")}</span>
            <span className="text-[10px] text-fs-muted">{tr("点图卡也可切换")}</span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {charts.map((item, idx) => {
              const active = item.id === chart.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectChart(item.id)}
                  className={`min-w-0 truncate rounded-md border px-2 py-1 text-left transition ${
                    active
                      ? "border-fs-accent bg-fs-accent-soft text-fs-accent-text"
                      : "border-fs-border bg-fs-bg text-fs-secondary hover:bg-fs-elevated"
                  }`}
                >
                  <span className="block text-[10px] opacity-75">{tr("图 {n}", { n: idx + 1 })}</span>
                  <span className="block truncate text-[11px] font-medium">{stockChartTitle(item, tr)}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* 指标卡片 */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-semibold text-fs-text">{tr("图表指标")}</span>
          <button
            type="button"
            onClick={() => onOpenIndicators("primary")}
            className="text-[11px] font-medium text-fs-accent-text hover:underline"
          >
            {tr("从指标树选择")}
          </button>
        </div>
        <label className="block text-[11px] text-fs-muted">
          {tr("左轴主指标")}
          <select
            className={field}
            value={primary.id}
            onChange={(e) => onChange(chartWithMetric(chart, { indicatorId: e.target.value }))}
          >
            {optionGroups}
          </select>
        </label>
        {history && secondaryCandidates.length ? (
          <div className="flex items-end gap-1.5">
            <label className="min-w-0 flex-1 text-[11px] text-fs-muted">
              {tr("右轴指标")}
              <select
                className={field}
                value={chart.secondary?.indicatorId ?? ""}
                onChange={(e) =>
                  onChange({
                    ...chart,
                    secondary: e.target.value ? { indicatorId: e.target.value } : undefined,
                  })
                }
              >
                <option value="">{tr("无")}</option>
                {secondaryCandidates.map(({ id }) => (
                  <option key={id} value={id}>
                    {label(id)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => onOpenIndicators("secondary")}
              className="min-h-9 shrink-0 rounded-md border border-dashed border-fs-border px-2 text-[11px] text-fs-accent-text hover:bg-fs-accent-soft/50"
            >
              {tr("挑选")}
            </button>
          </div>
        ) : null}
      </div>

      {/* 图形风格 */}
      <div>
        <div className="mb-1 text-[11px] font-semibold text-fs-text">{tr("图型")}</div>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              { id: "line" as const, label: tr("折线图") },
              { id: "bar" as const, label: tr("柱状图") },
              { id: "area" as const, label: tr("面积图") },
            ] as const
          ).map(({ id, label: text }) => {
            const active = chart.style === id;
            return (
              <button
                key={id}
                type="button"
                disabled={!history}
                onClick={() => onChange({ ...chart, style: id })}
                className={`min-h-8 rounded-md border text-[11px] font-medium transition disabled:opacity-45 ${
                  active
                    ? "border-fs-accent bg-fs-accent-soft text-fs-accent-text"
                    : "border-fs-border bg-fs-bg text-fs-secondary hover:bg-fs-elevated"
                }`}
              >
                {text}
              </button>
            );
          })}
        </div>
      </div>

      {/* 比较方式 / 频率 / 区间 / 图例 */}
      <div className="grid grid-cols-2 gap-2">
        <label className="min-w-0 text-[11px] text-fs-muted">
          {tr("比较方式")}
          <select
            className={field}
            value={chart.mode}
            onChange={(e) => {
              const mode = e.target.value === "history" ? "history" : "snapshot";
              onChange(
                mode === "history"
                  ? { ...chart, mode, frequency: defaultStockChartFrequency(primary.id), style: "line" }
                  : { ...chart, mode, secondary: undefined, rebase: false, style: "bar" },
              );
            }}
          >
            <option value="history" disabled={!frequencies.length}>
              {tr("历史走势")}
            </option>
            <option value="snapshot">{tr("同期比较")}</option>
          </select>
        </label>
        <label className="min-w-0 text-[11px] text-fs-muted">
          {tr("图例位置")}
          <select
            className={field}
            value={legendOverrideValue(chart)}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "inherit") {
                onChange({ ...chart, showLegend: undefined, legendPosition: undefined });
              } else if (v === "hide") {
                onChange({ ...chart, showLegend: false, legendPosition: undefined });
              } else {
                onChange({ ...chart, showLegend: true, legendPosition: v as StockChartLegendPosition });
              }
            }}
          >
            <option value="inherit">{tr("跟随全图")}</option>
            <option value="bottom">{tr("底部")}</option>
            <option value="top">{tr("顶部")}</option>
            <option value="hide">{tr("隐藏")}</option>
          </select>
        </label>
      </div>

      {history ? (
        <>
          <div className="grid grid-cols-2 gap-2">
            <label className="min-w-0 text-[11px] text-fs-muted">
              {tr("图表频率")}
              <select
                className={field}
                value={chart.frequency}
                onChange={(e) => {
                  const frequency = e.target.value as StockChartFrequency;
                  onChange({
                    ...chart,
                    frequency,
                    secondary:
                      chart.secondary && stockChartFrequencies(chart.secondary.indicatorId).includes(frequency)
                        ? chart.secondary
                        : undefined,
                  });
                }}
              >
                {frequencies.map((item) => (
                  <option key={item} value={item}>
                    {tr(STOCK_CHART_FREQUENCY_LABELS[item])}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 text-[11px] text-fs-muted">
              {tr("时间范围")}
              <select
                className={field}
                value={chart.years ?? ""}
                onChange={(e) =>
                  onChange({
                    ...chart,
                    years: e.target.value ? (Number(e.target.value) as StockChartYears) : undefined,
                  })
                }
              >
                <option value="">{tr("跟随模板")}</option>
                {STOCK_CHART_YEARS.map((years) => (
                  <option key={years} value={years}>
                    {tr("近 {years} 年", { years })}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {hasPrice ? (
            <label className="flex min-h-8 items-center gap-2 text-xs text-fs-text">
              <input
                type="checkbox"
                className="accent-fs-accent"
                checked={!!chart.rebase}
                onChange={(e) => onChange({ ...chart, rebase: e.target.checked })}
              />
              {tr("股价统一起点为 100")}
            </label>
          ) : null}
        </>
      ) : primary.params.includes("period") ? (
        <fieldset>
          <legend className="text-[11px] text-fs-muted">{tr("对比财季")}</legend>
          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label={tr("财年")}
              className={field}
              value={fiscal.year}
              onChange={(e) =>
                onChange({ ...chart, fiscalQuarter: { ...fiscal, year: Number(e.target.value) } })
              }
            >
              {Array.from(
                { length: Math.max(new Date().getFullYear(), fiscal.year) - 1989 },
                (_, index) => Math.max(new Date().getFullYear(), fiscal.year) - index,
              ).map((year) => (
                <option key={year} value={year}>
                  FY{year}
                </option>
              ))}
            </select>
            <select
              aria-label={tr("财季")}
              className={field}
              value={fiscal.q}
              onChange={(e) =>
                onChange({
                  ...chart,
                  fiscalQuarter: { ...fiscal, q: Number(e.target.value) as typeof fiscal.q },
                })
              }
            >
              {[1, 2, 3, 4].map((quarter) => (
                <option key={quarter} value={quarter}>
                  Q{quarter}
                </option>
              ))}
            </select>
          </div>
        </fieldset>
      ) : primary.params.includes("asOf") ? (
        <label className="block text-[11px] text-fs-muted">
          {tr("截止日")}
          <input
            type="date"
            className={field}
            min="1990-01-01"
            max={today}
            value={chart.asOfDate ?? today}
            onChange={(e) => onChange({ ...chart, asOfDate: e.target.value || undefined })}
          />
        </label>
      ) : (
        <>
          <label className="block text-[11px] text-fs-muted">
            {tr("统计区间")}
            <select
              className={field}
              value={range.kind === "preset" ? range.preset : "custom"}
              onChange={(e) =>
                changeMetric("primary", {
                  ...chart.primary,
                  range:
                    e.target.value === "custom"
                      ? { kind: "custom", from: custom.from, to: custom.to }
                      : { kind: "preset", preset: e.target.value as RangePreset },
                })
              }
            >
              {RANGE_PRESETS.map((preset) => (
                <option key={preset} value={preset}>
                  {tr(RANGE_PRESET_LABELS[preset])}
                </option>
              ))}
              <option value="custom">{tr("自定义日期")}</option>
            </select>
          </label>
          {range.kind === "custom" ? (
            <div className="grid grid-cols-1 gap-2">
              {(["from", "to"] as const).map((key) => (
                <label key={key} className="min-w-0 text-[11px] text-fs-muted">
                  {key === "from" ? tr("开始日期") : tr("结束日期")}
                  <input
                    className={field}
                    type="date"
                    min={key === "from" ? "1990-01-01" : range.from}
                    max={key === "from" ? range.to : today}
                    value={range[key]}
                    onChange={(e) => {
                      const date = e.target.value;
                      if (!date || !e.target.validity.valid) return;
                      changeMetric("primary", { ...chart.primary, range: { ...range, [key]: date } });
                    }}
                  />
                </label>
              ))}
            </div>
          ) : null}
        </>
      )}

      <div className="grid grid-cols-2 gap-2">
        {metricParameters("primary", chart.primary)}
        {chart.secondary ? metricParameters("secondary", chart.secondary) : null}
      </div>

      {history && symbols.length ? (
        <div className="rounded-md border border-fs-border bg-fs-elevated/35 p-2">
          <div className="mb-1.5 text-[11px] font-medium text-fs-muted">{tr("曲线配色")}</div>
          <div className="flex flex-wrap gap-2">
            {symbols.map((symbol) => (
              <label key={symbol} className="inline-flex min-h-7 items-center gap-1.5 text-[11px] text-fs-text">
                <input
                  type="color"
                  aria-label={tr("{symbol} 的图表颜色", { symbol })}
                  className="h-5 w-6 cursor-pointer rounded border border-fs-border"
                  value={stockChartColor(symbol, palette, chart.colors)}
                  onChange={(e) => {
                    const colors = { ...chart.colors, [symbol]: e.target.value };
                    if (Object.keys(colors).length > MAX_STOCK_CHART_SYMBOLS) {
                      for (const key of Object.keys(colors)) if (!symbols.includes(key)) delete colors[key];
                    }
                    onChange({ ...chart, colors });
                  }}
                />
                {symbol}
              </label>
            ))}
          </div>
        </div>
      ) : null}

      <button
        type="button"
        className="min-h-8 w-full rounded-md border border-fs-border px-2.5 text-xs text-fs-negative transition hover:bg-red-50"
        onClick={onRemove}
      >
        {tr("移除此图")}
      </button>
    </div>
  );
}

export function StockChartSidePanel({
  sideTab,
  propsSubTab,
  board,
  effectiveLayout,
  linkCrosshair,
  onLinkCrosshairChange,
  stocks,
  symbols,
  palette,
  activeChart,
  indicatorAxis,
  onIndicatorAxisChange,
  onSelectChart,
  onBoardChange,
  onAddChartWithMetric,
  onRemoveChart,
  onOpenIndicators,
  onPickStocks,
}: {
  sideTab: StockChartSideTab;
  propsSubTab: StockChartPropsSubTab;
  board: StockChartBoard;
  effectiveLayout: StockChartLayout;
  linkCrosshair: boolean;
  onLinkCrosshairChange: (next: boolean) => void;
  stocks: readonly PickedStock[];
  symbols: readonly string[];
  palette: readonly string[];
  activeChart: StockChart | undefined;
  indicatorAxis: "primary" | "secondary";
  onIndicatorAxisChange: (axis: "primary" | "secondary") => void;
  onSelectChart: (id: string) => void;
  onBoardChange: (board: StockChartBoard) => void;
  onAddChartWithMetric: (indicatorId: string) => void;
  onRemoveChart: (id: string) => void;
  onOpenIndicators: (axis: "primary" | "secondary") => void;
  onPickStocks: () => void;
}) {
  const tr = useTr();
  const [query, setQuery] = useState("");
  const [collapsedCats, setCollapsedCats] = useState<Record<string, boolean>>({});

  const assignedMap = useMemo(() => {
    const map = new Map<string, string[]>();
    board.charts.forEach((c, i) => {
      const n = i + 1;
      const pTag = c.secondary ? tr("图 {n} 左", { n }) : tr("图 {n}", { n });
      map.set(c.primary.indicatorId, [...(map.get(c.primary.indicatorId) ?? []), pTag]);
      if (c.secondary) {
        const sTag = tr("图 {n} 右", { n });
        map.set(c.secondary.indicatorId, [...(map.get(c.secondary.indicatorId) ?? []), sTag]);
      }
    });
    return map;
  }, [board.charts, tr]);

  const updateChart = (replacement: StockChart) =>
    onBoardChange({
      ...board,
      charts: board.charts.map((c) => (c.id === replacement.id ? replacement : c)),
    });

  if (sideTab === "settings" && propsSubTab === "global") {
    const showLegend = board.showLegend ?? true;
    const legendPosition: StockChartLegendPosition = board.legendPosition ?? "bottom";
    return (
      <div className="space-y-3 text-fs-secondary">
        <div className="rounded-lg border border-fs-border bg-fs-elevated/35 p-2.5">
          <div className="mb-1.5 text-[11px] font-semibold text-fs-text">{tr("画布布局")}</div>
          <div className="grid grid-cols-4 gap-1">
            {STOCK_CHART_LAYOUTS.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => onBoardChange({ ...board, layout: n })}
                className={`min-h-8 rounded-md border text-xs font-medium transition ${
                  effectiveLayout === n
                    ? "border-fs-accent bg-fs-accent-soft text-fs-accent-text"
                    : "border-fs-border bg-fs-bg text-fs-secondary hover:bg-fs-elevated"
                }`}
              >
                {tr("{n} 图", { n })}
              </button>
            ))}
          </div>
          <div className="mt-2.5 mb-1 text-[11px] font-semibold text-fs-text">{tr("模板区间")}</div>
          <div className="grid grid-cols-3 gap-1">
            {STOCK_CHART_YEARS.map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => onBoardChange({ ...board, years: y })}
                className={`min-h-8 rounded-md border text-xs font-medium transition ${
                  board.years === y
                    ? "border-fs-accent bg-fs-accent-soft text-fs-accent-text"
                    : "border-fs-border bg-fs-bg text-fs-secondary hover:bg-fs-elevated"
                }`}
              >
                {tr("近 {years} 年", { years: y })}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-fs-border bg-fs-elevated/35 p-2.5">
          <div className="mb-2 text-[11px] font-semibold text-fs-text">{tr("图例与交互")}</div>
          <div className="space-y-2 text-xs">
            <label className="flex items-center gap-2 text-fs-text">
              <input
                type="checkbox"
                className="accent-fs-accent"
                checked={showLegend}
                onChange={(e) => onBoardChange({ ...board, showLegend: e.target.checked })}
              />
              {tr("显示图例")}
            </label>
            <label className="flex items-center justify-between gap-2 text-fs-muted">
              <span>{tr("图例位置")}</span>
              <select
                disabled={!showLegend}
                value={legendPosition}
                onChange={(e) =>
                  onBoardChange({ ...board, legendPosition: e.target.value as StockChartLegendPosition })
                }
                className="min-h-7 rounded border border-fs-border bg-fs-bg px-2 text-xs text-fs-text disabled:opacity-45"
              >
                <option value="bottom">{tr("底部")}</option>
                <option value="top">{tr("顶部")}</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-fs-text">
              <input
                type="checkbox"
                className="accent-fs-accent"
                checked={linkCrosshair}
                onChange={(e) => onLinkCrosshairChange(e.target.checked)}
              />
              {tr("十字线联动")}
            </label>
          </div>
        </div>

        <div className="rounded-md border border-fs-border/90 bg-fs-elevated/70 p-2 text-[10.5px] leading-relaxed text-fs-muted">
          {tr("财季按各公司财年对齐，悬停查看实际财季截止日。单图可在「单图设置」中单独覆盖图例位置与时间范围。")}
        </div>
      </div>
    );
  }

  if (sideTab === "settings") {
    if (!activeChart) {
      return (
        <div className="rounded-lg border border-dashed border-fs-border p-4 text-center text-xs text-fs-muted">
          {tr("点击任意图表卡片，或先添加一张图表。")}
        </div>
      );
    }
    return (
      <StockChartSettings
        chart={activeChart}
        charts={board.charts}
        symbols={symbols}
        palette={palette}
        onSelectChart={onSelectChart}
        onChange={updateChart}
        onRemove={() => onRemoveChart(activeChart.id)}
        onOpenIndicators={onOpenIndicators}
      />
    );
  }

  if (sideTab === "indicators") {
    const q = query.trim().toLowerCase();
    const target = activeChart ?? board.charts[0];
    const targetIdx = target ? board.charts.findIndex((c) => c.id === target.id) + 1 : 0;
    const canRight = !!target && target.mode === "history";
    const effAxis = canRight ? indicatorAxis : "primary";

    const handlePick = (indicatorId: string) => {
      if (!target) {
        onAddChartWithMetric(indicatorId);
        return;
      }
      if (effAxis === "secondary") {
        if (target.secondary?.indicatorId === indicatorId) {
          updateChart({ ...target, secondary: undefined });
          return;
        }
        if (indicatorId === target.primary.indicatorId) return;
        const compat = stockChartFrequencies(indicatorId).includes(target.frequency);
        if (!compat) return;
        updateChart({ ...target, secondary: { indicatorId } });
      } else {
        updateChart(chartWithMetric(target, { indicatorId }));
      }
    };

    return (
      <div className="space-y-2.5 text-fs-secondary">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr("搜索指标…")}
          aria-label={tr("搜索指标")}
          className="min-h-8 w-full rounded-md border border-fs-border bg-fs-bg px-2.5 text-xs text-fs-text placeholder:text-fs-muted/70 focus:border-fs-accent focus:outline-none"
        />
        {target ? (
          <div className="flex items-center gap-1.5">
            <select
              aria-label={tr("目标图表")}
              value={target.id}
              onChange={(e) => onSelectChart(e.target.value)}
              className="min-h-8 min-w-0 flex-1 rounded-md border border-fs-border bg-fs-bg px-2 text-xs text-fs-text"
            >
              {board.charts.map((c, idx) => (
                <option key={c.id} value={c.id}>
                  {tr("图 {n}", { n: idx + 1 })} · {stockChartTitle(c, tr)}
                </option>
              ))}
            </select>
            <div className="flex shrink-0 gap-0.5 rounded-md border border-fs-border bg-fs-elevated p-0.5">
              <button
                type="button"
                onClick={() => onIndicatorAxisChange("primary")}
                className={`rounded px-2 py-1 text-[11px] font-medium ${
                  effAxis === "primary"
                    ? "bg-fs-accent-soft text-fs-accent-text"
                    : "text-fs-muted hover:text-fs-text"
                }`}
              >
                {tr("左轴")}
              </button>
              <button
                type="button"
                disabled={!canRight}
                onClick={() => onIndicatorAxisChange("secondary")}
                className={`rounded px-2 py-1 text-[11px] font-medium disabled:opacity-40 ${
                  effAxis === "secondary"
                    ? "bg-fs-accent-soft text-fs-accent-text"
                    : "text-fs-muted hover:text-fs-text"
                }`}
              >
                {tr("右轴")}
              </button>
            </div>
          </div>
        ) : (
          <p className="text-[11px] text-fs-muted">{tr("点击下方任意指标即可新建图表。")}</p>
        )}
        {target && effAxis === "secondary" ? (
          <p className="text-[10.5px] text-fs-muted">
            {tr("已按「图 {n}」当前频率过滤兼容的右轴指标。", { n: targetIdx })}
          </p>
        ) : null}

        <div className="space-y-1">
          {categories.map((cat) => {
            const items = eligible.filter((ind) => {
              if (ind.path[0] !== cat) return false;
              if (effAxis === "secondary" && target) {
                if (ind.id === target.primary.indicatorId) return false;
                if (!stockChartFrequencies(ind.id).includes(target.frequency)) return false;
              }
              if (!q) return true;
              const zh = ind.label.toLowerCase();
              const translated = tr(ind.label).toLowerCase();
              return zh.includes(q) || translated.includes(q) || ind.id.toLowerCase().includes(q);
            });
            if (!items.length) return null;
            const collapsed = !q && !!collapsedCats[cat];
            return (
              <div key={cat}>
                <button
                  type="button"
                  onClick={() => setCollapsedCats((prev) => ({ ...prev, [cat]: !prev[cat] }))}
                  className="flex w-full items-center gap-1.5 rounded px-1 py-1 text-left text-[11px] font-semibold text-fs-text hover:bg-fs-elevated"
                >
                  <span className="text-[9px] text-fs-muted">{collapsed ? "▸" : "▾"}</span>
                  <span>{tr(cat)}</span>
                  <span className="ml-auto text-[10px] font-normal text-fs-muted">{items.length}</span>
                </button>
                {!collapsed ? (
                  <div className="space-y-0.5 pl-2">
                    {items.map((ind) => {
                      const tags = assignedMap.get(ind.id) ?? [];
                      const checked =
                        !!target &&
                        (effAxis === "secondary"
                          ? target.secondary?.indicatorId === ind.id
                          : target.primary.indicatorId === ind.id);
                      return (
                        <button
                          key={ind.id}
                          type="button"
                          onClick={() => handlePick(ind.id)}
                          className={`flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-xs transition ${
                            checked
                              ? "bg-fs-accent-soft/70 font-medium text-fs-accent-text"
                              : "text-fs-text hover:bg-fs-elevated"
                          }`}
                        >
                          <input
                            type="checkbox"
                            readOnly
                            tabIndex={-1}
                            checked={checked}
                            className="pointer-events-none accent-fs-accent"
                          />
                          <span className="min-w-0 flex-1 truncate">{tr(ind.label)}</span>
                          {tags.map((tag) => (
                            <span
                              key={tag}
                              className="shrink-0 rounded bg-fs-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-fs-accent-text"
                            >
                              {tag}
                            </span>
                          ))}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // sideTab === "stocks"
  const available = stocks.filter((item) => !symbols.includes(item.symbol));
  const bySymbol = new Map(stocks.map((s) => [s.symbol, s]));
  return (
    <div className="space-y-3 text-fs-secondary">
      <div>
        <div className="mb-1.5 flex items-center justify-between text-[11px]">
          <span className="font-semibold text-fs-text">
            {tr("图表股票")} ({symbols.length}/{MAX_STOCK_CHART_SYMBOLS})
          </span>
          <button
            type="button"
            onClick={onPickStocks}
            className="text-[11px] font-medium text-fs-accent-text hover:underline"
          >
            {tr("管理股票池")}
          </button>
        </div>
        {symbols.length ? (
          <div className="divide-y divide-fs-border/70 rounded-md border border-fs-border bg-fs-bg">
            {symbols.map((symbol) => {
              const info = bySymbol.get(symbol);
              return (
                <div key={symbol} className="flex items-center gap-2 px-2.5 py-1.5 text-xs">
                  <i
                    aria-hidden="true"
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: stockChartColor(symbol, palette) }}
                  />
                  <span className="font-semibold text-fs-text">{symbol}</span>
                  {info && info.name !== symbol ? (
                    <span className="min-w-0 flex-1 truncate text-[11px] text-fs-muted">{info.name}</span>
                  ) : (
                    <span className="flex-1" />
                  )}
                  <button
                    type="button"
                    aria-label={tr("移除股票 {symbol}", { symbol })}
                    onClick={() =>
                      onBoardChange({ ...board, symbols: symbols.filter((item) => item !== symbol) })
                    }
                    className="rounded px-1.5 py-0.5 text-fs-muted hover:bg-fs-elevated hover:text-fs-text"
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-md border border-dashed border-fs-border p-3 text-center text-xs text-fs-muted">
            {tr("请选择要画图的股票")}
          </div>
        )}
      </div>

      {available.length ? (
        <div>
          <div className="mb-1.5 text-[11px] font-semibold text-fs-text">{tr("从股票池加入")}</div>
          <div className="divide-y divide-fs-border/70 rounded-md border border-fs-border bg-fs-bg">
            {available.map(({ symbol, name }) => (
              <button
                key={symbol}
                type="button"
                disabled={symbols.length >= MAX_STOCK_CHART_SYMBOLS}
                onClick={() => onBoardChange({ ...board, symbols: [...symbols, symbol] })}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs transition hover:bg-fs-elevated disabled:opacity-45"
              >
                <span className="font-semibold text-fs-text">{symbol}</span>
                {name !== symbol ? (
                  <span className="min-w-0 flex-1 truncate text-[11px] text-fs-muted">{name}</span>
                ) : (
                  <span className="flex-1" />
                )}
                <span className="text-xs font-semibold text-fs-accent-text">+</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {!stocks.length ? (
        <button
          type="button"
          onClick={onPickStocks}
          className="min-h-9 w-full rounded-md border border-fs-border bg-fs-bg px-3 text-xs font-medium text-fs-text hover:bg-fs-elevated"
        >
          {tr("添加股票")}
        </button>
      ) : null}
    </div>
  );
}
