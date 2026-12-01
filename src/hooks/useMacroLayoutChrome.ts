"use client";

import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import type { MacroChartPropsTab } from "@/components/MacroChartIndicatorAssignment";

export type ChartSidePanelTab = "settings" | "events" | "intro";

export const CHART_SETTINGS_MIN_PX = 200;
export const CHART_SETTINGS_MAX_FRAC = 0.65;

export const SIDEBAR_DEFAULT_PX = 320;
export const SIDEBAR_MIN_PX = 200;
export const SIDEBAR_MAX_PX = 520;

/** 已选指标 / 提取数据 上下分栏 */
export const SELECTED_PANE_DEFAULT_FRAC = 0.5;
export const SELECTED_PANE_MIN_PX = 120;
export const EXTRACT_PANE_MIN_PX = 120;
export const SELECTED_EXTRACT_SPLITTER_PX = 6;

export function useMacroLayoutChrome() {
  /** 图表页右侧：图形设置 / 事件记录 */
  const [chartSettingsOpen, setChartSettingsOpen] = useState(false);
  const [chartSidePanelTab, setChartSidePanelTab] = useState<ChartSidePanelTab>("settings");
  const [chartPropsTab, setChartPropsTab] = useState<MacroChartPropsTab>("global");
  const [chartSettingsWidthPx, setChartSettingsWidthPx] = useState<number | null>(null);
  const chartSplitRowRef = useRef<HTMLDivElement | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarWidthPx, setSidebarWidthPx] = useState<number | null>(null);
  const macroLayoutRowRef = useRef<HTMLDivElement | null>(null);
  const [selectedPaneHeightPx, setSelectedPaneHeightPx] = useState<number | null>(null);
  const selectedExtractSplitRef = useRef<HTMLDivElement | null>(null);
  const [macroCrosshairTimeLabel, setMacroCrosshairTimeLabel] = useState<string | null>(null);
  const [macroVisibleFromLabel, setMacroVisibleFromLabel] = useState<string | null>(null);
  const [macroVisibleToLabel, setMacroVisibleToLabel] = useState<string | null>(null);
  /** 手机底部标签「指标 / 已选 / 数据」三者共用 mainTab="selected" */
  const [mobileSubTab, setMobileSubTab] = useState<"tree" | "selected" | "data">("selected");
  const [mobileCalcOpen, setMobileCalcOpen] = useState(false);
  const [mobileChartSettingsOpen, setMobileChartSettingsOpen] = useState(false);
  const [mobileDateRangeOpen, setMobileDateRangeOpen] = useState(false);

  useLayoutEffect(() => {
    if (!chartSettingsOpen || chartSettingsWidthPx !== null || !chartSplitRowRef.current) return;
    const w = chartSplitRowRef.current.clientWidth;
    if (w > 0) {
      setChartSettingsWidthPx(Math.round(w * (1 / 3)));
    }
  }, [chartSettingsOpen, chartSettingsWidthPx]);

  const startSidebarResize = useCallback(
    (downEvent: ReactMouseEvent) => {
      downEvent.preventDefault();
      const row = macroLayoutRowRef.current;
      if (!row) return;
      const startX = downEvent.clientX;
      const startW = sidebarWidthPx ?? SIDEBAR_DEFAULT_PX;

      const onMove = (ev: MouseEvent) => {
        const delta = ev.clientX - startX;
        const next = Math.min(SIDEBAR_MAX_PX, Math.max(SIDEBAR_MIN_PX, startW + delta));
        setSidebarWidthPx(next);
      };

      const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        document.body.style.removeProperty("cursor");
        document.body.style.removeProperty("user-select");
      };

      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);

      if (sidebarWidthPx === null) {
        setSidebarWidthPx(startW);
      }
    },
    [sidebarWidthPx],
  );

  const startSelectedExtractResize = useCallback(
    (downEvent: ReactMouseEvent) => {
      downEvent.preventDefault();
      const split = selectedExtractSplitRef.current;
      if (!split) return;
      const startY = downEvent.clientY;
      const splitH = split.clientHeight;
      // 用上方面板当前实际高度作起点，避免首次从 flex 切到固定 px 时按 50% 估算导致跳动
      const topPane = split.firstElementChild as HTMLElement | null;
      const measuredTopH = topPane ? Math.round(topPane.getBoundingClientRect().height) : null;
      const startH =
        measuredTopH ??
        selectedPaneHeightPx ??
        Math.round(splitH * SELECTED_PANE_DEFAULT_FRAC);

      const onMove = (ev: MouseEvent) => {
        const h = selectedExtractSplitRef.current?.clientHeight ?? splitH;
        const maxH = Math.max(
          SELECTED_PANE_MIN_PX,
          h - EXTRACT_PANE_MIN_PX - SELECTED_EXTRACT_SPLITTER_PX,
        );
        const delta = ev.clientY - startY;
        const next = Math.min(maxH, Math.max(SELECTED_PANE_MIN_PX, startH + delta));
        setSelectedPaneHeightPx(next);
      };

      const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        document.body.style.removeProperty("cursor");
        document.body.style.removeProperty("user-select");
      };

      document.body.style.cursor = "ns-resize";
      document.body.style.userSelect = "none";
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);

      if (selectedPaneHeightPx === null) {
        setSelectedPaneHeightPx(startH);
      }
    },
    [selectedPaneHeightPx],
  );

  const startChartSettingsResize = useCallback(
    (downEvent: ReactMouseEvent) => {
      downEvent.preventDefault();
      const row = chartSplitRowRef.current;
      if (!row) return;
      const startX = downEvent.clientX;
      const startW =
        chartSettingsWidthPx ??
        Math.max(CHART_SETTINGS_MIN_PX, Math.round(row.clientWidth * (1 / 3)));

      const onMove = (ev: MouseEvent) => {
        const cw = chartSplitRowRef.current?.clientWidth ?? startW + startX;
        const maxW = Math.floor(cw * CHART_SETTINGS_MAX_FRAC);
        const delta = startX - ev.clientX;
        const next = Math.min(maxW, Math.max(CHART_SETTINGS_MIN_PX, startW + delta));
        setChartSettingsWidthPx(next);
      };

      const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        document.body.style.removeProperty("cursor");
        document.body.style.removeProperty("user-select");
      };

      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);

      if (chartSettingsWidthPx === null) {
        setChartSettingsWidthPx(startW);
      }
    },
    [chartSettingsWidthPx],
  );

  return {
    chartSettingsOpen,
    setChartSettingsOpen,
    chartSidePanelTab,
    setChartSidePanelTab,
    chartPropsTab,
    setChartPropsTab,
    chartSettingsWidthPx,
    chartSplitRowRef,
    sidebarCollapsed,
    setSidebarCollapsed,
    sidebarWidthPx,
    macroLayoutRowRef,
    selectedPaneHeightPx,
    selectedExtractSplitRef,
    macroCrosshairTimeLabel,
    setMacroCrosshairTimeLabel,
    macroVisibleFromLabel,
    setMacroVisibleFromLabel,
    macroVisibleToLabel,
    setMacroVisibleToLabel,
    mobileSubTab,
    setMobileSubTab,
    mobileCalcOpen,
    setMobileCalcOpen,
    mobileChartSettingsOpen,
    setMobileChartSettingsOpen,
    mobileDateRangeOpen,
    setMobileDateRangeOpen,
    startSidebarResize,
    startSelectedExtractResize,
    startChartSettingsResize,
  };
}
