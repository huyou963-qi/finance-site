import {
  HistogramSeries,
  LineSeries,
  type CandlestickData,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  type PriceFormat,
  type Time,
} from "lightweight-charts";
import {
  formulaOutputColor,
  formulaOutputData,
  type FormulaPreset,
} from "@/lib/chart/formulaIndicators";
import type { IndicatorProgram } from "@/lib/chart/indicatorFormula";
import type { IndicatorSettings } from "@/lib/chart/indicatorSettings";
import type { KlineCandleColors } from "@/lib/chart/klineColorScheme";
import type { SubPaneContent } from "@/lib/chart/subPaneIndicators";
import {
  kdj,
  macd,
  rsi,
} from "@/lib/chart/technicalIndicators";

/** 副图指标参数（KDJ / MACD / RSI 由用户设置面板调节） */
export type SubPaneIndicatorParams = Pick<IndicatorSettings, "kdj" | "macd" | "rsi">;

export type SubPaneScaleKey = "a" | "b";

export type SubPaneSeriesApi = ISeriesApi<"Line" | "Histogram", Time>;

export type SubPaneHandles = {
  content: SubPaneContent;
  program?: IndicatorProgram;
  unsupported: boolean;
  series: SubPaneSeriesApi[];
};

export type SubPaneSlot = 1 | 2;

/** 副图顶栏高度（px）；scaleMargins 同步预留，避免压在成交量柱/指标线上 */
export const SUB_PANE_TOOLBAR_PX = 46;

/** 收起的副图共用时间轴下方的一行恢复入口。 */
export const COLLAPSED_SUB_PANE_BAR_PX = 46;

export const emptySubPanes = (): Record<SubPaneSlot, SubPaneHandles | undefined> => ({
  1: undefined,
  2: undefined,
});

/**
 * 顶栏 top 写入 chart 容器 CSS 变量，与测量同一时刻生效。
 * 若只用 React `style={{ top: n }}`，setState 可能晚于绘制提交，拖分界时副图2 顶栏会慢一拍，点按钮再渲染才对齐。
 */
export function writeToolbarTopCssVars(
  area: HTMLElement,
  slot1: { top: number } | null,
  slot2: { top: number } | null,
): void {
  if (slot1) {
    area.style.setProperty("--kline-sp1-top", `${slot1.top}px`);
  } else {
    area.style.removeProperty("--kline-sp1-top");
  }
  if (slot2) {
    area.style.setProperty("--kline-sp2-top", `${slot2.top}px`);
  } else {
    area.style.removeProperty("--kline-sp2-top");
  }
}

/** 按当前 pane 高度把顶栏换算进 scaleMargins，使绘制区始终在该条带之下 */
export function applySubPaneToolbarScaleMargins(
  chart: IChartApi,
  toolbarPx: number,
  subPane1: { visible: boolean; content: SubPaneContent },
  subPane2: { visible: boolean; content: SubPaneContent },
): void {
  const panes = chart.panes();
  let index = 1;
  for (const [slot, pane] of [["a", subPane1], ["b", subPane2]] as const) {
    if (!pane.visible) continue;
    const paneIndex = index++;
    const height = panes[paneIndex]?.getHeight();
    if (!height) continue;
    const top = Math.max(pane.content === "macd" ? 0.3 : 0.12, Math.min(0.82, toolbarPx / height));
    const scales = pane.content === "volume" ? [`vol_${slot}`]
      : pane.content === "macd" ? [`macd_${slot}`, "right"] : ["right"];
    for (const scale of scales) {
      chart.priceScale(scale, paneIndex).applyOptions({ scaleMargins: { top, bottom: 0 } });
    }
  }
}

export function indicatorPriceFormat(format: FormulaPreset["format"]): PriceFormat | undefined {
  if (format === "percent") return { type: "percent", precision: 2, minMove: 0.01 };
  if (format === "volume") return { type: "volume", precision: 0, minMove: 1 };
  if (format === "multiple") return { type: "custom", minMove: 0.01, formatter: value => `${value.toFixed(2)}×` };
}

export function subPaneVolumeData(
  candles: CandlestickData[],
  volumes: number[],
  colors: KlineCandleColors,
) {
  return candles.map((candle, i) => {
    const value = volumes[i];
    if (!Number.isFinite(value)) return { time: candle.time };
    return { time: candle.time, value, color: candle.close >= candle.open ? colors.volumeUp : colors.volumeDown };
  });
}

