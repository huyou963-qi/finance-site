"use client";

import { useTr } from "@/i18n/TextProvider";
import {
  defaultStockChartFrequency, isStockChartMetric, MAX_STOCK_CHART_SYMBOLS, stockChartFrequencies, STOCK_CHART_YEARS,
  type StockChart, type StockChartFrequency, type StockChartMetric, type StockChartYears,
} from "@/lib/equity/stockData/chartConfig";
import { chartWindow, chartWithMetric, recentFiscalQuarter } from "@/lib/equity/stockData/chartSeries";
import { stockChartColor } from "@/lib/equity/stockData/chartOption";
import { getIndicator, INDICATORS, RANGE_PRESET_LABELS } from "@/lib/equity/stockData/indicatorRegistry";
import { RANGE_PRESETS, type RangePreset } from "@/lib/equity/stockData/types";

export const STOCK_CHART_FREQUENCY_LABELS: Record<StockChartFrequency, string> = {
  quarter: "按财季", year: "按财年", day: "按交易日", week: "按周末取样", month: "按月末取样", calendarQuarter: "按自然季末取样",
};

const field = "mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-fs-border bg-fs-bg px-2 text-base text-fs-text md:min-h-9 md:text-sm";
const eligible = INDICATORS.filter(({ id }) => isStockChartMetric(id));
const categories = [...new Set(eligible.map(({ path }) => path[0]!))];

