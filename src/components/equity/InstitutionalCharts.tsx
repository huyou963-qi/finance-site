"use client";

import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart } from "echarts/charts";
import { GridComponent, LegendComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { useTr } from "@/i18n/TextProvider";
import { fmtPct, fmtSharesCompact, fmtUsdCompact } from "./institutionalFormat";

echarts.use([BarChart, LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

function useEChart(option: Record<string, unknown> | null, height: number) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !option) return;
    const chart = echarts.init(el);
    chart.setOption(option);
    const onResize = () => chart.resize();
    window.addEventListener("resize", onResize);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => chart.resize()) : null;
    ro?.observe(el);
    return () => {
      window.removeEventListener("resize", onResize);
      ro?.disconnect();
      chart.dispose();
    };
  }, [option]);

  return <div ref={ref} style={{ height, width: "100%" }} />;
}

export function ManagerAumHistoryChart({
  points,
}: {
  points: { periodEnd: string; totalValue: number | null; entryTotal: number | null }[];
}) {
  const tr = useTr();
  const valid = points.filter((p) => p.totalValue != null);
  const option = valid.length
    ? {
        backgroundColor: "transparent",
        tooltip: { trigger: "axis" },
        legend: { top: 0, textStyle: { color: "#94a3b8", fontSize: 11 } },
        grid: { left: 60, right: 48, top: 34, bottom: 26 },
        xAxis: {
          type: "category",
          data: valid.map((p) => p.periodEnd.slice(0, 7)),
          axisLabel: { color: "#94a3b8", fontSize: 10 },
          axisLine: { lineStyle: { color: "#334155" } },
        },
        yAxis: [
          {
            type: "value",
            name: tr("总市值"),
            nameTextStyle: { color: "#94a3b8", fontSize: 10 },
            axisLabel: { color: "#94a3b8", fontSize: 10, formatter: (v: number) => fmtUsdCompact(v) },
            splitLine: { lineStyle: { color: "rgba(148,163,184,0.14)" } },
          },
          {
            type: "value",
            name: tr("持仓数"),
            nameTextStyle: { color: "#94a3b8", fontSize: 10 },
            axisLabel: { color: "#94a3b8", fontSize: 10 },
            splitLine: { show: false },
          },
        ],
        series: [
          {
            name: tr("13F 申报总市值"),
            type: "bar",
            yAxisIndex: 0,
            barMaxWidth: 26,
            itemStyle: { color: "#0ea5a4", borderRadius: [3, 3, 0, 0] },
            data: valid.map((p) => p.totalValue ?? 0),
          },
          {
            name: tr("持仓条目数"),
            type: "line",
            yAxisIndex: 1,
            smooth: true,
            symbolSize: 6,
            lineStyle: { color: "#f59e0b", width: 2 },
            itemStyle: { color: "#f59e0b" },
            data: valid.map((p) => p.entryTotal),
          },
        ],
      }
    : null;

  const node = useEChart(option, 230);
  if (!valid.length) {
    return (
      <div className="flex h-[230px] items-center justify-center text-xs text-fs-muted">
        {tr("暂无历史规模数据")}
      </div>
    );
  }
  return node;
}

export function ManagerSectorBarChart({
  sectors,
}: {
  sectors: { key: string; labelZh: string; value: number; weight: number; count: number }[];
}) {
  const tr = useTr();
  const top = sectors.slice(0, 10).reverse();
  const option = top.length
    ? {
        backgroundColor: "transparent",
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          valueFormatter: (v: number) => `${v.toFixed(2)}%`,
        },
        grid: { left: 96, right: 44, top: 10, bottom: 24 },
        xAxis: {
          type: "value",
          axisLabel: { color: "#94a3b8", fontSize: 10, formatter: "{value}%" },
          splitLine: { lineStyle: { color: "rgba(148,163,184,0.14)" } },
        },
        yAxis: {
          type: "category",
          data: top.map((s) => tr(s.labelZh)),
          axisLabel: { color: "#94a3b8", fontSize: 11 },
          axisLine: { lineStyle: { color: "#334155" } },
        },
        series: [
          {
            name: tr("行业权重"),
            type: "bar",
            barMaxWidth: 16,
            itemStyle: { color: "#38bdf8", borderRadius: [0, 3, 3, 0] },
            label: {
              show: true,
              position: "right",
              color: "#94a3b8",
              fontSize: 10,
              formatter: (p: { value: number }) => `${p.value.toFixed(1)}%`,
            },
            data: top.map((s) => Number((s.weight * 100).toFixed(2))),
          },
        ],
      }
    : null;

  const node = useEChart(option, 230);
  if (!top.length) {
    return (
      <div className="flex h-[230px] items-center justify-center text-xs text-fs-muted">
        {tr("暂无行业分布数据")}
      </div>
    );
  }
  return node;
}

