"use client";
import { US_FISCAL_VIEW_IDS, US_FISCAL_VIEW_LABELS, type UsFiscalViewId } from "@/lib/data/usFiscalViewTypes";

import { startTransition, useEffect, useRef, useState, type DragEvent } from "react";
import { unifiedSeriesDisplayName } from "@/lib/data/macroCatalog";
import {
  moveMacroKeyRelative,
  orderMacroKeysByPayload,
  orderMacroSeriesByKey,
  type MacroSlotAssignment,
} from "@/lib/macroPartition";
import type {
  MacroChartDisplayConfig,
  MacroChartSlotMode,
  MacroSeriesAxis,
  MacroSeriesChartType,
  MacroSeriesVisualConfig,
  MacroSeriesVisualConfigMap,
} from "@/lib/macroChartOption";
import {
  defaultMacroSeriesColor,
  seasonalDataYears,
  selectSeasonalYears,
  effectiveMacroLayoutMode,
  isAltMacroSlotMode,
  resolveSlotSeasonalYearCount,
} from "@/lib/macroChartOption";
import { MacroChartAxisSettings } from "@/components/MacroChartAxisSettings";
import type { MacroPayload } from "@/lib/data/types";
import { useTr } from "@/i18n/TextProvider";

const DRAG_TYPE = "application/x-finance-macro-key";

export type MacroChartPropsTab = "global" | "single" | "axis";

export type MacroChartIndicatorAssignmentProps = {
  layoutMode: 1 | 2 | 3 | 4 | 5 | 6;
  selectedKeys: Set<string>;
  displayLabelByKey?: Map<string, string>;
  slotAssignment: MacroSlotAssignment;
  onAssign: (key: string, slot: number | null) => void;
  seriesVisualMap: MacroSeriesVisualConfigMap;
  onUpdateSeriesVisual: (
    key: string,
    patch: Partial<MacroSeriesVisualConfig>,
  ) => void;
  displayConfig: MacroChartDisplayConfig;
  onUpdateDisplayConfig: (patch: Partial<MacroChartDisplayConfig>) => void;
  /** 数据中的可选年份（饼图） */
  availableYears?: string[];
  /** 轴设置页：用于按图槽计算自动范围 */
  chartPayload?: MacroPayload | null;
  tab: MacroChartPropsTab;
};

const CHART_TYPES: Array<{ value: MacroSeriesChartType; label: string }> = [
  { value: "line", label: "折线" },
  { value: "dashedLine", label: "虚线" },
  { value: "area", label: "面积" },
  { value: "stackArea", label: "堆叠面积" },
  { value: "stepLine", label: "阶梯线" },
  { value: "bar", label: "柱状" },
  { value: "stackBar", label: "堆叠柱状" },
  { value: "scatter", label: "散点" },
];

function BufferedNumberInput({
  value,
  min,
  max,
  step,
  onCommit,
  className,
  title,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onCommit: (next: number) => void;
  className?: string;
  title?: string;
}) {
  const [draft, setDraft] = useState(() => String(value));
  const focusedRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const pendingRef = useRef<number | null>(null);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(String(value));
    }
  }, [value]);

  useEffect(() => {
    return () => {
      if (timerRef.current != null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const flush = () => {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (pendingRef.current != null) {
      const next = pendingRef.current;
      pendingRef.current = null;
      startTransition(() => onCommitRef.current(next));
    }
  };

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft}
      title={title}
      className={className}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onBlur={() => {
        focusedRef.current = false;
        flush();
        setDraft(String(pendingRef.current ?? value));
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          flush();
        }
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const parsed = Number.parseFloat(raw);
        if (!Number.isFinite(parsed)) return;
        const clamped = Math.max(min, Math.min(max, parsed));
        pendingRef.current = clamped;
        if (timerRef.current != null) {
          window.clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          if (pendingRef.current != null) {
            const next = pendingRef.current;
            pendingRef.current = null;
            startTransition(() => onCommitRef.current(next));
          }
        }, 90);
      }}
    />
  );
}

