"use client";

import ReactEChartsCore from "echarts-for-react/lib/core";
import type { EChartsReactProps } from "echarts-for-react";
import { macroEcharts } from "@/lib/chart/macroEcharts";

/**
 * 按需注册（tree-shaken）且可配合 next/dynamic 延迟加载的 ECharts 封装。
 * 避免同步把 echarts/core 打进首屏 First Load JS，也不引入全量 echarts。
 */
export default function LazyMacroECharts(props: Omit<EChartsReactProps, "echarts">) {
  return <ReactEChartsCore {...props} echarts={macroEcharts} />;
}
