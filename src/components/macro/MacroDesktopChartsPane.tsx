"use client";

import type { MouseEvent as ReactMouseEvent, RefObject } from "react";
import {
  CollapsibleChartSidePanel,
  type SidePanelTabItem,
} from "@/components/chart/CollapsibleChartSidePanel";
import {
  MacroChartSidePanelBody,
  type MacroChartSidePanelBodyProps,
} from "@/components/macro/MacroChartSidePanelBody";
import { MacroMultiChartGrid } from "@/components/MacroMultiChartGrid";
import type { MacroChartPropsTab } from "@/components/MacroChartIndicatorAssignment";
import type { ChartSidePanelTab } from "@/hooks/useMacroLayoutChrome";
import { CHART_SETTINGS_MIN_PX } from "@/hooks/useMacroLayoutChrome";
import type { MacroPayload } from "@/lib/data/types";
import type { UsFiscalView } from "@/lib/data/usFiscalViewTypes";
import type { MacroSlotAssignment } from "@/lib/macroPartition";
import type {
  MacroChartDisplayConfig,
  MacroSeriesVisualConfigMap,
} from "@/lib/macroChartOption";
import type { NberRecessionBand } from "@/lib/data/nberRecessionBands";
import type { MacroRegimeBand } from "@/lib/data/macroRegimeBands";
import type {
  MacroDrawing,
  MacroDrawingStyle,
  MacroDrawingTool,
} from "@/lib/macroChartDrawing";
import { useTr } from "@/i18n/TextProvider";

export type MacroFiscalChartStatusProps = {
  hasFiscalCharts: boolean;
  fiscalViewsEmpty: boolean;
  fiscalFailed: boolean;
  onRetry: () => void;
};

/** 财政图加载中 / 失败提示（桌面与手机共用）。 */
export function MacroFiscalChartStatus({
  hasFiscalCharts,
  fiscalViewsEmpty,
  fiscalFailed,
  onRetry,
}: MacroFiscalChartStatusProps) {
  const tx = useTr();
  if (!hasFiscalCharts || !fiscalViewsEmpty) return null;
  return (
    <div
      className="shrink-0 px-2 py-1 text-xs text-fs-muted"
      role={fiscalFailed ? "alert" : "status"}
    >
      {fiscalFailed
        ? tx("财政图表暂不可用，请稍后重试")
        : tx("正在读取财政图表…")}
      {fiscalFailed ? (
        <button
          type="button"
          onClick={onRetry}
          className="ml-2 text-fs-accent-text"
        >
          {tx("重试")}
        </button>
      ) : null}
    </div>
  );
}

export type MacroDesktopChartsPaneProps = {
  loading: boolean;
  error: string | null;
  chartGridPayload: MacroPayload | null;
  layoutMode: 1 | 2 | 3 | 4 | 5 | 6;
  slotAssignment: MacroSlotAssignment;
  seriesVisualMap: MacroSeriesVisualConfigMap;
  fiscalViewsBySlot: Partial<Record<number, UsFiscalView>>;
  displayConfig: MacroChartDisplayConfig;
  showRecessionShading: boolean;
  recessionBands: readonly NberRecessionBand[] | undefined;
  regimeShadingEnabled: boolean;
  regimeBands: readonly MacroRegimeBand[] | undefined;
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
  drawTool: MacroDrawingTool;
  drawStyle: MacroDrawingStyle;
  drawingsBySlot: Record<number, MacroDrawing[]>;
  selectedDrawingBySlot: Record<number, string | null>;
  onDrawingsChange: (slotIndex: number, drawings: MacroDrawing[]) => void;
  onSelectDrawing: (slotIndex: number, id: string | null) => void;
  onDrawInteraction: (slotIndex: number) => void;
  onCrosshairTimeLabel: (timeLabel: string | null) => void;
  onVisibleRangeLabels: (payload: {
    fromLabel: string | null;
    toLabel: string | null;
  }) => void;
  initialRangePct: { start: number; end: number } | null;
  rangeCacheKey: string | null;
  rangeOverride: { start: number; end: number } | null;
  rangeOverrideVersion: number;
  onRangePctChange: (range: { start: number; end: number }) => void;
  /** 财政状态 */
  hasFiscalCharts: boolean;
  fiscalViewsEmpty: boolean;
  fiscalFailed: boolean;
  onRetryFiscal: () => void;
  /** 分栏 / 侧栏 */
  chartCaptureRef: RefObject<HTMLDivElement | null>;
  chartSplitRowRef: RefObject<HTMLDivElement | null>;
  chartSettingsOpen: boolean;
  chartSettingsWidthPx: number | null;
  onStartSettingsResize: (e: ReactMouseEvent) => void;
  onCloseSettings: () => void;
  onOpenSettingsTab: (tab: ChartSidePanelTab) => void;
  chartSidePanelTab: ChartSidePanelTab;
  onChartSidePanelTabChange: (tab: ChartSidePanelTab) => void;
  chartPropsTab: MacroChartPropsTab;
  onChartPropsTabChange: (tab: MacroChartPropsTab) => void;
  sidePanel: Omit<MacroChartSidePanelBodyProps, "chartSidePanelTab" | "chartPropsTab">;
};

