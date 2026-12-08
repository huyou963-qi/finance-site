"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import ReactEChartsCore from "echarts-for-react/lib/core";
import { useTr } from "@/i18n/TextProvider";
import { macroEcharts } from "@/lib/chart/macroEcharts";
import { randomUUID } from "@/lib/randomId";
import {
  MAX_STOCK_CHARTS, MAX_STOCK_CHART_SYMBOLS, newStockChart, STOCK_CHART_YEARS,
  type StockChart, type StockChartBoard, type StockChartYears,
} from "@/lib/equity/stockData/chartConfig";
import { stockChartColor, stockChartOption, stockChartTitle, stockChartUnit, stockChartValue } from "@/lib/equity/stockData/chartOption";
import type { StockChartResult } from "@/lib/equity/stockData/chartSeries";
import type { PickedStock } from "./StockPoolPanel";
import { STOCK_CHART_FREQUENCY_LABELS, StockChartSettings } from "./StockChartSettings";

type Props = {
  board: StockChartBoard;
  title?: string;
  stocks: readonly PickedStock[];
  editing: string | null;
  onEdit: (id: string | null) => void;
  onChange: (board: StockChartBoard) => void;
  onSample: () => void;
  onPickStocks: () => void;
};

const secondaryButton = "inline-flex min-h-10 items-center justify-center rounded-lg border border-fs-border bg-white px-3 text-sm font-medium text-slate-700 transition-colors hover:border-blue-200 hover:bg-blue-50 disabled:opacity-45 md:min-h-8 md:text-xs";
const primaryButton = "inline-flex min-h-11 items-center justify-center rounded-lg bg-blue-700 px-3.5 text-sm font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-45 md:min-h-9";