export function HoldingHistoryChart({
  points,
}: {
  points: { periodEnd: string; sharesAdjusted: number; weight: number | null; value: number }[];
}) {
  const tr = useTr();
  const option = points.length
    ? {
        backgroundColor: "transparent",
        tooltip: { trigger: "axis" },
        legend: { top: 0, textStyle: { color: "#94a3b8", fontSize: 11 } },
        grid: { left: 56, right: 48, top: 30, bottom: 24 },
        xAxis: {
          type: "category",
          data: points.map((p) => p.periodEnd.slice(0, 7)),
          axisLabel: { color: "#94a3b8", fontSize: 10 },
          axisLine: { lineStyle: { color: "#334155" } },
        },
        yAxis: [
          {
            type: "value",
            name: tr("持股数"),
            nameTextStyle: { color: "#94a3b8", fontSize: 10 },
            axisLabel: { color: "#94a3b8", fontSize: 10, formatter: (v: number) => fmtSharesCompact(v) },
            splitLine: { lineStyle: { color: "rgba(148,163,184,0.14)" } },
          },
          {
            type: "value",
            name: tr("组合权重"),
            nameTextStyle: { color: "#94a3b8", fontSize: 10 },
            axisLabel: { color: "#94a3b8", fontSize: 10, formatter: "{value}%" },
            splitLine: { show: false },
          },
        ],
        series: [
          {
            name: tr("拆股归一持股数"),
            type: "bar",
            yAxisIndex: 0,
            barMaxWidth: 22,
            itemStyle: { color: "#38bdf8", borderRadius: [3, 3, 0, 0] },
            data: points.map((p) => Math.round(p.sharesAdjusted)),
          },
          {
            name: tr("占组合权重 (%)"),
            type: "line",
            yAxisIndex: 1,
            smooth: true,
            symbolSize: 6,
            lineStyle: { color: "#10b981", width: 2 },
            itemStyle: { color: "#10b981" },
            data: points.map((p) => (p.weight != null ? Number((p.weight * 100).toFixed(2)) : null)),
          },
        ],
      }
    : null;

  const node = useEChart(option, 200);
  if (!points.length) {
    return (
      <div className="flex h-[120px] items-center justify-center text-xs text-fs-muted">
        {tr("暂无历史持仓轨迹")}
      </div>
    );
  }
  return node;
}

