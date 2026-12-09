import type { EChartsOption } from "echarts";
import { identityTr, type Tr } from "@/i18n/text";
import type { NberRecessionBand } from "@/lib/data/nberRecessionBands";
import { DEFAULT_MACRO_CHART_DISPLAY_CONFIG, type MacroSeriesVisualConfigMap } from "@/lib/macroChart/shared";
import { macroPayloadToChartOption } from "@/lib/macroChart/timeSeries";
import type { StockChart, StockChartLegendPosition, StockChartMetric, StockChartTransform } from "./chartConfig";
import type { StockChartPoint, StockChartResult, StockChartSeries } from "./chartSeries";
import { formatCellValue } from "./display";
import { getIndicator, UNIT_LABELS } from "./indicatorRegistry";

const COLORS = ["#2563c9", "#008271", "#b66113", "#7955b5", "#b0446e", "#377a4b", "#087c9e", "#725843"];
const axisNumber = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });

export function stockChartColor(
  symbol: string | undefined,
  symbols: readonly string[],
  colors?: StockChart["colors"],
  boardColors?: StockChart["colors"],
): string {
  if (symbol && colors && Object.hasOwn(colors, symbol)) return colors[symbol]!;
  if (symbol && boardColors && Object.hasOwn(boardColors, symbol)) return boardColors[symbol]!;
  return COLORS[Math.max(0, symbols.indexOf(symbol ?? "")) % COLORS.length]!;
}

export const STOCK_CHART_TRANSFORM_LABELS: Record<StockChartTransform, string> = {
  yoy: "同比 %",
  pop: "环比 %",
  yoyDiff: "同比变化",
  popDiff: "环比变化",
  index100: "起点 = 100",
};

export function stockChartMetricLabel(
  metric: Pick<StockChartMetric, "indicatorId" | "transform">,
  tr: Tr = identityTr,
): string {
  const base = tr(getIndicator(metric.indicatorId)?.label ?? metric.indicatorId);
  return metric.transform ? `${base} · ${tr(STOCK_CHART_TRANSFORM_LABELS[metric.transform])}` : base;
}

export function stockChartTitle(chart: StockChart, tr: Tr = identityTr): string {
  const custom = chart.title?.trim();
  if (custom) return custom;
  const label = stockChartMetricLabel(chart.primary, tr);
  return chart.secondary ? label + " / " + stockChartMetricLabel(chart.secondary, tr) : label;
}

export function stockChartUnit(unit: StockChartSeries["unit"], tr: Tr = identityTr): string {
  if (unit === "index") return tr("基期 = 100");
  if (unit === "pp") return tr("百分点 (pp)");
  return tr(UNIT_LABELS[unit]);
}

export function stockChartValue(point: StockChartPoint, unit: StockChartSeries["unit"], tr: Tr = identityTr): string {
  if (unit === "pp") {
    if (point.value == null) return formatCellValue("pct", { v: null, s: point.status }, undefined, tr).text;
    const pp = point.value * 100;
    const sign = pp > 0 ? "+" : "";
    return `${sign}${pp.toFixed(2)} pp`;
  }
  return formatCellValue(unit === "index" ? "number" : unit, { v: point.value, s: point.status }, undefined, tr).text;
}

export type StockChartDisplayOptions = {
  showLegend?: boolean;
  legendPosition?: StockChartLegendPosition;
  showEndLabel?: boolean;
  boardColors?: StockChart["colors"];
  showRecessionShading?: boolean;
  recessionBands?: readonly NberRecessionBand[];
};

