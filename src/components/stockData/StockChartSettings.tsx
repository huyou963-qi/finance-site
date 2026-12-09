"use client";

import { useMemo, useState } from "react";
import { useTr } from "@/i18n/TextProvider";
import { randomUUID } from "@/lib/randomId";
import {
  defaultStockChartFrequency,
  isStockChartMetric,
  MAX_STOCK_CHART_DERIVED,
  MAX_STOCK_CHART_SYMBOLS,
  STOCK_CHART_TRANSFORMS,
  stockChartFrequencies,
  type StockChart,
  type StockChartBoard,
  type StockChartDerivedMetric,
  type StockChartFrequency,
  type StockChartLayout,
  type StockChartLegendPosition,
  type StockChartMetric,
  type StockChartTransform,
} from "@/lib/equity/stockData/chartConfig";
import { chartWindow, chartWithMetric, recentFiscalQuarter } from "@/lib/equity/stockData/chartSeries";
import {
  STOCK_CHART_TRANSFORM_LABELS,
  stockChartColor,
  stockChartMetricLabel,
  stockChartTitle,
} from "@/lib/equity/stockData/chartOption";
import { getIndicator, RANGE_PRESET_LABELS } from "@/lib/equity/stockData/indicatorRegistry";
import { RANGE_PRESETS, type ColumnSpec, type RangePreset } from "@/lib/equity/stockData/types";
import type { PickedStock } from "./StockPoolPanel";

export const STOCK_CHART_FREQUENCY_LABELS: Record<StockChartFrequency, string> = {
  quarter: "按财季",
  year: "按财年",
  day: "按交易日",
  week: "按周末取样",
  month: "按月末取样",
  calendarQuarter: "按自然季末取样",
};

export const STOCK_CHART_LAYOUT_LABELS: Record<StockChartLayout, string> = {
  1: "单图",
  2: "两图",
  3: "三图",
  4: "四图",
  5: "五图",
  6: "六图",
};

export type StockChartSideTab = "settings" | "indicators" | "stocks";
export type StockChartPropsSubTab = "global" | "single" | "axis";

const field =
  "mt-1 block min-h-9 w-full min-w-0 rounded-md border border-fs-border bg-fs-bg px-2 text-xs text-fs-text focus:border-fs-accent focus:outline-none";

function legendOverrideValue(chart: StockChart): "inherit" | "bottom" | "top" | "hide" {
  if (chart.showLegend === false) return "hide";
  if (chart.legendPosition === "bottom") return "bottom";
  if (chart.legendPosition === "top") return "top";
  return "inherit";
}

function endLabelOverrideValue(chart: StockChart): "inherit" | "show" | "hide" {
  if (chart.showEndLabel === true) return "show";
  if (chart.showEndLabel === false) return "hide";
  return "inherit";
}

function uniqueTableMetricIds(columns: readonly ColumnSpec[], charts: readonly StockChart[]): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const push = (id: string) => {
    if (!seen.has(id) && isStockChartMetric(id)) {
      seen.add(id);
      ids.push(id);
    }
  };
  for (const col of columns) push(col.indicatorId);
  for (const c of charts) {
    push(c.primary.indicatorId);
    if (c.secondary) push(c.secondary.indicatorId);
  }
  return ids;
}

function metricKey(indicatorId: string, transform?: StockChartTransform): string {
  return transform ? `${indicatorId}::${transform}` : indicatorId;
}

