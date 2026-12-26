"use client";

import { useEffect, useRef, type RefObject } from "react";
import type * as echartsCore from "echarts/core";

export type EChartsInitLike = {
  init: typeof echartsCore.init;
};

/**
 * 统一 ECharts 实例生命周期 Hook：
 * - 同容器复用单实例，option 变更仅原地 `setOption(option, { notMerge: true })`，消除闪烁与 Canvas GC 抖动；
 * - 绑定 ResizeObserver + window.resize（rAF 合并），适配侧栏折叠、容器 flex 与手机 Tab 切换；
 * - 支持条件渲染容器与卸载时自动清理，零内存泄漏。
 */
export function useECharts(
  containerRef: RefObject<HTMLDivElement | null>,
  echartsMod: EChartsInitLike,
  option: echartsCore.EChartsCoreOption | null,
  initOpts?: Parameters<typeof echartsCore.init>[2],
): void {
  const chartRef = useRef<ReturnType<typeof echartsCore.init> | null>(null);
  const mountedElRef = useRef<HTMLDivElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const initOptsRef = useRef(initOpts);
  initOptsRef.current = initOpts;
  const echartsRef = useRef(echartsMod);
  echartsRef.current = echartsMod;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !option) {
      if (!el && cleanupRef.current) {
        cleanupRef.current();
        cleanupRef.current = null;
      }
      return;
    }

    if (!chartRef.current || chartRef.current.isDisposed() || mountedElRef.current !== el) {
      cleanupRef.current?.();
      const chart = echartsRef.current.init(el, undefined, initOptsRef.current);
      chartRef.current = chart;
      mountedElRef.current = el;

      let rafId: number | null = null;
      const scheduleResize = () => {
        if (rafId != null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          if (chartRef.current && !chartRef.current.isDisposed()) {
            chartRef.current.resize();
          }
        });
      };

      const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(scheduleResize) : null;
      ro?.observe(el);
      window.addEventListener("resize", scheduleResize);

      cleanupRef.current = () => {
        if (rafId != null) window.cancelAnimationFrame(rafId);
        ro?.disconnect();
        window.removeEventListener("resize", scheduleResize);
        chart.dispose();
        if (chartRef.current === chart) chartRef.current = null;
        if (mountedElRef.current === el) mountedElRef.current = null;
      };
    }

    chartRef.current.setOption(option, { notMerge: true });
  }, [containerRef, option]);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);
}