export function stockChartOption(
  data: StockChartResult,
  chart: StockChart,
  symbols: readonly string[],
  tr: Tr = identityTr,
  compact = true,
  display?: StockChartDisplayOptions,
): EChartsOption {
  const bothAxes = data.series.some(({ axis }) => axis === "right");
  const showLegend = chart.showLegend ?? display?.showLegend ?? true;
  const legendPosition: StockChartLegendPosition = chart.legendPosition ?? display?.legendPosition ?? "bottom";
  const showEndLabel = chart.showEndLabel ?? display?.showEndLabel ?? false;
  const names = data.series.map((series) => {
    const metric = stockChartMetricLabel(series, tr);
    return series.symbol ? (bothAxes ? `${series.symbol} · ${metric}` : series.symbol) : metric;
  });
  const visual: MacroSeriesVisualConfigMap = Object.fromEntries(data.series.map((series) => [
    series.key, {
      axis: series.axis,
      chartType: series.axis === "right" ? "dashedLine" : chart.style,
      color: stockChartColor(series.symbol, symbols, chart.colors, display?.boardColors),
      connectNulls: false,
      smooth: false,
      showSymbol: false,
      showEndLabel,
    },
  ]));
  const option = macroPayloadToChartOption({
    categories: data.categories,
    series: data.series.map((series, i) => ({
      key: series.key, name: names[i]!, data: series.points.map(({ value }) => value),
    })),
  }, {
    compact, seriesVisualMap: visual,
    recessionBands:
      chart.mode === "history" && display?.showRecessionShading ? display.recessionBands : undefined,
    displayConfig: {
      ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG, showLegend,
      showRegimeShading: false,
      showRecessionShading: chart.mode === "history" && Boolean(display?.showRecessionShading),
      lineSmooth: false,
      lineWidth: 2, xLabelRotate: 0, legendPosition,
    },
  });
  // Keep values visible even if a financial or price series contains only isolated observations.
  if (Array.isArray(option.series)) {
    option.series = option.series.map((rendered, i) => {
      const points = data.series[i]?.points;
      if (rendered.type !== "line" || !points) return rendered;
      const isolated = new Set(points.flatMap((point, p) =>
        point.value != null && points[p - 1]?.value == null && points[p + 1]?.value == null ? [p] : []));
      return isolated.size ? {
        ...rendered, showSymbol: true, showAllSymbol: true,
        symbolSize: (_value: unknown, params: { dataIndex: number }) => isolated.has(params.dataIndex) ? 6 : 0,
      } : rendered;
    });
  }
  if (showLegend && option.legend && !Array.isArray(option.legend)) {
    option.legend = {
      ...option.legend,
      type: "scroll",
      left: "center",
      top: legendPosition === "top" ? 0 : undefined,
      bottom: legendPosition === "bottom" ? 0 : undefined,
      itemWidth: 12,
      itemHeight: 7,
      itemGap: 10,
      padding: [2, 6],
      textStyle: { color: "#454542", fontSize: 10 },
    };
  }
  const topPad = showLegend && legendPosition === "top" ? 24 : 10;
  const bottomPad = showLegend && legendPosition === "bottom" ? 24 : 6;
  option.grid = { top: topPad, left: 6, right: 8, bottom: bottomPad, containLabel: true };
  if (option.xAxis && !Array.isArray(option.xAxis)) {
    option.xAxis = { ...option.xAxis, axisLabel: {
      color: "#6b6b66", rotate: 0, hideOverlap: true,
      showMinLabel: !bothAxes, fontSize: 9.5, margin: 5,
      formatter: (label: string) => {
        if (/^FY\d{4} Q/.test(label)) return label.slice(4);
        if (label.startsWith("FY")) return label.slice(2);
        if (/^\d{4}-\d{2}-\d{2}$/.test(label)) return chart.frequency === "month" ? label.slice(2, 7) : label.slice(2);
        return label;
      },
    } };
  }
  if (Array.isArray(option.yAxis)) {
    option.yAxis = option.yAxis.map((axis, i) => {
      const unit = data.series.find((series) => series.axis === (i === 0 ? "left" : "right"))?.unit ?? "number";
      const leftBars = i === 0 && chart.style === "bar";
      // A truncated bar baseline changes the apparent magnitude.
      const clampMin = leftBars && typeof axis.min === "number" && axis.min > 0 ? { min: 0 } : {};
      const clampMax = leftBars && typeof axis.max === "number" && axis.max < 0 ? { max: 0 } : {};
      const manualMin = i === 0 && typeof chart.yMin === "number" ? { min: chart.yMin } : {};
      const manualMax = i === 0 && typeof chart.yMax === "number" ? { max: chart.yMax } : {};
      const useLog =
        i === 0 &&
        Boolean(chart.yLog) &&
        !leftBars &&
        data.series
          .filter((s) => s.axis === "left")
          .every((s) => s.points.every((p) => p.value == null || p.value > 0));
      return {
        ...axis,
        ...clampMin,
        ...clampMax,
        ...manualMin,
        ...manualMax,
        ...(useLog ? { type: "log" as const } : {}),
        name: undefined,
        axisLabel: {
          color: "#6b6b66",
          fontSize: 9.5,
          margin: 5,
          formatter: (value: number) =>
            unit === "pct"
              ? axisNumber.format(value * 100) + "%"
              : unit === "pp"
                ? axisNumber.format(value * 100) + " pp"
                : axisNumber.format(value),
        },
        splitLine: { show: i === 0, lineStyle: { color: "#f0f0ed" } },
      };
    });
  }
  option.tooltip = {
    trigger: "axis", renderMode: "richText", confine: true, backgroundColor: "#ffffff", borderColor: "#d7e2f0",
    textStyle: { color: "#253653", fontSize: 11 },
    axisPointer: { type: "line", lineStyle: { color: "#8ba5c9", type: "dashed" } },
    formatter: (input) => {
      const items = Array.isArray(input) ? input : [input];
      const first = items[0];
      if (!first) return "";
      const i = first.dataIndex;
      const details = data.series.map((series, s) => {
        const point = series.points[i];
        if (!point) return "";
        const category = data.categories[i];
        const period = chart.mode === "snapshot" && point.actualPeriod !== point.actualDate ? point.actualPeriod : "";
        return [series.symbol ? names[s] : tr(getIndicator(series.indicatorId)?.label ?? series.indicatorId),
          stockChartValue(point, series.unit, tr), period, point.actualDate !== category ? point.actualDate : ""].filter(Boolean).join(" · ");
      }).filter(Boolean);
      return [data.categories[i], ...details].join("\n");
    },
  };
  if (chart.mode === "history" && data.categories.length > 36) {
    option.dataZoom = [{ type: "inside", xAxisIndex: 0, filterMode: "none", zoomOnMouseWheel: "ctrl", moveOnMouseMove: true }];
  }
  return option;
}