function StockChartCard({ chart, years, symbols, palette, editing, onEdit }: {
  chart: StockChart; years: StockChartYears; symbols: readonly string[]; palette: readonly string[];
  editing: boolean; onEdit: () => void;
}) {
  const tr = useTr();
  const fallbackError = tr("图表取数失败，请稍后重试");
  const [snapshot, setSnapshot] = useState<{ key: string; data?: StockChartResult; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Chart styling is a local concern and should never rerun a market-data query.
  const request = JSON.stringify({ symbols, years: chart.years ?? years, chart: {
    ...chart, colors: undefined, style: chart.mode === "history" ? "line" : "bar",
  } });
  useEffect(() => {
    if (!symbols.length) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/equity/stock-data/charts", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: request, signal: controller.signal,
        });
        const payload = await response.json();
        if (controller.signal.aborted) return;
        setSnapshot(response.ok ? { key: request, data: payload } : { key: request, error: payload.error || fallbackError });
      } catch {
        if (!controller.signal.aborted) setSnapshot({ key: request, error: fallbackError });
      }
    })();
    return () => controller.abort();
  }, [request, symbols.length, attempt, fallbackError]);

  const current = snapshot?.key === request ? snapshot : null;
  const result = current?.data;
  const title = stockChartTitle(chart, tr);
  const option = useMemo(() => result ? stockChartOption(result, chart, palette, tr) : undefined, [result, chart, palette, tr]);
  const hasValues = result?.series.some((series) => series.points.some((point) => point.value !== null));
  const primary = result?.series.filter(({ axis }) => axis === "left") ?? [];
  const detailsAt = chart.mode === "history" && result && hasValues
    ? result.categories.findLastIndex((_, index) => primary.some((series) => series.points[index]?.value != null)) : -1;
  const unit = primary[0]?.unit;
  const granularity = chart.mode === "snapshot" ? tr("同期比较") : tr(STOCK_CHART_FREQUENCY_LABELS[chart.frequency]);
  const axisLabel = chart.secondary && unit && result?.series.find(({ axis }) => axis === "right")?.unit;
  const noBaseline = !!chart.rebase && !!result && !result.baseDate && result.series.some(({ indicatorId }) => indicatorId === "px.close");

  return (
    <article className={`min-w-0 overflow-hidden rounded-xl border bg-white shadow-[0_3px_16px_rgba(34,64,120,0.05)] ${editing ? "border-blue-500 ring-1 ring-blue-100" : "border-slate-200"}`}>
      <header className="flex items-start justify-between gap-2 px-3.5 pb-1.5 pt-3.5 sm:px-4">
        <div className="min-w-0">
          <h3 className="break-words text-[15px] font-semibold tracking-tight text-slate-900">{title}</h3>
          <p className="mt-0.5 text-xs text-slate-600">
            {granularity}
            {unit ? " · " + stockChartUnit(unit, tr) : ""}
            {axisLabel ? " / " + stockChartUnit(axisLabel, tr) : ""}
          </p>
        </div>
        <button type="button" aria-label={tr("设置 {title}", { title })} aria-expanded={editing} className={secondaryButton} onClick={onEdit}>{tr("设置")}</button>
      </header>
      <div className="px-2 sm:px-3">
        {option && hasValues ? (
          <div className="h-[208px] min-w-0 sm:h-[218px]" role="img" aria-label={title + " · " + symbols.join("、")}>
            <ReactEChartsCore echarts={macroEcharts} option={option} style={{ width: "100%", height: "100%" }} notMerge />
          </div>
        ) : (
          <div className="flex h-[208px] flex-col items-center justify-center gap-2 px-4 text-center text-sm text-slate-600 sm:h-[218px]">
            {!symbols.length ? tr("请选择要画图的股票") : current?.error ? tr(current.error) : result ? tr("所选范围内没有可绘制的数据") : tr("正在读取图表数据…")}
            {current?.error ? <button type="button" className={secondaryButton} onClick={() => { setSnapshot(null); setAttempt((n) => n + 1); }}>{tr("重试")}</button> : null}
          </div>
        )}
      </div>
      {detailsAt >= 0 && result ? (
        <div className="mx-3.5 flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 py-2 text-xs tabular-nums sm:mx-4">
          <span className="text-slate-500">{result.categories[detailsAt]}</span>
          {primary.map((series) => {
            const point = series.points[detailsAt];
            if (!point || !series.symbol) return null;
            return <span key={series.key} className="inline-flex items-center gap-1.5 text-slate-700">
              <i aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: stockChartColor(series.symbol, palette, chart.colors) }} />
              <span className="text-slate-500">{series.symbol}</span>
              <span className="font-semibold">{point.value == null ? "—" : stockChartValue(point, series.unit, tr)}</span>
            </span>;
          })}
        </div>
      ) : null}
      {noBaseline ? <p className="px-3.5 pb-3 text-xs text-slate-600">{tr("所选股票没有共同基期，股价按原值显示。")}</p> : null}
    </article>
  );
}

