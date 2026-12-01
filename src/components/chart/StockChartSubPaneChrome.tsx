"use client";

import type { PointerEvent as ReactPointerEvent } from "react";
import type { CandlestickData, IChartApi, Time } from "lightweight-charts";
import { FormulaIndicatorDialog } from "@/components/chart/FormulaIndicatorDialog";
import { SubPaneIndicatorSettings } from "@/components/chart/SubPaneIndicatorSettings";
import {
  type FormulaIndicatorId,
  type IndicatorParameter,
  type SavedFormula,
} from "@/lib/chart/formulaIndicators";
import {
  CLASSIC_INDICATORS,
  type SubPaneContent,
  type SubPaneIndicator,
} from "@/lib/chart/subPaneIndicators";
import {
  COLLAPSED_SUB_PANE_BAR_PX,
  SUB_PANE_TOOLBAR_PX,
  type SubPaneHandles,
  type SubPaneSlot,
} from "@/lib/chart/subPaneSeries";
import { KLINE } from "@/lib/siteTheme";
import { useTr } from "@/i18n/TextProvider";

export type SubPaneChromeState = { visible: boolean; content: SubPaneContent };

export type StockChartEmptyStateProps = {
  fillHeight: boolean;
};

/** 尚未选择标的时的空态 */
export function StockChartEmptyState({ fillHeight }: StockChartEmptyStateProps) {
  const tx = useTr();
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

export type StockChartErrorStateProps = {
  fillHeight: boolean;
  klineError: string;
};

/** 行情接口失败 */
export function StockChartErrorState({ fillHeight, klineError }: StockChartErrorStateProps) {
  const tx = useTr();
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

export type StockChartLoadingStateProps = {
  fillHeight: boolean;
};

/** 首屏加载中 */
export function StockChartLoadingState({ fillHeight }: StockChartLoadingStateProps) {
  const tx = useTr();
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

type IndicatorParameterView = IndicatorParameter & { value: number };

export type StockChartSubPaneChromeProps = {
  slotPanes: Record<SubPaneSlot, SubPaneChromeState>;
  slotUnavailable: Record<SubPaneSlot, string | undefined>;
  subPaneToolbarGeom: {
    slot1: { top: number; height: number } | null;
    slot2: { top: number; height: number } | null;
  };
  splitterY: { sep01: number; sep12?: number } | null;
  collapsedPaneBar: boolean;
  formulaDialogSlot: SubPaneSlot | null;
  paneSettingsSlot: SubPaneSlot | null;
  libraryIndicators: SubPaneIndicator[];
  allowFormulas: boolean;
  savedFormulas: SavedFormula[];
  candles: CandlestickData[];
  volumes: readonly number[] | undefined;
  crosshairTime: Time | undefined;
  chart: IChartApi | null;
  subPaneSeries: Record<SubPaneSlot, SubPaneHandles | undefined>;
  ttmPeError: string | null;
  indicatorName: (content: SubPaneContent) => string;
  indicatorParameters: (content: SubPaneContent) => IndicatorParameterView[];
  indicatorUnavailable: (id: SubPaneContent) => string | undefined;
  onChangeSubPane: (slot: SubPaneSlot, pane: SubPaneChromeState) => void;
  onOpenFormulaDialog: (slot: SubPaneSlot | null) => void;
  onOpenPaneSettings: (slot: SubPaneSlot | null) => void;
  onApplyIndicator: (id: SubPaneContent) => void;
  onSaveFormula: (formula: SavedFormula) => boolean;
  onRemoveFormula: (id: FormulaIndicatorId) => boolean;
  onSavePaneParameters: (content: SubPaneContent, values: Record<string, number>) => boolean;
  onAttachPaneSplitterDrag: (which: "01" | "12") => (e: ReactPointerEvent<HTMLDivElement>) => void;
};

function SubPaneControls({
  slot,
  pane,
  message,
  handles,
  pointIndex,
  indicatorUnavailable,
  indicatorName,
  indicatorParameters,
  onChangeSubPane,
  onOpenFormulaDialog,
  onOpenPaneSettings,
}: {
  slot: SubPaneSlot;
  pane: SubPaneChromeState;
  message: string | undefined;
  handles: SubPaneHandles | undefined;
  pointIndex: number | null | undefined;
  indicatorUnavailable: (id: SubPaneContent) => string | undefined;
  indicatorName: (content: SubPaneContent) => string;
  indicatorParameters: (content: SubPaneContent) => IndicatorParameterView[];
  onChangeSubPane: (slot: SubPaneSlot, pane: SubPaneChromeState) => void;
  onOpenFormulaDialog: (slot: SubPaneSlot | null) => void;
  onOpenPaneSettings: (slot: SubPaneSlot | null) => void;
}) {
  const tx = useTr();
  const parameters = indicatorParameters(pane.content);
  const label = indicatorName(pane.content);
  const title = parameters.length ? `${label}(${parameters.map(parameter => parameter.value).join(", ")})` : label;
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
            onClick={() => onChangeSubPane(slot, { content: item.id, visible: true })}
            className={`${actionClass} disabled:opacity-40 ${pane.content === item.id ? "bg-fs-accent-soft text-fs-accent-text" : ""}`}
          >{tx(item.name)}</button>
        ))}
      </div>
      <button type="button" aria-label={tx("副图 {slot} · 指标库", { slot })} className={`${actionClass} text-fs-accent-text`} onClick={() => onOpenFormulaDialog(slot)}>
        {tx("指标库")}
      </button>
      {parameters.length ? (
        <button type="button" aria-label={tx("副图 {slot} · 设置", { slot })} className={actionClass} onClick={() => onOpenPaneSettings(slot)}>{tx("设置")}</button>
      ) : null}
      <button type="button" aria-label={tx("收起副图 {slot}", { slot })} className={actionClass} onClick={() => onChangeSubPane(slot, { ...pane, visible: false })}>
        {tx("收起")}
      </button>
    </>
  );
}