export function appendSubPaneSeries(
  chart: IChartApi,
  candles: CandlestickData[],
  volumes: number[],
  paneIndex: number,
  content: SubPaneContent,
  scaleKey: SubPaneScaleKey,
  ttmPeLine: LineData[],
  params: SubPaneIndicatorParams,
  candleColors: KlineCandleColors,
  program: IndicatorProgram | undefined,
  actualVolumes: readonly number[] | undefined,
  preset: FormulaPreset | undefined,
  unsupported: boolean,
): SubPaneSeriesApi[] {
  if (!candles.length) return [];
  if (unsupported && content !== "volume" && content !== "macd") return [chart.addSeries(LineSeries, { priceLineVisible: false }, paneIndex)];
  if (program) {
    const points = formulaOutputData(program, candles, actualVolumes, candleColors);
    const priceFormat = indicatorPriceFormat(preset?.format);
    return program.outputs.map((output, i) => {
      const options = {
        color: formulaOutputColor(output, i),
        title: i === 0 && preset?.id === "formula:atrp" ? preset.name : output.name,
        priceLineVisible: false,
        ...(priceFormat ? { priceFormat } : {}),
      };
      const series = output.plot === "line"
        ? chart.addSeries(LineSeries, { ...options, lineWidth: 1 }, paneIndex)
        : chart.addSeries(HistogramSeries, options, paneIndex);
      series.setData(points[i]!);
      return series;
    });
  }
  if (content === "volume") {
    const sid = `vol_${scaleKey}`;
    const vol = chart.addSeries(
      HistogramSeries,
      {
        title: "成交量",
        priceFormat: { type: "volume" },
        priceScaleId: sid,
      },
      paneIndex,
    );
    chart.priceScale(sid, paneIndex).applyOptions({
      scaleMargins: { top: 0.14, bottom: 0 },
    });
    vol.setData(subPaneVolumeData(candles, volumes, candleColors));
    return [vol];
  }
  if (content === "kdj") {
    const { k, d, j } = kdj(candles, params.kdj.n, params.kdj.m1, params.kdj.m2);
    const ks = chart.addSeries(
      LineSeries,
      { title: "K", color: "#fbbf24", lineWidth: 1 },
      paneIndex,
    );
    const ds = chart.addSeries(
      LineSeries,
      { title: "D", color: "#60a5fa", lineWidth: 1 },
      paneIndex,
    );
    const js = chart.addSeries(
      LineSeries,
      { title: "J", color: "#f472b6", lineWidth: 1 },
      paneIndex,
    );
    ks.setData(k);
    ds.setData(d);
    js.setData(j);
    return [ks, ds, js];
  }
  if (content === "macd") {
    const { dif, dea, hist } = macd(
      unsupported ? [] : candles,
      params.macd.fast,
      params.macd.slow,
      params.macd.signal,
    );
    const sid = `macd_${scaleKey}`;
    const difs = chart.addSeries(
      LineSeries,
      { title: "DIF", color: "#fbbf24", lineWidth: 1 },
      paneIndex,
    );
    const deas = chart.addSeries(
      LineSeries,
      { title: "DEA", color: "#60a5fa", lineWidth: 1 },
      paneIndex,
    );
    const hi = chart.addSeries(
      HistogramSeries,
      { title: "MACD", color: candleColors.volumeUp, priceScaleId: sid },
      paneIndex,
    );
    chart.priceScale(sid, paneIndex).applyOptions({
      scaleMargins: { top: 0.3, bottom: 0 },
    });
    difs.setData(dif);
    deas.setData(dea);
    hi.setData(hist);
    return [difs, deas, hi];
  }
  if (content === "rsi") {
    const r = rsi(candles, params.rsi.period);
    const rs = chart.addSeries(
      LineSeries,
      { title: "RSI", color: "#a78bfa", lineWidth: 1 },
      paneIndex,
    );
    rs.setData(r);
    return [rs];
  }
  if (content === "ttmpe") {
    const rs = chart.addSeries(
      LineSeries,
      {
        title: "TTM PE",
        priceFormat: indicatorPriceFormat("multiple"),
        color: "#22d3ee",
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: true,
      },
      paneIndex,
    );
    if (ttmPeLine.length) rs.setData(ttmPeLine);
    return [rs];
  }
  // 保持公式切换与数据可用性变化中的窗格顺序。
  return [chart.addSeries(LineSeries, { priceLineVisible: false }, paneIndex)];
}

export function updateSubPaneSeriesData(
  handles: SubPaneHandles | undefined,
  content: SubPaneContent,
  candles: CandlestickData[],
  volumes: number[],
  ttmPeLine: LineData[],
  params: SubPaneIndicatorParams,
  candleColors: KlineCandleColors,
  program: IndicatorProgram | undefined,
  actualVolumes: readonly number[] | undefined,
): void {
  if (!handles || handles.unsupported || handles.content !== content || handles.program !== program || !candles.length) return;
  const apis = handles.series;
  if (program) {
    const points = formulaOutputData(program, candles, actualVolumes, candleColors);
    apis.forEach((api, i) => api.setData(points[i]!));
    return;
  }
  if (content === "volume" && apis[0]) {
    apis[0].setData(subPaneVolumeData(candles, volumes, candleColors));
    return;
  }
  if (content === "kdj" && apis.length >= 3) {
    const { k, d, j } = kdj(candles, params.kdj.n, params.kdj.m1, params.kdj.m2);
    apis[0]!.setData(k);
    apis[1]!.setData(d);
    apis[2]!.setData(j);
    return;
  }
  if (content === "macd" && apis.length >= 3) {
    const { dif, dea, hist } = macd(
      candles,
      params.macd.fast,
      params.macd.slow,
      params.macd.signal,
    );
    apis[0]!.setData(dif);
    apis[1]!.setData(dea);
    apis[2]!.setData(hist);
    return;
  }
  if (content === "rsi" && apis[0]) {
    apis[0].setData(rsi(candles, params.rsi.period));
    return;
  }
  if (content === "ttmpe" && apis[0]) {
    apis[0].setData(ttmPeLine);
  }
}