export function StockChartSettings({ chart, symbols, palette, onChange, onClose, onRemove }: {
  chart: StockChart; symbols: readonly string[]; palette: readonly string[];
  onChange: (chart: StockChart) => void; onClose: () => void; onRemove: () => void;
}) {
  const tr = useTr();
  const primary = getIndicator(chart.primary.indicatorId)!;
  const today = new Date().toISOString().slice(0, 10);
  const fiscal = chart.fiscalQuarter ?? recentFiscalQuarter(today);
  const frequencies = stockChartFrequencies(primary.id);
  const secondary = eligible.filter(({ id }) => id !== primary.id && stockChartFrequencies(id).includes(chart.frequency));
  const changeMetric = (axis: "primary" | "secondary", metric: StockChartMetric) => onChange({ ...chart, [axis]: metric });
  const history = chart.mode === "history";
  const hasPrice = primary.id === "px.close" || chart.secondary?.indicatorId === "px.close";
  const range = chart.primary.range ?? { kind: "preset", preset: "ytd" };
  const custom = range.kind === "custom" ? range : { kind: "custom" as const, ...chartWindow(today, 1) };

  const label = (id: string) => tr(getIndicator(id)?.label ?? id);
  const optionGroups = categories.map((category) => (
    <optgroup key={category} label={tr(category)}>
      {eligible.filter(({ path }) => path[0] === category).map(({ id }) => <option value={id} key={id}>{label(id)}</option>)}
    </optgroup>
  ));

  const metricParameters = (axis: "primary" | "secondary", metric: StockChartMetric) => {
    const def = getIndicator(metric.indicatorId)!;
    return (
      <>
        {def.params.includes("basis") && (!history || chart.frequency === "quarter") ? (
          <label className="min-w-0 text-xs">
            {axis === "primary" ? tr("主指标财务口径") : tr("右轴财务口径")}
            <select className={field} value={metric.basis ?? "single"} onChange={(e) => changeMetric(axis, { ...metric, basis: e.target.value === "ttm" ? "ttm" : "single" })}>
              <option value="single">{tr("单季")}</option><option value="ttm">TTM</option>
            </select>
          </label>
        ) : null}
        {def.params.includes("adjust") ? (
          <label className="min-w-0 text-xs">
            {axis === "primary" ? tr("主指标复权方式") : tr("右轴复权方式")}
            <select className={field} value={metric.adjust ?? "forward"} onChange={(e) => changeMetric(axis, { ...metric, adjust: e.target.value === "none" ? "none" : "forward" })}>
              <option value="forward">{tr("前复权")}</option><option value="none">{tr("不复权")}</option>
            </select>
          </label>
        ) : null}
      </>
    );
  };

  return (
    <aside className="space-y-3 rounded-xl border border-fs-border bg-fs-bg p-3.5 shadow-sm" aria-label={tr("单图设置")}>
      <header className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{tr("单图设置")}</h3>
        <button type="button" className="min-h-11 rounded-md px-2 text-xs text-fs-muted hover:bg-fs-elevated md:min-h-8" onClick={onClose}>{tr("关闭")}</button>
      </header>
      <label className="block text-xs">
        {tr("图表指标")}
        <select className={field} value={primary.id} onChange={(e) => onChange(chartWithMetric(chart, { indicatorId: e.target.value }))}>{optionGroups}</select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="min-w-0 text-xs">
          {tr("比较方式")}
          <select className={field} value={chart.mode} onChange={(e) => {
            const mode = e.target.value === "history" ? "history" : "snapshot";
            onChange(mode === "history" ? { ...chart, mode, frequency: defaultStockChartFrequency(primary.id), style: "line" }
              : { ...chart, mode, secondary: undefined, rebase: false, style: "bar" });
          }}>
            <option value="history" disabled={!frequencies.length}>{tr("历史走势")}</option>
            <option value="snapshot">{tr("同期比较")}</option>
          </select>
        </label>
        <label className="min-w-0 text-xs">
          {tr("图型")}
          <select className={field} value={chart.style} disabled={!history} onChange={(e) => onChange({ ...chart, style: e.target.value as StockChart["style"] })}>
            <option value="line">{tr("折线图")}</option><option value="bar">{tr("柱状图")}</option><option value="area">{tr("面积图")}</option>
          </select>
        </label>
      </div>
      {history ? (
        <>
          <div className="grid grid-cols-2 gap-2">
            <label className="min-w-0 text-xs">
              {tr("图表频率")}
              <select className={field} value={chart.frequency} onChange={(e) => {
                const frequency = e.target.value as StockChartFrequency;
                onChange({ ...chart, frequency, secondary: chart.secondary && stockChartFrequencies(chart.secondary.indicatorId).includes(frequency) ? chart.secondary : undefined });
              }}>
                {frequencies.map((item) => <option key={item} value={item}>{tr(STOCK_CHART_FREQUENCY_LABELS[item])}</option>)}
              </select>
            </label>
            <label className="min-w-0 text-xs">
              {tr("时间范围")}
              <select className={field} value={chart.years ?? ""} onChange={(e) => onChange({ ...chart, years: e.target.value ? Number(e.target.value) as StockChartYears : undefined })}>
                <option value="">{tr("跟随模板")}</option>
                {STOCK_CHART_YEARS.map((years) => <option key={years} value={years}>{tr("近 {years} 年", { years })}</option>)}
              </select>
            </label>
          </div>
          {secondary.length ? (
            <label className="block text-xs">
              {tr("右轴指标")}
              <select className={field} value={chart.secondary?.indicatorId ?? ""} onChange={(e) => onChange({
                ...chart, secondary: e.target.value ? { indicatorId: e.target.value } : undefined,
              })}>
                <option value="">{tr("无")}</option>
                {secondary.map(({ id }) => <option key={id} value={id}>{label(id)}</option>)}
              </select>
            </label>
          ) : null}
          {hasPrice ? (
            <label className="flex min-h-11 items-center gap-2 text-xs md:min-h-8">
              <input type="checkbox" checked={!!chart.rebase} onChange={(e) => onChange({ ...chart, rebase: e.target.checked })} />
              {tr("股价统一起点为 100")}
            </label>
          ) : null}
        </>
      ) : primary.params.includes("period") ? (
        <fieldset>
          <legend className="text-xs">{tr("对比财季")}</legend>
          <div className="grid grid-cols-2 gap-2">
            <select aria-label={tr("财年")} className={field} value={fiscal.year} onChange={(e) => onChange({ ...chart, fiscalQuarter: { ...fiscal, year: Number(e.target.value) } })}>
              {Array.from({ length: Math.max(new Date().getFullYear(), fiscal.year) - 1989 }, (_, index) => Math.max(new Date().getFullYear(), fiscal.year) - index).map((year) => <option key={year} value={year}>FY{year}</option>)}
            </select>
            <select aria-label={tr("财季")} className={field} value={fiscal.q} onChange={(e) => onChange({ ...chart, fiscalQuarter: { ...fiscal, q: Number(e.target.value) as typeof fiscal.q } })}>
              {[1, 2, 3, 4].map((quarter) => <option key={quarter} value={quarter}>Q{quarter}</option>)}
            </select>
          </div>
        </fieldset>
      ) : primary.params.includes("asOf") ? (
        <label className="block text-xs">
          {tr("截止日")}
          <input type="date" className={field} min="1990-01-01" max={today} value={chart.asOfDate ?? today} onChange={(e) => onChange({ ...chart, asOfDate: e.target.value || undefined })} />
        </label>
      ) : (
        <>
          <label className="block text-xs">
            {tr("统计区间")}
            <select className={field} value={range.kind === "preset" ? range.preset : "custom"} onChange={(e) =>
              changeMetric("primary", { ...chart.primary, range: e.target.value === "custom"
                ? { kind: "custom", from: custom.from, to: custom.to }
                : { kind: "preset", preset: e.target.value as RangePreset } })}>
              {RANGE_PRESETS.map((preset) => <option key={preset} value={preset}>{tr(RANGE_PRESET_LABELS[preset])}</option>)}
              <option value="custom">{tr("自定义日期")}</option>
            </select>
          </label>
          {range.kind === "custom" ? (
            <div className="grid grid-cols-1 gap-2">
              {(["from", "to"] as const).map((key) => (
                <label key={key} className="min-w-0 text-xs">
                  {key === "from" ? tr("开始日期") : tr("结束日期")}
                  <input className={field} type="date" min={key === "from" ? "1990-01-01" : range.from}
                    max={key === "from" ? range.to : today} value={range[key]} onChange={(e) => {
                      const date = e.target.value;
                      if (!date || !e.target.validity.valid) return;
                      changeMetric("primary", { ...chart.primary, range: { ...range, [key]: date } });
                    }} />
                </label>
              ))}
            </div>
          ) : null}
        </>
      )}
      <div className="grid grid-cols-2 gap-2">
        {metricParameters("primary", chart.primary)}
        {chart.secondary ? metricParameters("secondary", chart.secondary) : null}
      </div>
      {history && symbols.length ? (
        <details className="rounded-lg border border-fs-border px-2.5 py-1">
          <summary className="min-h-8 cursor-pointer py-1.5 text-xs font-medium">{tr("曲线配色")}</summary>
          <div className="mt-1 flex flex-wrap gap-2 pb-1">
            {symbols.map((symbol) => (
              <label key={symbol} className="inline-flex min-h-10 items-center gap-1.5 text-xs">
                <input type="color" aria-label={tr("{symbol} 的图表颜色", { symbol })} className="h-7 w-8 cursor-pointer rounded border border-fs-border"
                  value={stockChartColor(symbol, palette, chart.colors)} onChange={(e) => {
                    const colors = { ...chart.colors, [symbol]: e.target.value };
                    if (Object.keys(colors).length > MAX_STOCK_CHART_SYMBOLS) {
                      for (const key of Object.keys(colors)) if (!symbols.includes(key)) delete colors[key];
                    }
                    onChange({ ...chart, colors });
                  }} />
                {symbol}
              </label>
            ))}
          </div>
        </details>
      ) : null}
      <button type="button" className="min-h-11 rounded-md border border-fs-border px-2.5 text-xs text-fs-muted hover:bg-fs-elevated md:min-h-8" onClick={onRemove}>{tr("移除此图")}</button>
    </aside>
  );
}