/** 副图顶栏、收起恢复条、指标库/设置弹层 */
export function StockChartSubPaneChrome({
  slotPanes,
  slotUnavailable,
  subPaneToolbarGeom,
  splitterY,
  collapsedPaneBar,
  formulaDialogSlot,
  paneSettingsSlot,
  libraryIndicators,
  allowFormulas,
  savedFormulas,
  candles,
  volumes,
  crosshairTime,
  chart,
  subPaneSeries,
  ttmPeError,
  indicatorName,
  indicatorParameters,
  indicatorUnavailable,
  onChangeSubPane,
  onOpenFormulaDialog,
  onOpenPaneSettings,
  onApplyIndicator,
  onSaveFormula,
  onRemoveFormula,
  onSavePaneParameters,
  onAttachPaneSplitterDrag,
}: StockChartSubPaneChromeProps) {
  const tx = useTr();
  const pointIndex = crosshairTime == null ? null : chart?.timeScale().timeToIndex(crosshairTime);

  return (
    <>
      {formulaDialogSlot != null ? (
        <FormulaIndicatorDialog
          slot={formulaDialogSlot}
          selected={slotPanes[formulaDialogSlot].content}
          formulas={allowFormulas ? savedFormulas : []}
          indicators={libraryIndicators}
          allowCustom={allowFormulas}
          candles={candles}
          volumes={volumes}
          onApply={onApplyIndicator}
          onSave={onSaveFormula}
          onRemove={onRemoveFormula}
          onClose={() => onOpenFormulaDialog(null)}
        />
      ) : null}
      {paneSettingsSlot != null ? (
        <SubPaneIndicatorSettings
          name={indicatorName(slotPanes[paneSettingsSlot].content)}
          parameters={indicatorParameters(slotPanes[paneSettingsSlot].content)}
          onSave={values => onSavePaneParameters(slotPanes[paneSettingsSlot].content, values)}
          onClose={() => onOpenPaneSettings(null)}
        />
      ) : null}
      {([1, 2] as const).map(slot => {
        const geometry = slot === 1 ? subPaneToolbarGeom.slot1 : subPaneToolbarGeom.slot2;
        if (!slotPanes[slot].visible || !geometry) return null;
        const pane = slotPanes[slot];
        const message = slotUnavailable[slot] ?? (pane.content === "ttmpe" && ttmPeError ? tx("当前行情无有效值") : undefined);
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
                onPointerDown={onAttachPaneSplitterDrag("12")}
              />
            ) : null}
            <SubPaneControls
              slot={slot}
              pane={pane}
              message={message}
              handles={subPaneSeries[slot]}
              pointIndex={pointIndex}
              indicatorUnavailable={indicatorUnavailable}
              indicatorName={indicatorName}
              indicatorParameters={indicatorParameters}
              onChangeSubPane={onChangeSubPane}
              onOpenFormulaDialog={onOpenFormulaDialog}
              onOpenPaneSettings={onOpenPaneSettings}
            />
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
                  onClick={() => onChangeSubPane(slot, { ...pane, visible: true })}
                >{tx("展开副图 {slot} · {name}", { slot, name: label })}</button>
                <button
                  type="button"
                  className="min-h-11 shrink-0 rounded px-2 text-xs font-medium text-fs-accent-text hover:bg-fs-accent-soft"
                  aria-label={tx("副图 {slot} · 指标库", { slot })}
                  onClick={() => onOpenFormulaDialog(slot)}
                >{tx("指标库")}</button>
              </div>
            );
          })}
        </div>
      ) : null}
    </>
  );
}