function uniqueDerivedMetrics(
  derived: readonly StockChartDerivedMetric[] | undefined,
  charts: readonly StockChart[],
): StockChartDerivedMetric[] {
  const list: StockChartDerivedMetric[] = [];
  const seen = new Set<string>();
  for (const item of derived ?? []) {
    const key = metricKey(item.sourceIndicatorId, item.transform);
    if (!seen.has(key) && isStockChartMetric(item.sourceIndicatorId)) {
      seen.add(key);
      list.push(item);
    }
  }
  for (const c of charts) {
    for (const m of [c.primary, c.secondary]) {
      if (m?.transform) {
        const key = metricKey(m.indicatorId, m.transform);
        if (!seen.has(key) && isStockChartMetric(m.indicatorId)) {
          seen.add(key);
          list.push({
            id: `auto_${key.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
            sourceIndicatorId: m.indicatorId,
            transform: m.transform,
          });
        }
      }
    }
  }
  return list;
}

function SlotSwitcher({
  charts,
  activeIndex,
  effectiveLayout,
  onSelectSlot,
}: {
  charts: readonly StockChart[];
  activeIndex: number;
  effectiveLayout: StockChartLayout;
  onSelectSlot: (slotIndex: number) => void;
}) {
  const tr = useTr();
  if (effectiveLayout <= 1 && charts.length <= 1) return null;
  const count = Math.max(effectiveLayout, charts.length);
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-[11px]">
        <span className="font-semibold text-fs-text">{tr("当前编辑")}</span>
        <span className="text-[10px] text-fs-muted">{tr("点图卡也可切换")}</span>
      </div>
      <div className="grid grid-cols-3 gap-1">
        {Array.from({ length: count }, (_, idx) => {
          const item = charts[idx];
          const active = idx === activeIndex;
          return (
            <button
              key={item?.id ?? `slot-${idx}`}
              type="button"
              onClick={() => onSelectSlot(idx)}
              className={`min-w-0 truncate rounded-md border px-2 py-1 text-left transition ${
                active
                  ? "border-fs-accent bg-fs-accent-soft text-fs-accent-text"
                  : "border-fs-border bg-fs-bg text-fs-secondary hover:bg-fs-elevated"
              }`}
            >
              <span className="block text-[10px] opacity-75">{tr("图 {n}", { n: idx + 1 })}</span>
              <span className="block truncate text-[11px] font-medium">
                {item ? stockChartTitle(item, tr) : tr("空槽位")}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function StockChartSettings({
  chart,
  charts,
  activeIndex,
  effectiveLayout,
  onSelectSlot,
  onMoveChart,
  onChange,
  onRemove,
  onOpenIndicators,
}: {
  chart: StockChart;
  charts: readonly StockChart[];
  activeIndex: number;
  effectiveLayout: StockChartLayout;
  onSelectSlot: (slotIndex: number) => void;
  onMoveChart: (fromIndex: number, toIndex: number) => void;
  onChange: (chart: StockChart) => void;
  onRemove: () => void;
  onOpenIndicators: (axis: "primary" | "secondary") => void;
}) {
  const tr = useTr();
  const primary = getIndicator(chart.primary.indicatorId)!;
  const today = new Date().toISOString().slice(0, 10);
  const fiscal = chart.fiscalQuarter ?? recentFiscalQuarter(today);
  const frequencies = stockChartFrequencies(primary.id);
  const changeMetric = (axis: "primary" | "secondary", metric: StockChartMetric) =>
    onChange({ ...chart, [axis]: metric });
  const history = chart.mode === "history";
  const range = chart.primary.range ?? { kind: "preset", preset: "ytd" };
  const custom = range.kind === "custom" ? range : { kind: "custom" as const, ...chartWindow(today, 1) };

  const autoTitle = stockChartTitle({ ...chart, title: undefined }, tr);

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
      <SlotSwitcher
        charts={charts}
        activeIndex={activeIndex}
        effectiveLayout={effectiveLayout}
        onSelectSlot={onSelectSlot}
      />

      {/* 当前已绑定指标摘要（指标增删与双轴统一在「指标」页维护） */}
      <div className="rounded-md border border-fs-border bg-fs-elevated/35 p-2">
        <div className="mb-1 flex items-center justify-between text-[11px]">
          <span className="font-semibold text-fs-text">{tr("已选指标")}</span>
          <button
            type="button"
            onClick={() => onOpenIndicators("primary")}
            className="text-[11px] font-medium text-fs-accent-text hover:underline"
          >
            {tr("去「指标」页修改")}
          </button>
        </div>
        <div className="space-y-1 text-xs text-fs-text">
          <div className="flex items-center gap-1.5">
            <span className="shrink-0 rounded bg-fs-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-fs-accent-text">
              {tr("左轴")}
            </span>
            <span className="min-w-0 flex-1 truncate">{stockChartMetricLabel(chart.primary, tr)}</span>
          </div>
          {chart.secondary ? (
            <div className="flex items-center gap-1.5">
              <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                {tr("右轴")}
              </span>
              <span className="min-w-0 flex-1 truncate">{stockChartMetricLabel(chart.secondary, tr)}</span>
              <button
                type="button"
                aria-label={tr("移除右轴指标")}
                onClick={() => onChange({ ...chart, secondary: undefined })}
                className="shrink-0 rounded px-1 text-fs-muted hover:bg-fs-elevated hover:text-fs-text"
              >
                ×
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* 自定义标题 + 排序 */}
      <div className="space-y-2">
        <label className="block text-[11px] text-fs-muted">
          {tr("自定义标题")}
          <input
            type="text"
            maxLength={60}
            value={chart.title ?? ""}
            placeholder={autoTitle}
            onChange={(e) => onChange({ ...chart, title: e.target.value || undefined })}
            className={field}
          />
        </label>
        {charts.length > 1 ? (
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-fs-muted">{tr("位置排序")}</span>
            <button
              type="button"
              disabled={activeIndex <= 0}
              onClick={() => onMoveChart(activeIndex, activeIndex - 1)}
              className="ml-auto min-h-7 rounded border border-fs-border bg-fs-bg px-2 text-[11px] text-fs-text hover:bg-fs-elevated disabled:opacity-40"
            >
              {tr("前移")}
            </button>
            <button
              type="button"
              disabled={activeIndex >= charts.length - 1}
              onClick={() => onMoveChart(activeIndex, activeIndex + 1)}
              className="min-h-7 rounded border border-fs-border bg-fs-bg px-2 text-[11px] text-fs-text hover:bg-fs-elevated disabled:opacity-40"
            >
              {tr("后移")}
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

      {/* 比较方式 / 图例位置 */}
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
                  : {
                      ...chart,
                      mode,
                      primary: { ...chart.primary, transform: undefined },
                      secondary: undefined,
                      rebase: false,
                      style: "bar",
                    },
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
        <label className="block text-[11px] text-fs-muted">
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
  tableColumns,
  stocks,
  symbols,
  palette,
  activeSlotIndex,
  activeChart,
  indicatorAxis,
  onIndicatorAxisChange,
  onSelectSlot,
  onMoveChart,
  onBoardChange,
  onAssignMetricToSlot,
  onRemoveChart,
  onOpenIndicators,
  onPickStocks,
  onPickIndicators,
}: {
  sideTab: StockChartSideTab;
  propsSubTab: StockChartPropsSubTab;
  board: StockChartBoard;
  effectiveLayout: StockChartLayout;
  tableColumns: readonly ColumnSpec[];
  stocks: readonly PickedStock[];
  symbols: readonly string[];
  palette: readonly string[];
  activeSlotIndex: number;
  activeChart: StockChart | undefined;
  indicatorAxis: "primary" | "secondary";
  onIndicatorAxisChange: (axis: "primary" | "secondary") => void;
  onSelectSlot: (slotIndex: number) => void;
  onMoveChart: (fromIndex: number, toIndex: number) => void;
  onBoardChange: (board: StockChartBoard) => void;
  onAssignMetricToSlot: (slotIndex: number, metric: StockChartMetric, axis: "primary" | "secondary") => void;
  onRemoveChart: (id: string) => void;
  onOpenIndicators: (axis: "primary" | "secondary") => void;
  onPickStocks: () => void;
  onPickIndicators: () => void;
}) {
  const tr = useTr();
  const [fxOpenId, setFxOpenId] = useState<string | null>(null);

  const metricIds = useMemo(
    () => uniqueTableMetricIds(tableColumns, board.charts),
    [tableColumns, board.charts],
  );
  const derivedMetrics = useMemo(
    () => uniqueDerivedMetrics(board.derivedMetrics, board.charts),
    [board.derivedMetrics, board.charts],
  );

  const assignedMap = useMemo(() => {
    const map = new Map<string, string[]>();
    board.charts.forEach((c, i) => {
      const n = i + 1;
      const pKey = metricKey(c.primary.indicatorId, c.primary.transform);
      const pTag = c.secondary ? tr("图 {n} 左", { n }) : tr("图 {n}", { n });
      map.set(pKey, [...(map.get(pKey) ?? []), pTag]);
      if (c.secondary) {
        const sKey = metricKey(c.secondary.indicatorId, c.secondary.transform);
        const sTag = tr("图 {n} 右", { n });
        map.set(sKey, [...(map.get(sKey) ?? []), sTag]);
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
    const showEndLabel = board.showEndLabel ?? false;
    return (
      <div className="space-y-3 text-fs-secondary">
        <div className="rounded-lg border border-fs-border bg-fs-elevated/35 p-2.5">
          <div className="mb-2 text-[11px] font-semibold text-fs-text">{tr("图例与标注")}</div>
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
                checked={showEndLabel}
                onChange={(e) => onBoardChange({ ...board, showEndLabel: e.target.checked })}
              />
              {tr("显示末值标签")}
            </label>
          </div>
        </div>

        <div className="rounded-md border border-fs-border/90 bg-fs-elevated/70 p-2 text-[10.5px] leading-relaxed text-fs-muted">
          {tr("财季按各公司财年对齐，悬停查看实际财季截止日。股票配色在「股票」页统一调整，全图同步生效。")}
        </div>
      </div>
    );
  }

  if (sideTab === "settings" && propsSubTab === "axis") {
    if (!activeChart) {
      return (
        <div className="space-y-3 text-fs-secondary">
          <SlotSwitcher
            charts={board.charts}
            activeIndex={activeSlotIndex}
            effectiveLayout={effectiveLayout}
            onSelectSlot={onSelectSlot}
          />
          <div className="rounded-lg border border-dashed border-fs-border p-4 text-center text-xs text-fs-muted">
            {tr("此槽位暂无指标，请先在「指标」页分配指标。")}
          </div>
        </div>
      );
    }
    const parseNum = (raw: string): number | undefined => {
      if (!raw.trim()) return undefined;
      const n = Number(raw);
      return Number.isFinite(n) ? n : undefined;
    };
    return (
      <div className="space-y-3 text-fs-secondary">
        <SlotSwitcher
          charts={board.charts}
          activeIndex={activeSlotIndex}
          effectiveLayout={effectiveLayout}
          onSelectSlot={onSelectSlot}
        />
        <div className="rounded-lg border border-fs-border bg-fs-elevated/35 p-2.5 space-y-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-fs-text">{tr("左轴刻度范围")}</span>
            {activeChart.yMin != null || activeChart.yMax != null ? (
              <button
                type="button"
                onClick={() => updateChart({ ...activeChart, yMin: undefined, yMax: undefined })}
                className="text-[11px] text-fs-accent-text hover:underline"
              >
                {tr("恢复自动")}
              </button>
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="min-w-0 text-[11px] text-fs-muted">
              {tr("最小值")}
              <input
                type="number"
                step="any"
                placeholder={tr("自动")}
                value={activeChart.yMin ?? ""}
                onChange={(e) => updateChart({ ...activeChart, yMin: parseNum(e.target.value) })}
                className={field}
              />
            </label>
            <label className="min-w-0 text-[11px] text-fs-muted">
              {tr("最大值")}
              <input
                type="number"
                step="any"
                placeholder={tr("自动")}
                value={activeChart.yMax ?? ""}
                onChange={(e) => updateChart({ ...activeChart, yMax: parseNum(e.target.value) })}
                className={field}
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-xs text-fs-text">
            <input
              type="checkbox"
              className="accent-fs-accent"
              disabled={activeChart.style === "bar"}
              checked={Boolean(activeChart.yLog)}
              onChange={(e) => updateChart({ ...activeChart, yLog: e.target.checked || undefined })}
            />
            {tr("对数坐标（仅正值折线/面积图）")}
          </label>
          <label className="flex items-center justify-between gap-2 text-xs text-fs-muted">
            <span>{tr("末值标签")}</span>
            <select
              value={endLabelOverrideValue(activeChart)}
              onChange={(e) => {
                const v = e.target.value;
                updateChart({
                  ...activeChart,
                  showEndLabel: v === "inherit" ? undefined : v === "show",
                });
              }}
              className="min-h-7 rounded border border-fs-border bg-fs-bg px-2 text-xs text-fs-text"
            >
              <option value="inherit">{tr("跟随全图")}</option>
              <option value="show">{tr("显示")}</option>
              <option value="hide">{tr("隐藏")}</option>
            </select>
          </label>
        </div>
      </div>
    );
  }

  if (sideTab === "settings") {
    if (!activeChart) {
      return (
        <div className="space-y-3 text-fs-secondary">
          <SlotSwitcher
            charts={board.charts}
            activeIndex={activeSlotIndex}
            effectiveLayout={effectiveLayout}
            onSelectSlot={onSelectSlot}
          />
          <div className="rounded-lg border border-dashed border-fs-border p-4 text-center text-xs text-fs-muted">
            <p>{tr("此槽位暂无指标，请先在「指标」页分配指标。")}</p>
            <button
              type="button"
              onClick={() => onOpenIndicators("primary")}
              className="mt-2 min-h-8 rounded-md border border-fs-border bg-fs-bg px-3 text-xs font-medium text-fs-text hover:bg-fs-elevated"
            >
              {tr("去「指标」页分配")}
            </button>
          </div>
        </div>
      );
    }
    return (
      <StockChartSettings
        chart={activeChart}
        charts={board.charts}
        activeIndex={activeSlotIndex}
        effectiveLayout={effectiveLayout}
        onSelectSlot={onSelectSlot}
        onMoveChart={onMoveChart}
        onChange={updateChart}
        onRemove={() => onRemoveChart(activeChart.id)}
        onOpenIndicators={onOpenIndicators}
      />
    );
  }

  if (sideTab === "indicators") {
    const slotCount = Math.max(effectiveLayout, board.charts.length);
    const safeSlot = Math.min(Math.max(0, activeSlotIndex), slotCount - 1);
    const target = board.charts[safeSlot];
    const canRight = !!target && target.mode === "history";
    const effAxis = canRight ? indicatorAxis : "primary";
    const targetPrimaryKey = target ? metricKey(target.primary.indicatorId, target.primary.transform) : "";
    const targetSecondaryKey = target?.secondary
      ? metricKey(target.secondary.indicatorId, target.secondary.transform)
      : "";

    const visibleMetricIds = metricIds.filter((id) => {
      if (effAxis === "secondary" && target) {
        if (metricKey(id) === targetPrimaryKey) return false;
        if (!stockChartFrequencies(id).includes(target.frequency)) return false;
      }
      return true;
    });

    const visibleDerived = derivedMetrics.filter((item) => {
      if (effAxis === "secondary" && target) {
        if (metricKey(item.sourceIndicatorId, item.transform) === targetPrimaryKey) return false;
        if (!stockChartFrequencies(item.sourceIndicatorId).includes(target.frequency)) return false;
      }
      return true;
    });

    const handlePick = (indicatorId: string, transform?: StockChartTransform) => {
      onAssignMetricToSlot(safeSlot, { indicatorId, ...(transform ? { transform } : {}) }, effAxis);
    };

    const toggleDerived = (sourceIndicatorId: string, transform: StockChartTransform) => {
      const key = metricKey(sourceIndicatorId, transform);
      const current = board.derivedMetrics ?? [];
      const exists = current.find((d) => metricKey(d.sourceIndicatorId, d.transform) === key);
      if (exists) {
        removeDerived(exists);
        return;
      }
      if (current.length >= MAX_STOCK_CHART_DERIVED) return;
      const created: StockChartDerivedMetric = {
        id: `calc_${randomUUID().slice(0, 8)}`,
        sourceIndicatorId,
        transform,
      };
      onBoardChange({ ...board, derivedMetrics: [...current, created] });
    };

    const removeDerived = (item: StockChartDerivedMetric) => {
      const key = metricKey(item.sourceIndicatorId, item.transform);
      const nextDerived = (board.derivedMetrics ?? []).filter(
        (d) => metricKey(d.sourceIndicatorId, d.transform) !== key,
      );
      const nextCharts = board.charts.map((c) => {
        let next = c;
        if (metricKey(next.primary.indicatorId, next.primary.transform) === key) {
          next = chartWithMetric(next, { ...next.primary, transform: undefined });
        }
        if (next.secondary && metricKey(next.secondary.indicatorId, next.secondary.transform) === key) {
          next = { ...next, secondary: undefined };
        }
        return next;
      });
      onBoardChange({
        ...board,
        charts: nextCharts,
        derivedMetrics: nextDerived.length ? nextDerived : undefined,
      });
    };

    return (
      <div className="space-y-2.5 text-fs-secondary">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-semibold text-fs-text">
            {tr("表格已选指标")} ({visibleMetricIds.length})
          </span>
          <button
            type="button"
            onClick={onPickIndicators}
            className="text-[11px] font-medium text-fs-accent-text hover:underline"
          >
            {tr("去表格增删")}
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            aria-label={tr("目标图表")}
            value={safeSlot}
            onChange={(e) => onSelectSlot(Number(e.target.value))}
            className="min-h-8 min-w-0 flex-1 rounded-md border border-fs-border bg-fs-bg px-2 text-xs text-fs-text"
          >
            {Array.from({ length: slotCount }, (_, idx) => {
              const c = board.charts[idx];
              return (
                <option key={c?.id ?? `slot-${idx}`} value={idx}>
                  {tr("图 {n}", { n: idx + 1 })} · {c ? stockChartTitle(c, tr) : tr("空槽位")}
                </option>
              );
            })}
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

        {target && effAxis === "secondary" ? (
          <p className="text-[10.5px] text-fs-muted">
            {tr("已按「图 {n}」当前频率过滤兼容的右轴指标。", { n: safeSlot + 1 })}
          </p>
        ) : null}

        {visibleMetricIds.length ? (
          <div className="divide-y divide-fs-border/70 rounded-md border border-fs-border bg-fs-bg">
            {visibleMetricIds.map((id) => {
              const def = getIndicator(id);
              const tags = assignedMap.get(metricKey(id)) ?? [];
              const checked =
                !!target && (effAxis === "secondary" ? targetSecondaryKey === id : targetPrimaryKey === id);
              const canDerive = stockChartFrequencies(id).length > 0;
              const fxOpen = fxOpenId === id;
              return (
                <div key={id}>
                  <div
                    className={`flex items-center gap-1 pr-1.5 transition ${
                      checked ? "bg-fs-accent-soft/70" : "hover:bg-fs-elevated"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handlePick(id)}
                      className={`flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left text-xs ${
                        checked ? "font-medium text-fs-accent-text" : "text-fs-text"
                      }`}
                    >
                      <input
                        type="checkbox"
                        readOnly
                        tabIndex={-1}
                        checked={checked}
                        className="pointer-events-none accent-fs-accent"
                      />
                      <span className="min-w-0 flex-1 truncate">{tr(def?.label ?? id)}</span>
                      {tags.map((tag) => (
                        <span
                          key={tag}
                          className="shrink-0 rounded bg-fs-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-fs-accent-text"
                        >
                          {tag}
                        </span>
                      ))}
                    </button>
                    {canDerive ? (
                      <button
                        type="button"
                        aria-expanded={fxOpen}
                        aria-label={tr("基于 {name} 生成计算指标", { name: tr(def?.label ?? id) })}
                        title={tr("生成同比、环比或变化值指标")}
                        onClick={() => setFxOpenId(fxOpen ? null : id)}
                        className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] leading-4 transition ${
                          fxOpen
                            ? "border-fs-accent bg-fs-accent-soft font-semibold text-fs-accent-text"
                            : "border-fs-border bg-fs-bg text-fs-muted hover:border-fs-accent/50 hover:text-fs-accent-text"
                        }`}
                      >
                        fx
                      </button>
                    ) : null}
                  </div>
                  {fxOpen ? (
                    <div className="flex flex-wrap gap-1 border-t border-fs-border/60 bg-fs-elevated/55 px-2.5 py-1.5">
                      {STOCK_CHART_TRANSFORMS.map((op) => {
                        const added = derivedMetrics.some(
                          (d) => d.sourceIndicatorId === id && d.transform === op,
                        );
                        return (
                          <button
                            key={op}
                            type="button"
                            onClick={() => toggleDerived(id, op)}
                            className={`rounded border px-2 py-0.5 text-[10.5px] font-medium transition ${
                              added
                                ? "border-fs-accent bg-fs-accent-soft text-fs-accent-text"
                                : "border-fs-border bg-fs-bg text-fs-secondary hover:border-fs-accent/50 hover:text-fs-text"
                            }`}
                          >
                            {added ? "✓ " : "+ "}
                            {tr(STOCK_CHART_TRANSFORM_LABELS[op])}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-md border border-dashed border-fs-border p-3 text-center text-xs text-fs-muted">
            <p>{tr("表格中暂无可用于画图的指标。")}</p>
            <button
              type="button"
              onClick={onPickIndicators}
              className="mt-2 min-h-8 rounded-md border border-fs-border bg-fs-bg px-3 text-xs font-medium text-fs-text hover:bg-fs-elevated"
            >
              {tr("去表格添加指标")}
            </button>
          </div>
        )}

        {/* 计算指标分组 */}
        <div className="pt-1">
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="font-semibold text-fs-text">
              {tr("计算指标")} ({visibleDerived.length})
            </span>
            <span className="text-[10px] text-fs-muted">{tr("可分配到任意图")}</span>
          </div>
          {visibleDerived.length ? (
            <div className="divide-y divide-fs-border/70 rounded-md border border-fs-border bg-fs-bg">
              {visibleDerived.map((item) => {
                const key = metricKey(item.sourceIndicatorId, item.transform);
                const tags = assignedMap.get(key) ?? [];
                const checked =
                  !!target && (effAxis === "secondary" ? targetSecondaryKey === key : targetPrimaryKey === key);
                const name = stockChartMetricLabel(
                  { indicatorId: item.sourceIndicatorId, transform: item.transform },
                  tr,
                );
                return (
                  <div
                    key={item.id}
                    className={`flex items-center gap-1 pr-1.5 transition ${
                      checked ? "bg-fs-accent-soft/70" : "hover:bg-fs-elevated"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handlePick(item.sourceIndicatorId, item.transform)}
                      className={`flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left text-xs ${
                        checked ? "font-medium text-fs-accent-text" : "text-fs-text"
                      }`}
                    >
                      <input
                        type="checkbox"
                        readOnly
                        tabIndex={-1}
                        checked={checked}
                        className="pointer-events-none accent-fs-accent"
                      />
                      <span className="min-w-0 flex-1 truncate">{name}</span>
                      {tags.map((tag) => (
                        <span
                          key={tag}
                          className="shrink-0 rounded bg-fs-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-fs-accent-text"
                        >
                          {tag}
                        </span>
                      ))}
                    </button>
                    <button
                      type="button"
                      aria-label={tr("删除计算指标 {name}", { name })}
                      onClick={() => removeDerived(item)}
                      className="shrink-0 rounded px-1.5 py-0.5 text-fs-muted hover:bg-fs-elevated hover:text-fs-text"
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="rounded-md border border-dashed border-fs-border/90 px-2.5 py-2 text-[11px] text-fs-muted">
              {tr("点击上方任意指标右侧的 fx 按钮，即可生成同比、环比或变化值指标并分配到任意图。")}
            </p>
          )}
        </div>
      </div>
    );
  }

  // sideTab === "stocks"（表格已添加股票勾选 + 全局曲线配色）
  const toggleSymbol = (symbol: string) => {
    if (symbols.includes(symbol)) {
      onBoardChange({ ...board, symbols: symbols.filter((item) => item !== symbol) });
    } else if (symbols.length < MAX_STOCK_CHART_SYMBOLS) {
      onBoardChange({ ...board, symbols: [...symbols, symbol] });
    }
  };

  const setGlobalColor = (symbol: string, color: string) => {
    const colors = { ...board.colors, [symbol]: color };
    if (Object.keys(colors).length > MAX_STOCK_CHART_SYMBOLS) {
      for (const key of Object.keys(colors)) if (!symbols.includes(key)) delete colors[key];
    }
    // Clear any legacy per-chart override for this symbol so global color applies uniformly.
    const nextCharts = board.charts.map((c) => {
      if (!c.colors || !Object.hasOwn(c.colors, symbol)) return c;
      const rest = { ...c.colors };
      delete rest[symbol];
      return { ...c, colors: Object.keys(rest).length ? rest : undefined };
    });
    onBoardChange({ ...board, colors, charts: nextCharts });
  };

  return (
    <div className="space-y-2.5 text-fs-secondary">
      <div className="flex items-center justify-between text-[11px]">
        <span className="font-semibold text-fs-text">
          {tr("表格已选股票")} ({symbols.length}/{MAX_STOCK_CHART_SYMBOLS})
        </span>
        <button
          type="button"
          onClick={onPickStocks}
          className="text-[11px] font-medium text-fs-accent-text hover:underline"
        >
          {tr("去表格增删")}
        </button>
      </div>
      {stocks.length ? (
        <div className="divide-y divide-fs-border/70 rounded-md border border-fs-border bg-fs-bg">
          {stocks.map(({ symbol, name }) => {
            const checked = symbols.includes(symbol);
            const disabled = !checked && symbols.length >= MAX_STOCK_CHART_SYMBOLS;
            const color = stockChartColor(symbol, palette, undefined, board.colors);
            return (
              <div
                key={symbol}
                className={`flex items-center gap-1 pr-2 transition ${
                  checked ? "bg-fs-accent-soft/50" : "hover:bg-fs-elevated"
                }`}
              >
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => toggleSymbol(symbol)}
                  className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left text-xs text-fs-text disabled:opacity-45"
                >
                  <input
                    type="checkbox"
                    readOnly
                    tabIndex={-1}
                    checked={checked}
                    className="pointer-events-none accent-fs-accent"
                  />
                  <span className="font-semibold text-fs-text">{symbol}</span>
                  {name !== symbol ? (
                    <span className="min-w-0 flex-1 truncate text-[11px] text-fs-muted">{name}</span>
                  ) : (
                    <span className="flex-1" />
                  )}
                </button>
                {checked ? (
                  <input
                    type="color"
                    aria-label={tr("{symbol} 的图表颜色", { symbol })}
                    title={tr("调整 {symbol} 全局曲线颜色", { symbol })}
                    value={color}
                    onChange={(e) => setGlobalColor(symbol, e.target.value)}
                    className="h-5 w-6 shrink-0 cursor-pointer rounded border border-fs-border bg-transparent"
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-md border border-dashed border-fs-border p-3 text-center text-xs text-fs-muted">
          <p>{tr("表格中暂无已添加的股票。")}</p>
          <button
            type="button"
            onClick={onPickStocks}
            className="mt-2 min-h-8 rounded-md border border-fs-border bg-fs-bg px-3 text-xs font-medium text-fs-text hover:bg-fs-elevated"
          >
            {tr("去表格选股")}
          </button>
        </div>
      )}
    </div>
  );
}
