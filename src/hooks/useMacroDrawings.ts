"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_MACRO_DRAWING_STYLE,
  patchDrawing,
  type MacroDrawing,
  type MacroDrawingStyle,
  type MacroDrawingTool,
} from "@/lib/macroChartDrawing";
import { copyElementScreenshotToClipboard } from "@/lib/copyElementScreenshot";

type UseMacroDrawingsArgs = {
  mainTab: string;
  tx: (s: string) => string;
};

export function useMacroDrawings({ mainTab, tx }: UseMacroDrawingsArgs) {
  const [macroDrawTool, setMacroDrawTool] = useState<MacroDrawingTool>("cursor");
  const [macroDrawStyle, setMacroDrawStyle] = useState<MacroDrawingStyle>(
    DEFAULT_MACRO_DRAWING_STYLE,
  );
  const [macroDrawingsBySlot, setMacroDrawingsBySlot] = useState<
    Record<number, MacroDrawing[]>
  >({});
  const [selectedDrawingBySlot, setSelectedDrawingBySlot] = useState<
    Record<number, string | null>
  >({});
  const [activeDrawSlot, setActiveDrawSlot] = useState(0);

  const onMacroDrawingsChange = useCallback((slotIndex: number, drawings: MacroDrawing[]) => {
    setMacroDrawingsBySlot((prev) => ({ ...prev, [slotIndex]: drawings }));
  }, []);

  const onMacroSelectDrawing = useCallback((slotIndex: number, id: string | null) => {
    setActiveDrawSlot(slotIndex);
    setSelectedDrawingBySlot((prev) =>
      prev[slotIndex] === id ? prev : { ...prev, [slotIndex]: id },
    );
  }, []);

  const onMacroDrawInteraction = useCallback((slotIndex: number) => {
    setActiveDrawSlot(slotIndex);
  }, []);

  const selectedMacroDrawing = useMemo(() => {
    const id = selectedDrawingBySlot[activeDrawSlot];
    if (!id) return null;
    return (macroDrawingsBySlot[activeDrawSlot] ?? []).find((d) => d.id === id) ?? null;
  }, [selectedDrawingBySlot, activeDrawSlot, macroDrawingsBySlot]);

  const onMacroSelectedStyleChange = useCallback(
    (patch: Partial<MacroDrawingStyle>) => {
      const id = selectedDrawingBySlot[activeDrawSlot];
      if (!id) return;
      const drawings = macroDrawingsBySlot[activeDrawSlot] ?? [];
      onMacroDrawingsChange(
        activeDrawSlot,
        patchDrawing(drawings, id, { style: patch } as Partial<MacroDrawing>),
      );
    },
    [selectedDrawingBySlot, activeDrawSlot, macroDrawingsBySlot, onMacroDrawingsChange],
  );

  const onMacroSelectedTextChange = useCallback(
    (text: string) => {
      const id = selectedDrawingBySlot[activeDrawSlot];
      if (!id) return;
      const drawings = macroDrawingsBySlot[activeDrawSlot] ?? [];
      onMacroDrawingsChange(
        activeDrawSlot,
        patchDrawing(drawings, id, { text } as Partial<MacroDrawing>),
      );
    },
    [selectedDrawingBySlot, activeDrawSlot, macroDrawingsBySlot, onMacroDrawingsChange],
  );

  const deleteSelectedMacroDrawing = useCallback(() => {
    const id = selectedDrawingBySlot[activeDrawSlot];
    if (!id) return;
    const drawings = macroDrawingsBySlot[activeDrawSlot] ?? [];
    onMacroDrawingsChange(
      activeDrawSlot,
      drawings.filter((d) => d.id !== id),
    );
    setSelectedDrawingBySlot((prev) => ({ ...prev, [activeDrawSlot]: null }));
  }, [selectedDrawingBySlot, activeDrawSlot, macroDrawingsBySlot, onMacroDrawingsChange]);

  const clearMacroDrawings = useCallback(() => {
    setMacroDrawingsBySlot({});
    setSelectedDrawingBySlot({});
  }, []);

  const chartCaptureRef = useRef<HTMLDivElement | null>(null);
  const [screenshotBusy, setScreenshotBusy] = useState(false);
  const [screenshotHint, setScreenshotHint] = useState<string | null>(null);
  const screenshotHintTimerRef = useRef<number | null>(null);

  const onMacroScreenshot = useCallback(async () => {
    const el = chartCaptureRef.current;
    if (!el || screenshotBusy) return;
    if (screenshotHintTimerRef.current != null) {
      window.clearTimeout(screenshotHintTimerRef.current);
      screenshotHintTimerRef.current = null;
    }
    setScreenshotBusy(true);
    setScreenshotHint(null);
    try {
      await copyElementScreenshotToClipboard(el, { backgroundColor: "#ffffff" });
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
  }, [screenshotBusy, tx]);

  useEffect(() => {
    return () => {
      if (screenshotHintTimerRef.current != null) {
        window.clearTimeout(screenshotHintTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (mainTab !== "charts") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const target = e.target as HTMLElement | null;
      if (
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      if (!selectedDrawingBySlot[activeDrawSlot]) return;
      deleteSelectedMacroDrawing();
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mainTab, activeDrawSlot, selectedDrawingBySlot, deleteSelectedMacroDrawing]);

  return {
    macroDrawTool,
    setMacroDrawTool,
    macroDrawStyle,
    setMacroDrawStyle,
    macroDrawingsBySlot,
    selectedDrawingBySlot,
    activeDrawSlot,
    onMacroDrawingsChange,
    onMacroSelectDrawing,
    onMacroDrawInteraction,
    selectedMacroDrawing,
    onMacroSelectedStyleChange,
    onMacroSelectedTextChange,
    deleteSelectedMacroDrawing,
    clearMacroDrawings,
    chartCaptureRef,
    screenshotBusy,
    screenshotHint,
    onMacroScreenshot,
  };
}