export default function StockChartsWorkspace({ board, title, stocks, editing, onEdit, onChange, onSample, onPickStocks }: Props) {
  const tr = useTr();
  const palette = useMemo(() => stocks.map((item) => item.symbol), [stocks]);
  const symbols = board.symbols ? palette.filter((symbol) => board.symbols!.includes(symbol)) : palette.slice(0, 3);
  const available = stocks.filter((item) => !symbols.includes(item.symbol));
  const active = board.charts.find((chart) => chart.id === editing);
  const hasFiscal = board.charts.some((chart) => chart.frequency === "quarter" || chart.frequency === "year");
  const remove = (id: string) => {
    onChange({ ...board, charts: board.charts.filter((chart) => chart.id !== id) });
    onEdit(null);
  };
  const editor = active ? (
    <StockChartSettings chart={active} symbols={symbols} palette={palette}
      onChange={(replacement) => onChange({ ...board, charts: board.charts.map((chart) => chart.id === replacement.id ? replacement : chart) })}
      onClose={() => onEdit(null)} onRemove={() => remove(active.id)} />
  ) : null;

  return (
    <section aria-label={tr("股票图表工作区")} className="min-w-0 flex-1 bg-[linear-gradient(180deg,#edf3fc_0%,#f7f9fc_175px,#f7f9fc_100%)] px-3 py-4 text-slate-900 sm:px-5 lg:px-7">
      <div className="mx-auto max-w-[1500px]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="min-w-0 break-words text-[20px] font-semibold tracking-tight sm:text-[24px]">{title || tr("自定义图表")}</h2>
          <button type="button" className={primaryButton} disabled={board.charts.length >= MAX_STOCK_CHARTS} onClick={() => {
            const chart = newStockChart(randomUUID().slice(0, 8), { indicatorId: "px.close" });
            onChange({ ...board, charts: [...board.charts, chart] }); onEdit(chart.id);
          }}>{tr("添加图表")}</button>
        </div>
        <div className="my-3 flex flex-wrap items-center gap-2 rounded-xl border border-[#dbe5f3] bg-white/90 p-2">
          <div role="group" aria-label={tr("图表股票")} className="flex min-w-0 flex-wrap gap-1.5">
            {symbols.map((symbol) => (
              <button key={symbol} type="button" className={secondaryButton + " gap-1.5 font-semibold"} aria-label={tr("移除股票 {symbol}", { symbol })}
                onClick={() => onChange({ ...board, symbols: symbols.filter((item) => item !== symbol) })}>
                <i aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: stockChartColor(symbol, palette) }} />
                {symbol}<span aria-hidden="true" className="text-slate-400">×</span>
              </button>
            ))}
          </div>
          {available.length && symbols.length < MAX_STOCK_CHART_SYMBOLS ? (
            <select aria-label={tr("加入股票到图表")} value="" className="min-h-10 max-w-44 rounded-lg border border-dashed border-slate-300 bg-white px-2 text-sm text-slate-700 md:min-h-8 md:text-xs"
              onChange={(e) => onChange({ ...board, symbols: [...symbols, e.target.value] })}>
              <option value="" disabled>{tr("加入股票到图表")}</option>
              {available.map(({ symbol, name }) => <option key={symbol} value={symbol}>{symbol} {name !== symbol ? name : ""}</option>)}
            </select>
          ) : null}
          {!stocks.length ? <button type="button" className={secondaryButton} onClick={onPickStocks}>{tr("添加股票")}</button> : null}
          <label className="flex min-w-0 items-center gap-2 text-sm text-slate-600 sm:ml-auto md:text-xs">
            {tr("模板区间")}
            <select className="min-h-10 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-800 md:min-h-8 md:text-xs" value={board.years}
              onChange={(e) => onChange({ ...board, years: Number(e.target.value) as StockChartYears })}>
              {STOCK_CHART_YEARS.map((years) => <option key={years} value={years}>{tr("近 {years} 年", { years })}</option>)}
            </select>
          </label>
        </div>
        {board.charts.length === 0 ? (
          <div className="flex min-h-56 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-blue-200 bg-white p-5 text-center">
            <p className="font-medium">{tr("用当前股票画图，或从半导体模板开始。")}</p>
            <button type="button" className={secondaryButton} onClick={onSample}>{tr("应用半导体四图模板")}</button>
          </div>
        ) : (
          <div className={`grid items-start gap-3 ${active ? "md:grid-cols-[minmax(0,1fr)_15rem] xl:grid-cols-[minmax(0,1fr)_17rem]" : ""}`}>
            <div className={`grid min-w-0 grid-cols-1 gap-3 ${active ? "xl:grid-cols-2" : "md:grid-cols-2"}`}>
              {board.charts.map((chart) => (
                <Fragment key={chart.id}>
                  {editing === chart.id ? <div className="md:hidden">{editor}</div> : null}
                  <StockChartCard chart={chart} years={board.years} symbols={symbols} palette={palette} editing={editing === chart.id}
                    onEdit={() => onEdit(editing === chart.id ? null : chart.id)} />
                </Fragment>
              ))}
            </div>
            {active ? <div className="hidden min-w-0 md:sticky md:top-3 md:block">{editor}</div> : null}
          </div>
        )}
        {hasFiscal ? <p className="mt-2 text-xs text-slate-600">{tr("财季按各公司财年对齐，悬停查看实际财季截止日。")}</p> : null}
      </div>
    </section>
  );
}