/** 图形属性 · 指标选择：按图槽位与「待选集」拖拽分配 */
export function MacroChartIndicatorAssignment({
  layoutMode,
  selectedKeys,
  displayLabelByKey,
  slotAssignment,
  onAssign,
  seriesVisualMap,
  onUpdateSeriesVisual,
  displayConfig,
  onUpdateDisplayConfig,
  availableYears = [],
  chartPayload = null,
  tab,
}: MacroChartIndicatorAssignmentProps) {
  const tr = useTr();
  const [dragOver, setDragOver] = useState<
    | { kind: "slot"; slot: number }
    | { kind: "indicator"; slot: number; key: string; edge: "before" | "after" }
    | { kind: "pool" }
    | null
  >(null);

  const keysList = orderMacroKeysByPayload([...selectedKeys], chartPayload);

  function resolvedSlot(key: string): number | null {
    const cap = Math.max(0, layoutMode - 1);
    const raw = slotAssignment[key];
    if (raw === null) return null;
    if (raw === undefined || Number.isNaN(raw)) return 0;
    return Math.min(cap, Math.max(0, Math.floor(raw)));
  }

  const bySlot: string[][] = Array.from({ length: layoutMode }, () => []);
  const pool: string[] = [];

  for (const key of keysList) {
    const r = resolvedSlot(key);
    if (r === null) {
      pool.push(key);
    } else {
      bySlot[r]?.push(key);
    }
  }
  for (let slot = 0; slot < bySlot.length; slot += 1) {
    bySlot[slot] = orderMacroSeriesByKey(
      bySlot[slot].map((key) => ({ key })),
      displayConfig.slotSeriesOrder?.[slot],
    ).map(({ key }) => key);
  }

  function startDrag(key: string) {
    return (e: DragEvent) => {
      e.dataTransfer.setData(DRAG_TYPE, key);
      e.dataTransfer.effectAllowed = "move";
      setDragOver(null);
    };
  }

  function updateSlotOrder(slot: number, keys: string[]) {
    onUpdateDisplayConfig({
      slotSeriesOrder: {
        ...displayConfig.slotSeriesOrder,
        [slot]: keys,
      },
    });
  }

  function assignToSlotEnd(key: string, slot: number) {
    if (slotMode(slot) === "seasonal") {
      for (const existingKey of bySlot[slot]) {
        if (existingKey !== key) onAssign(existingKey, null);
      }
    }
    onAssign(key, slot);
    updateSlotOrder(slot, [...bySlot[slot].filter((item) => item !== key), key]);
  }

  function dragProps(
    dropTarget: { kind: "slot"; slot: number } | { kind: "pool" },
  ) {
    return {
      onDragOver: (e: DragEvent) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setDragOver(dropTarget);
      },
      onDragLeave: () => setDragOver(null),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        setDragOver(null);
        const key = e.dataTransfer.getData(DRAG_TYPE);
        if (!key || !selectedKeys.has(key)) return;
        if (dropTarget.kind === "slot") {
          assignToSlotEnd(key, dropTarget.slot);
        } else {
          onAssign(key, null);
        }
      },
    };
  }

  function dropActive(
    target: { kind: "slot"; slot: number } | { kind: "pool" },
  ): boolean {
    if (!dragOver) return false;
    if (target.kind === "pool") return dragOver.kind === "pool";
    return dragOver.kind !== "pool" && dragOver.slot === target.slot;
  }

  function indicatorDragProps(slot: number, targetKey: string) {
    return {
      onDragOver: (e: DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        const rect = e.currentTarget.getBoundingClientRect();
        const edge = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
        setDragOver({ kind: "indicator", slot, key: targetKey, edge });
      },
      onDrop: (e: DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.stopPropagation();
        const key = e.dataTransfer.getData(DRAG_TYPE);
        const rect = e.currentTarget.getBoundingClientRect();
        const edge = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
        setDragOver(null);
        if (!key || !selectedKeys.has(key)) return;
        if (slotMode(slot) === "seasonal") {
          assignToSlotEnd(key, slot);
          return;
        }
        onAssign(key, slot);
        updateSlotOrder(slot, moveMacroKeyRelative(bySlot[slot], key, targetKey, edge));
      },
    };
  }

  function parseIntSafe(v: string, fallback: number): number {
    const n = Number.parseInt(v, 10);
    return Number.isFinite(n) ? n : fallback;
  }

  function displayNameForKey(key: string): string {
    const fromCatalog = displayLabelByKey?.get(key)?.trim();
    if (fromCatalog) return fromCatalog;
    return unifiedSeriesDisplayName(key);
  }

  function slotMode(slot: number): MacroChartSlotMode {
    return displayConfig.slotModes?.[slot] ?? "timeSeries";
  }

  function ensureSeasonalSingleIndicator(slot: number, keepKey?: string) {
    for (const k of bySlot[slot]) {
      if (k !== keepKey) onAssign(k, null);
    }
  }

  function setSlotMode(slot: number, mode: MacroChartSlotMode) {
    if (mode === "seasonal") {
      ensureSeasonalSingleIndicator(slot, bySlot[slot][0]);
    }
    const nextModes = { ...displayConfig.slotModes, [slot]: mode };
    const patch: Partial<MacroChartDisplayConfig> = { slotModes: nextModes };
    if (
      (mode === "pie" || mode === "waterfall" || mode === "radar") &&
      availableYears.length > 0
    ) {
      if (mode === "pie") {
        const currentYear = displayConfig.slotPieYears?.[slot];
        if (!currentYear || !availableYears.includes(currentYear)) {
          patch.slotPieYears = {
            ...displayConfig.slotPieYears,
            [slot]: availableYears[0],
          };
        }
      } else if (mode === "waterfall") {
        const currentYear = displayConfig.slotWaterfallYears?.[slot];
        if (!currentYear || !availableYears.includes(currentYear)) {
          patch.slotWaterfallYears = {
            ...displayConfig.slotWaterfallYears,
            [slot]: availableYears[0],
          };
        }
      } else if (mode === "radar") {
        const currentYear = displayConfig.slotRadarYears?.[slot];
        if (!currentYear || !availableYears.includes(currentYear)) {
          patch.slotRadarYears = {
            ...displayConfig.slotRadarYears,
            [slot]: availableYears[0],
          };
        }
      }
    }
    onUpdateDisplayConfig(patch);
  }

  function seasonalYearControls(slot: number) {
    const key = bySlot[slot]?.[0];
    const series = key && chartPayload?.series.find((item) => (item.key ?? item.name) === key);
    const years = series && chartPayload ? seasonalDataYears(chartPayload.categories, series.data) : [];
    const saved = displayConfig.slotSeasonalYearRanges?.[slot];
    const defaults = selectSeasonalYears(years, resolveSlotSeasonalYearCount(displayConfig.slotSeasonalYearCount, slot));
    const start = saved?.start ?? defaults[0] ?? "";
    const end = saved?.end ?? defaults.at(-1) ?? "";

    function yearSelect(edge: "start" | "end", label: string) {
      const value = edge === "start" ? start : end;
      return (
        <select
          aria-label={label}
          title={label}
          className={`${ctrlSelect} min-w-16`}
          value={value}
          disabled={!years.length}
          onChange={(event) => {
            const year = event.target.value;
            const range = edge === "start"
              ? { start: year, end: year > end ? year : end }
              : { start: year < start ? year : start, end: year };
            onUpdateDisplayConfig({
              slotSeasonalYearRanges: { ...displayConfig.slotSeasonalYearRanges, [slot]: range },
            });
          }}
        >
          {!years.includes(value) && <option value={value} disabled>{value || "—"}</option>}
          {years.map((year) => <option key={year} value={year}>{year}</option>)}
        </select>
      );
    }

    return (
      <div className="flex shrink-0 items-center gap-1 text-[11px] text-fs-muted">
        {yearSelect("start", tr("开始年份"))}
        {tr("至")}
        {yearSelect("end", tr("结束年份"))}
      </div>
    );
  }

  function setSlotPieYear(slot: number, year: string) {
    onUpdateDisplayConfig({
      slotPieYears: { ...displayConfig.slotPieYears, [slot]: year },
    });
  }

  function setSlotWaterfallYear(slot: number, year: string) {
    onUpdateDisplayConfig({
      slotWaterfallYears: { ...displayConfig.slotWaterfallYears, [slot]: year },
    });
  }

  function setSlotRadarYear(slot: number, year: string) {
    onUpdateDisplayConfig({
      slotRadarYears: { ...displayConfig.slotRadarYears, [slot]: year },
    });
  }

  function slotModeHint(mode: MacroChartSlotMode, count: number): string | null {
    if (mode === "usFiscal") return tr("自动读取美国财政官方数据；选择分析图，无需拖入指标");
    if (mode === "cpiMomMatrix" || mode === "cnCpiMomMatrix") {
      return tr("此模式使用固定 CPI 分项目录，无需拖入指标");
    }
    if (mode === "cotReport") return tr("此模式使用 CFTC 管理基金持仓报告，无需拖入指标");
    if (mode === "waterfall" && count < 2) return tr("瀑布图至少 2 个指标（首项起点，末项合计）");
    if (mode === "heatmap" && count < 2) return tr("热力图至少 2 个指标");
    if (mode === "xyScatter" && count !== 2) return tr("XY 散点需要恰好 2 个指标（第 1=X，第 2=Y）");
    if (mode === "boxplot" && count < 1) return tr("箱线图至少 1 个指标");
    if (mode === "radar" && count < 3) return tr("雷达图至少 3 个指标");
    if (mode === "seasonal" && count > 1) return tr("季节图仅支持 1 个指标");
    return null;
  }

  const hiddenSlotCount = Array.from({ length: layoutMode }, (_, slot) => slot).filter(
    (slot) => displayConfig.slotHidden?.[slot] === true,
  ).length;

  function slotHidden(slot: number): boolean {
    return displayConfig.slotHidden?.[slot] === true;
  }

  function setSlotHidden(slot: number, hidden: boolean) {
    onUpdateDisplayConfig({
      slotHidden: { ...displayConfig.slotHidden, [slot]: hidden },
    });
  }

  function slotShowTitle(slot: number): boolean {
    return displayConfig.slotShowTitles?.[slot] ?? true;
  }

  function setSlotShowTitle(slot: number, show: boolean) {
    onUpdateDisplayConfig({
      slotShowTitles: { ...displayConfig.slotShowTitles, [slot]: show },
    });
  }

  function slotShowEndLabels(slot: number): boolean {
    const explicit = displayConfig.slotShowEndLabels?.[slot];
    if (typeof explicit === "boolean") return explicit;
    return bySlot[slot].some((key) => seriesVisualMap[key]?.showEndLabel === true);
  }

  function setSlotShowEndLabels(slot: number, show: boolean) {
    onUpdateDisplayConfig({
      slotShowEndLabels: { ...displayConfig.slotShowEndLabels, [slot]: show },
    });
  }

  function setSlotTitle(slot: number, text: string) {
    onUpdateDisplayConfig({
      slotTitles: { ...displayConfig.slotTitles, [slot]: text },
    });
  }

  const ctrlSelect =
    "shrink-0 rounded border border-fs-border bg-fs-elevated px-1 py-0.5 text-[11px] text-fs-text";
  const ctrlNum =
    "w-10 shrink-0 rounded border border-fs-border bg-fs-elevated px-1 py-0.5 text-center text-[11px] text-fs-text";

  return (
    <div className="flex flex-col gap-3">
      {tab === "axis" ? (
        chartPayload ? (
          <MacroChartAxisSettings
            layoutMode={layoutMode}
            payload={chartPayload}
            slotAssignment={slotAssignment}
            seriesVisualMap={seriesVisualMap}
            displayConfig={displayConfig}
            onUpdateDisplayConfig={onUpdateDisplayConfig}
          />
        ) : (
          <p className="text-[11px] text-fs-muted">{tr("暂无图表数据，无法设置坐标轴范围。")}</p>
        )
      ) : tab === "global" ? (
        <>
      <div className="rounded-lg border border-fs-border bg-fs-elevated/35 px-2 py-2">
        <div className="mb-1 text-[11px] font-medium text-fs-muted">{tr("图例与交互")}</div>
        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <label className="flex items-center gap-1.5 text-fs-secondary">
            <input
              type="checkbox"
              checked={displayConfig.showLegend}
              onChange={(e) => onUpdateDisplayConfig({ showLegend: e.target.checked })}
              className="accent-fs-accent"
            />{tr("显示图例")}</label>
          <label className="flex items-center gap-1.5 text-fs-secondary">
            <input
              type="checkbox"
              checked={displayConfig.showTooltip}
              onChange={(e) => onUpdateDisplayConfig({ showTooltip: e.target.checked })}
              className="accent-fs-accent"
            />{tr("十字线提示")}</label>
          <label className="text-fs-muted">{tr("图例位置")}<select
              value={displayConfig.legendPosition}
              onChange={(e) =>
                onUpdateDisplayConfig({
                  legendPosition: e.target.value as MacroChartDisplayConfig["legendPosition"],
                })
              }
              className="ml-1 rounded border border-fs-border bg-fs-elevated px-1 py-0.5 text-[10px] text-fs-text"
            >
              <option value="bottom">{tr("底部")}</option>
              <option value="top">{tr("顶部")}</option>
            </select>
          </label>
          <label className="text-fs-muted">{tr("末值小数位")}<input
              type="number"
              min={0}
              max={6}
              value={displayConfig.endLabelDecimals}
              onChange={(e) =>
                onUpdateDisplayConfig({
                  endLabelDecimals: Math.max(0, Math.min(6, parseIntSafe(e.target.value, 2))),
                })
              }
              className="ml-1 w-12 rounded border border-fs-border bg-fs-elevated px-1 py-0.5 text-[10px] text-fs-text"
            />
          </label>
        </div>
      </div>

      <div className="rounded-lg border border-fs-border bg-fs-elevated/35 px-2 py-2">
        <div className="mb-1 text-[11px] font-medium text-fs-muted">{tr("坐标与网格")}</div>
        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <label className="flex items-center gap-1.5 text-fs-secondary">
            <input
              type="checkbox"
              checked={displayConfig.showGridLines}
              onChange={(e) => onUpdateDisplayConfig({ showGridLines: e.target.checked })}
              className="accent-fs-accent"
            />{tr("显示网格线")}</label>
          <label className="flex items-center gap-1.5 text-fs-secondary">
            <input
              type="checkbox"
              checked={displayConfig.lineSmooth}
              onChange={(e) => onUpdateDisplayConfig({ lineSmooth: e.target.checked })}
              className="accent-fs-accent"
            />{tr("线条平滑")}</label>
          <label className="text-fs-muted">{tr("X轴旋转")}<input
              type="number"
              min={0}
              max={80}
              value={displayConfig.xLabelRotate}
              onChange={(e) =>
                onUpdateDisplayConfig({
                  xLabelRotate: Math.max(0, Math.min(80, parseIntSafe(e.target.value, 30))),
                })
              }
              className="ml-1 w-12 rounded border border-fs-border bg-fs-elevated px-1 py-0.5 text-[10px] text-fs-text"
            />
          </label>
          <label className="text-fs-muted">{tr("X轴字号")}<input
              type="number"
              min={8}
              max={16}
              value={displayConfig.xLabelFontSize}
              onChange={(e) =>
                onUpdateDisplayConfig({
                  xLabelFontSize: Math.max(8, Math.min(16, parseIntSafe(e.target.value, 11))),
                })
              }
              className="ml-1 w-12 rounded border border-fs-border bg-fs-elevated px-1 py-0.5 text-[10px] text-fs-text"
            />
          </label>
          <label className="text-fs-muted">{tr("Y轴字号")}<input
              type="number"
              min={8}
              max={16}
              value={displayConfig.yLabelFontSize}
              onChange={(e) =>
                onUpdateDisplayConfig({
                  yLabelFontSize: Math.max(8, Math.min(16, parseIntSafe(e.target.value, 11))),
                })
              }
              className="ml-1 w-12 rounded border border-fs-border bg-fs-elevated px-1 py-0.5 text-[10px] text-fs-text"
            />
          </label>
        </div>
      </div>

      <div className="rounded-lg border border-fs-border bg-fs-elevated/35 px-2 py-2">
        <div className="mb-1 text-[11px] font-medium text-fs-muted">{tr("图形默认样式")}</div>
        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <label className="flex items-center gap-1.5 text-fs-secondary">
            <input
              type="checkbox"
              checked={displayConfig.showSymbols}
              onChange={(e) => onUpdateDisplayConfig({ showSymbols: e.target.checked })}
              className="accent-fs-accent"
            />{tr("显示拐点")}</label>
          <label className="text-fs-muted">{tr("线宽")}<BufferedNumberInput
              min={1}
              max={5}
              step={0.1}
              value={displayConfig.lineWidth}
              onCommit={(next) =>
                onUpdateDisplayConfig({
                  lineWidth: Math.max(1, Math.min(5, Math.round(next * 10) / 10)),
                })
              }
              className="ml-1 w-14 rounded border border-fs-border bg-fs-elevated px-1 py-0.5 text-[10px] text-fs-text"
            />
          </label>
          <label className="text-fs-muted">{tr("面积透明度")}<BufferedNumberInput
              min={0.05}
              max={1}
              step={0.05}
              value={displayConfig.areaOpacity}
              onCommit={(next) =>
                onUpdateDisplayConfig({
                  areaOpacity: Math.max(0.05, Math.min(1, Math.round(next * 100) / 100)),
                })
              }
              className="ml-1 w-14 rounded border border-fs-border bg-fs-elevated px-1 py-0.5 text-[10px] text-fs-text"
            />
          </label>
          <label className="text-fs-muted">{tr("柱宽")}<BufferedNumberInput
              min={2}
              max={40}
              step={1}
              value={displayConfig.barMaxWidth}
              onCommit={(next) =>
                onUpdateDisplayConfig({
                  barMaxWidth: Math.max(2, Math.min(40, Math.round(next))),
                })
              }
              className="ml-1 w-12 rounded border border-fs-border bg-fs-elevated px-1 py-0.5 text-[10px] text-fs-text"
            />
          </label>
          <label className="text-fs-muted">{tr("点大小")}<BufferedNumberInput
              min={2}
              max={16}
              step={1}
              value={displayConfig.symbolSize}
              onCommit={(next) =>
                onUpdateDisplayConfig({
                  symbolSize: Math.max(2, Math.min(16, Math.round(next))),
                })
              }
              className="ml-1 w-12 rounded border border-fs-border bg-fs-elevated px-1 py-0.5 text-[10px] text-fs-text"
            />
          </label>
        </div>
      </div>
        </>
      ) : (
        <>
      <div
        {...dragProps({ kind: "pool" })}
        className={`rounded-md border border-dashed px-2 py-2 transition-colors ${
          dropActive({ kind: "pool" })
            ? "border-amber-500 bg-amber-950/25"
            : "border-fs-border bg-fs-elevated"
        }`}
      >
        <div className="mb-1.5 flex items-start justify-between gap-2">
          <span className="shrink-0 text-[11px] font-medium text-fs-muted">{tr("待选集")}</span>
          <p className="min-w-0 flex-1 text-right text-[11px] leading-relaxed text-fs-secondary">{tr("拖指标到各图绘制；拖到待选集则不绘制。")}{hiddenSlotCount > 0
              ? tr("已关闭 {hiddenSlotCount} 图，当前按 {v1} 图布局绘制。", { hiddenSlotCount, v1: effectiveMacroLayoutMode(layoutMode, layoutMode - hiddenSlotCount) })
              : ""}
          </p>
        </div>
        <div className="flex min-h-[24px] flex-wrap gap-1">
          {pool.length === 0 ? (
            <span className="text-[11px] text-fs-secondary">{tr("无")}</span>
          ) : (
            pool.map((key) => (
              <button
                key={key}
                type="button"
                draggable
                onDragStart={startDrag(key)}
                className="cursor-grab rounded border border-fs-border bg-fs-bg px-1.5 py-0.5 text-left text-[11px] text-fs-secondary active:cursor-grabbing"
                title={key}
              >
                {displayNameForKey(key)}
              </button>
            ))
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {Array.from({ length: layoutMode }, (_, slot) => (
          <div
            key={slot}
            {...dragProps({ kind: "slot", slot })}
            className={`rounded-md border px-2 py-1.5 transition-colors ${
              dropActive({ kind: "slot", slot })
                ? "border-fs-accent bg-fs-accent-soft"
                : slotHidden(slot)
                  ? "border-dashed border-fs-border bg-fs-elevated/20 opacity-60"
                  : "border-fs-border bg-fs-elevated/40"
            }`}
          >
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSlotHidden(slot, !slotHidden(slot))}
                title={slotHidden(slot) ? tr("显示此图") : tr("关闭此图的显示")}
                aria-pressed={!slotHidden(slot)}
                className={`shrink-0 rounded border px-1 py-0.5 text-[10px] leading-none ${
                  slotHidden(slot)
                    ? "border-fs-border bg-fs-bg text-fs-muted"
                    : "border-fs-accent/40 bg-fs-accent-soft text-fs-accent-text"
                }`}
              >
                {slotHidden(slot) ? tr("隐藏") : tr("显示")}
              </button>
              <input
                type="checkbox"
                checked={slotShowTitle(slot)}
                onChange={(e) => setSlotShowTitle(slot, e.target.checked)}
                className="accent-fs-accent"
                title={tr("在图表上显示名称")}
              />
              <input
                type="text"
                value={displayConfig.slotTitles?.[slot] ?? ""}
                onChange={(e) => setSlotTitle(slot, e.target.value)}
                disabled={!slotShowTitle(slot)}
                placeholder={tr("图 {v0}", { v0: slot + 1 })}
                className="min-w-0 flex-1 basis-24 rounded border border-fs-border bg-fs-bg px-1.5 py-0.5 text-[11px] text-fs-secondary placeholder:text-fs-secondary disabled:opacity-40"
              />
              {slotMode(slot) === "timeSeries" ? (
                <label
                  className="flex shrink-0 items-center gap-0.5 text-[10px] text-fs-muted"
                  title={tr("显示此图中所有指标的最新值标签")}
                >
                  <input
                    type="checkbox"
                    checked={slotShowEndLabels(slot)}
                    onChange={(e) => setSlotShowEndLabels(slot, e.target.checked)}
                    className="accent-fs-accent"
                  />{tr("末值")}</label>
              ) : null}
              <select
                value={slotMode(slot)}
                onChange={(e) => setSlotMode(slot, e.target.value as MacroChartSlotMode)}
                className={ctrlSelect}
                title={tr("展示类型")}
              >
                <option value="timeSeries">{tr("时序")}</option>
                <option value="seasonal">{tr("季节图")}</option>
                <option value="pie">{tr("饼图")}</option>
                <option value="waterfall">{tr("瀑布图")}</option>
                <option value="heatmap">{tr("热力图")}</option>
                <option value="xyScatter">{tr("XY散点")}</option>
                <option value="boxplot">{tr("箱线图")}</option>
                <option value="radar">{tr("雷达图")}</option>
                <option value="cpiMomMatrix">{tr("CPI 环比表")}</option>
                <option value="cnCpiMomMatrix">{tr("中国 CPI 环比表")}</option>
                <option value="cotReport">{tr("期货持仓表")}</option>
                <option value="usFiscal">{tr("美国财政分析")}</option>
              </select>
              {slotMode(slot)==="usFiscal"?<select aria-label={tr("图{slot}财政分析内容",{slot:slot+1})} className={`${ctrlSelect} max-w-44`} value={displayConfig.slotFiscalViews?.[slot]??"A1"} onChange={e=>onUpdateDisplayConfig({slotFiscalViews:{...displayConfig.slotFiscalViews,[slot]:e.target.value as UsFiscalViewId}})}>{US_FISCAL_VIEW_IDS.map(id=><option key={id} value={id}>{id} {US_FISCAL_VIEW_LABELS[id]}</option>)}</select>:null}
              {slotMode(slot) === "seasonal" ? seasonalYearControls(slot) : null}
              {slotMode(slot) === "pie" ? (
                <select
                  value={displayConfig.slotPieYears?.[slot] ?? availableYears[0] ?? ""}
                  onChange={(e) => setSlotPieYear(slot, e.target.value)}
                  disabled={availableYears.length === 0}
                  className={`${ctrlSelect} w-14`}
                  title={tr("数据年份")}
                >
                  {availableYears.length === 0 ? (
                    <option value="">—</option>
                  ) : (
                    availableYears.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))
                  )}
                </select>
              ) : null}
              {slotMode(slot) === "waterfall" ? (
                <select
                  value={displayConfig.slotWaterfallYears?.[slot] ?? availableYears[0] ?? ""}
                  onChange={(e) => setSlotWaterfallYear(slot, e.target.value)}
                  disabled={availableYears.length === 0}
                  className={`${ctrlSelect} w-14`}
                  title={tr("数据年份")}
                >
                  {availableYears.length === 0 ? (
                    <option value="">—</option>
                  ) : (
                    availableYears.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))
                  )}
                </select>
              ) : null}
              {slotMode(slot) === "radar" ? (
                <select
                  value={displayConfig.slotRadarYears?.[slot] ?? availableYears[0] ?? ""}
                  onChange={(e) => setSlotRadarYear(slot, e.target.value)}
                  disabled={availableYears.length === 0}
                  className={`${ctrlSelect} w-14`}
                  title={tr("数据年份")}
                >
                  {availableYears.length === 0 ? (
                    <option value="">—</option>
                  ) : (
                    availableYears.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))
                  )}
                </select>
              ) : null}
            </div>
            {(() => {
              const hint = slotModeHint(slotMode(slot), bySlot[slot].length);
              return hint ? (
                <p className="mb-1 text-[10px] leading-relaxed text-amber-400/90">{tr(hint)}</p>
              ) : null;
            })()}
            <div className="flex min-h-[28px] flex-col gap-1">
              {bySlot[slot].length === 0 ? (
                <span className="text-[11px] text-fs-secondary">{tr("拖入指标…")}</span>
              ) : (
                bySlot[slot].map((key, seriesIndex) => {
                  const cfg = seriesVisualMap[key] ?? {};
                  const isAltSlot = isAltMacroSlotMode(slotMode(slot));
                  return (
                    <div
                      key={key}
                      {...indicatorDragProps(slot, key)}
                      className={`flex flex-wrap items-center gap-1 rounded border bg-white/95 px-1 py-0.5 ${
                        dragOver?.kind === "indicator" &&
                        dragOver.slot === slot &&
                        dragOver.key === key
                          ? dragOver.edge === "before"
                            ? "border-t-2 border-t-fs-accent border-x-fs-border/80 border-b-fs-border/80"
                            : "border-b-2 border-b-fs-accent border-x-fs-border/80 border-t-fs-border/80"
                          : "border-fs-border/80"
                      }`}
                      title={key}
                    >
                      <button
                        type="button"
                        draggable
                        onDragStart={startDrag(key)}
                        onDragEnd={() => setDragOver(null)}
                        className="min-w-0 basis-full flex-1 cursor-grab truncate text-left text-[11px] text-fs-secondary active:cursor-grabbing sm:basis-0"
                      >
                        {displayNameForKey(key)}
                      </button>
                      <input
                        type="color"
                        value={cfg.color ?? defaultMacroSeriesColor(seriesIndex)}
                        onChange={(e) =>
                          onUpdateSeriesVisual(key, { color: e.target.value })
                        }
                        title={tr("颜色")}
                        className="h-5 w-6 shrink-0 cursor-pointer rounded border border-fs-border bg-fs-elevated p-0"
                      />
                      {!isAltSlot ? (
                        <>
                          <select
                            value={cfg.axis ?? "left"}
                            onChange={(e) =>
                              onUpdateSeriesVisual(key, {
                                axis: e.target.value as MacroSeriesAxis,
                              })
                            }
                            className={`${ctrlSelect} w-11`}
                            title={tr("坐标轴")}
                          >
                            <option value="left">{tr("左")}</option>
                            <option value="right">{tr("右")}</option>
                          </select>
                          <select
                            value={cfg.inverse ? "inverse" : "normal"}
                            onChange={(e) =>
                              onUpdateSeriesVisual(key, {
                                inverse: e.target.value === "inverse",
                              })
                            }
                            className={`${ctrlSelect} w-16`}
                            title={tr("指标显示方向（反向将数值取相反数）")}
                          >
                            <option value="normal">{tr("正向")}</option>
                            <option value="inverse">{tr("反向")}</option>
                          </select>
                          <select
                            value={cfg.chartType ?? "line"}
                            onChange={(e) =>
                              onUpdateSeriesVisual(key, {
                                chartType: e.target.value as MacroSeriesChartType,
                              })
                            }
                            className={`${ctrlSelect} max-w-[5rem]`}
                            title={tr("图形类型")}
                          >
                            {CHART_TYPES.map((t) => (
                              <option key={t.value} value={t.value}>
                                {tr(t.label)}
                              </option>
                            ))}
                          </select>
                          {cfg.chartType === "bar" || cfg.chartType === "stackBar" ? (
                            <BufferedNumberInput
                              min={2}
                              max={40}
                              step={1}
                              value={cfg.barWidth ?? displayConfig.barMaxWidth}
                              onCommit={(next) =>
                                onUpdateSeriesVisual(key, {
                                  barWidth: Math.max(2, Math.min(40, Math.round(next))),
                                })
                              }
                              className={ctrlNum}
                              title={tr("柱宽")}
                            />
                          ) : (
                            <BufferedNumberInput
                              min={1}
                              max={5}
                              step={0.1}
                              value={cfg.lineWidth ?? displayConfig.lineWidth}
                              onCommit={(next) =>
                                onUpdateSeriesVisual(key, {
                                  lineWidth: Math.max(1, Math.min(5, Math.round(next * 10) / 10)),
                                })
                              }
                              className={ctrlNum}
                              title={tr("线宽")}
                            />
                          )}
                          <BufferedNumberInput
                            min={0.1}
                            max={1}
                            step={0.1}
                            value={cfg.opacity ?? 1}
                            onCommit={(next) =>
                              onUpdateSeriesVisual(key, {
                                opacity: Math.max(0.1, Math.min(1, Math.round(next * 10) / 10)),
                              })
                            }
                            className={ctrlNum}
                            title={tr("透明度")}
                          />
                        </>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ))}
      </div>

        </>
      )}
    </div>
  );
}