/** 桌面端图表区：网格 + 财政状态 + 设置轨 + 竖向标签。 */
export function MacroDesktopChartsPane({
  loading,
  error,
  chartGridPayload,
  layoutMode,
  slotAssignment,
  seriesVisualMap,
  fiscalViewsBySlot,
  displayConfig,
  showRecessionShading,
  recessionBands,
  regimeShadingEnabled,
  regimeBands,
  pageSyncEnabled,
  remoteCrosshairTimeLabel,
  remoteCrosshairVersion,
  onLocalCrosshairTimeLabel,
  remoteVisibleRange,
  remoteVisibleRangeVersion,
  onLocalVisibleRange,
  drawTool,
  drawStyle,
  drawingsBySlot,
  selectedDrawingBySlot,
  onDrawingsChange,
  onSelectDrawing,
  onDrawInteraction,
  onCrosshairTimeLabel,
  onVisibleRangeLabels,
  initialRangePct,
  rangeCacheKey,
  rangeOverride,
  rangeOverrideVersion,
  onRangePctChange,
  hasFiscalCharts,
  fiscalViewsEmpty,
  fiscalFailed,
  onRetryFiscal,
  chartCaptureRef,
  chartSplitRowRef,
  chartSettingsOpen,
  chartSettingsWidthPx,
  onStartSettingsResize,
  onCloseSettings,
  onOpenSettingsTab,
  chartSidePanelTab,
  onChartSidePanelTabChange,
  chartPropsTab,
  onChartPropsTabChange,
  sidePanel,
}: MacroDesktopChartsPaneProps) {
  const tx = useTr();
  const tr = useTr();

  const chartSidePanelTabs: SidePanelTabItem<ChartSidePanelTab>[] = [
    {
      id: "settings",
      label: tx("图形设置"),
      railText: "图形设置" /* i18n-ignore: VerticalTabLabel 内部翻译 */,
      railTitle: tx("展开图形设置"),
    },
    {
      id: "events",
      label: tx("事件记录"),
      railText: "事件" /* i18n-ignore: VerticalTabLabel 内部翻译 */,
      railTitle: tx("展开事件记录"),
    },
    {
      id: "intro",
      label: tx("模板介绍"),
      railText: "模板介绍" /* i18n-ignore: VerticalTabLabel 内部翻译 */,
      railTitle: tx("展开模板介绍"),
    },
  ];

  if (loading) {
    return (
      <section className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="flex min-h-[200px] flex-1 items-center justify-center text-sm text-fs-muted">
          {tx("正在加载…")}
        </div>
      </section>
    );
  }

  if (!chartGridPayload) {
    return (
      <section className="flex min-h-0 flex-1 flex-col gap-2">
        <div
          className={
            error
              ? "flex flex-1 items-center justify-center rounded-lg border border-amber-900/50 bg-amber-950/20 p-8 text-center text-sm text-amber-200/90"
              : "flex flex-1 items-center justify-center rounded-lg border border-dashed border-fs-border p-8 text-center text-sm text-fs-muted"
          }
        >
          {error ? tx("加载失败：{error}", { error }) : tx("暂无数据")}
        </div>
      </section>
    );
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        {error ? (
          <div className="shrink-0 rounded-lg border border-amber-900/50 bg-amber-950/20 px-4 py-3 text-sm text-amber-200/90">
            {error}
          </div>
        ) : null}
        <div
          ref={chartSplitRowRef}
          className="flex min-h-0 min-w-0 flex-1 flex-row items-stretch"
        >
          <div
            ref={chartCaptureRef}
            className="flex min-h-0 min-w-0 flex-1 flex-col"
          >
            <MacroFiscalChartStatus
              hasFiscalCharts={hasFiscalCharts}
              fiscalViewsEmpty={fiscalViewsEmpty}
              fiscalFailed={fiscalFailed}
              onRetry={onRetryFiscal}
            />
            <MacroMultiChartGrid
              key={`macro-grid-${layoutMode}`}
              payload={chartGridPayload}
              layoutMode={layoutMode}
              slotAssignment={slotAssignment}
              seriesVisualMap={seriesVisualMap}
              fiscalViewsBySlot={fiscalViewsBySlot}
              displayConfig={displayConfig}
              recessionBands={showRecessionShading ? recessionBands : undefined}
              regimeBands={regimeShadingEnabled ? regimeBands : undefined}
              pageSyncEnabled={pageSyncEnabled}
              remoteCrosshairTimeLabel={remoteCrosshairTimeLabel}
              remoteCrosshairVersion={remoteCrosshairVersion}
              onLocalCrosshairTimeLabel={onLocalCrosshairTimeLabel}
              remoteVisibleRange={remoteVisibleRange}
              remoteVisibleRangeVersion={remoteVisibleRangeVersion}
              onLocalVisibleRange={onLocalVisibleRange}
              drawTool={drawTool}
              drawStyle={drawStyle}
              drawingsBySlot={drawingsBySlot}
              selectedDrawingBySlot={selectedDrawingBySlot}
              onDrawingsChange={onDrawingsChange}
              onSelectDrawing={onSelectDrawing}
              onDrawInteraction={onDrawInteraction}
              onCrosshairTimeLabel={onCrosshairTimeLabel}
              onVisibleRangeLabels={onVisibleRangeLabels}
              initialRangePct={initialRangePct}
              rangeCacheKey={rangeCacheKey}
              rangeOverride={rangeOverride}
              rangeOverrideVersion={rangeOverrideVersion}
              onRangePctChange={onRangePctChange}
            />
          </div>

          <CollapsibleChartSidePanel
            open={chartSettingsOpen}
            asideStyle={
              chartSettingsWidthPx !== null
                ? { width: chartSettingsWidthPx, flex: "0 0 auto" }
                : { flex: "0 0 33%", minWidth: CHART_SETTINGS_MIN_PX }
            }
            asideClassName="max-w-[65%] bg-fs-bg/85"
            desktopVisibility="flex"
            onStartResize={onStartSettingsResize}
            onCollapse={onCloseSettings}
            onExpand={() => onOpenSettingsTab(chartSidePanelTab)}
            ariaLabel={tx("图表配置面板")}
            resizeTitle={tx("拖拽调节宽度")}
            collapseTitle={tx("折叠图表配置")}
            expandTitle={tx("展开图表配置")}
            tabs={chartSidePanelTabs}
            activeTab={chartSidePanelTab}
            onTabChange={onChartSidePanelTabChange}
            onOpenTab={onOpenSettingsTab}
            subHeader={
              chartSidePanelTab === "settings" ? (
                <div className="flex min-w-0 gap-0.5 rounded-md border border-fs-border/90 bg-fs-elevated p-0.5">
                  {(
                    [
                      { id: "global" as const, label: tx("全图设置") },
                      { id: "single" as const, label: tx("单图设置") },
                      { id: "axis" as const, label: tx("轴设置") },
                    ] as const
                  ).map(({ id, label }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onChartPropsTabChange(id)}
                      className={`flex-1 rounded px-2 py-0.5 text-[11px] font-medium transition ${
                        chartPropsTab === id
                          ? "bg-fs-accent-soft text-fs-accent-text ring-1 ring-fs-accent/25"
                          : "text-fs-muted hover:bg-fs-elevated hover:text-fs-text"
                      }`}
                    >
                      {tr(label)}
                    </button>
                  ))}
                </div>
              ) : null
            }
            bodyClassName={`min-h-0 flex-1 text-xs text-fs-muted ${
              chartSidePanelTab === "events" || chartSidePanelTab === "intro"
                ? "flex flex-col overflow-hidden px-2 py-2"
                : "overflow-y-auto px-2 py-2"
            }`}
          >
            <MacroChartSidePanelBody
              chartSidePanelTab={chartSidePanelTab}
              chartPropsTab={chartPropsTab}
              {...sidePanel}
            />
          </CollapsibleChartSidePanel>
        </div>
      </div>
    </section>
  );
}