export function StockInstitutionalTrendChart({
  history,
}: {
  history: { periodEnd: string; holderCount: number; ownershipPct: number | null }[];
}) {
  const tr = useTr();
  const option = history.length
    ? {
        backgroundColor: "transparent",
        tooltip: {
          trigger: "axis",
          formatter: (params: { axisValue: string; seriesName: string; value: number | null }[]) => {
            if (!Array.isArray(params) || !params.length) return "";
            const lines = [params[0]!.axisValue];
            for (const p of params) {
              const val =
                p.value == null
                  ? "—"
                  : p.seriesName.includes("%")
                    ? fmtPct(p.value / 100)
                    : String(p.value);
              lines.push(`${p.seriesName}: ${val}`);
            }
            return lines.join("<br/>");
          },
        },
        legend: { top: 0, textStyle: { color: "#94a3b8", fontSize: 11 } },
        grid: { left: 52, right: 52, top: 34, bottom: 26 },
        xAxis: {
          type: "category",
          data: history.map((h) => h.periodEnd.slice(0, 7)),
          axisLabel: { color: "#94a3b8", fontSize: 10 },
          axisLine: { lineStyle: { color: "#334155" } },
        },
        yAxis: [
          {
            type: "value",
            name: tr("持股占比"),
            nameTextStyle: { color: "#94a3b8", fontSize: 10 },
            axisLabel: { color: "#94a3b8", fontSize: 10, formatter: "{value}%" },
            splitLine: { lineStyle: { color: "rgba(148,163,184,0.14)" } },
          },
          {
            type: "value",
            name: tr("机构家数"),
            nameTextStyle: { color: "#94a3b8", fontSize: 10 },
            axisLabel: { color: "#94a3b8", fontSize: 10 },
            splitLine: { show: false },
          },
        ],
        series: [
          {
            name: tr("机构持股占比 (%)"),
            type: "line",
            yAxisIndex: 0,
            smooth: true,
            symbolSize: 6,
            lineStyle: { color: "#10b981", width: 2 },
            itemStyle: { color: "#10b981" },
            data: history.map((h) =>
              h.ownershipPct != null ? Number((h.ownershipPct * 100).toFixed(2)) : null,
            ),
          },
          {
            name: tr("持有机构家数"),
            type: "bar",
            yAxisIndex: 1,
            barMaxWidth: 24,
            itemStyle: { color: "rgba(56, 189, 248, 0.45)", borderRadius: [3, 3, 0, 0] },
            data: history.map((h) => h.holderCount),
          },
        ],
      }
    : null;

  const node = useEChart(option, 230);
  if (!history.length) {
    return (
      <div className="flex h-[200px] items-center justify-center text-xs text-fs-muted">
        {tr("暂无历史趋势数据")}
      </div>
    );
  }
  return node;
}

export function ConsensusSectorFlowChart({
  sectors,
  showDelta,
}: {
  sectors: { sector: string; labelZh: string; weight: number; weightDeltaBp: number | null }[];
  showDelta: boolean;
}) {
  const tr = useTr();
  const ordered = [...sectors].reverse();
  const option = ordered.length
    ? {
        backgroundColor: "transparent",
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          valueFormatter: (v: number) => (showDelta ? `${v > 0 ? "+" : ""}${v.toFixed(0)} bp` : `${v.toFixed(2)}%`),
        },
        grid: { left: 96, right: 48, top: 10, bottom: 24 },
        xAxis: {
          type: "value",
          axisLabel: {
            color: "#94a3b8",
            fontSize: 10,
            formatter: showDelta ? "{value}bp" : "{value}%",
          },
          splitLine: { lineStyle: { color: "rgba(148,163,184,0.14)" } },
        },
        yAxis: {
          type: "category",
          data: ordered.map((s) => tr(s.labelZh)),
          axisLabel: { color: "#94a3b8", fontSize: 11 },
          axisLine: { lineStyle: { color: "#334155" } },
        },
        series: [
          {
            name: showDelta ? tr("权重变动 (bp)") : tr("行业配置权重 (%)"),
            type: "bar",
            barMaxWidth: 16,
            data: ordered.map((s) => {
              const val = showDelta ? Number((s.weightDeltaBp ?? 0).toFixed(0)) : Number((s.weight * 100).toFixed(2));
              return {
                value: val,
                itemStyle: {
                  color: showDelta ? (val >= 0 ? "#10b981" : "#f87171") : "#0ea5a4",
                  borderRadius: showDelta ? 2 : [0, 3, 3, 0],
                },
              };
            }),
          },
        ],
      }
    : null;

  const node = useEChart(option, 280);
  if (!ordered.length) {
    return (
      <div className="flex h-[220px] items-center justify-center text-xs text-fs-muted">
        {tr("暂无行业配置数据")}
      </div>
    );
  }
  return node;
}
