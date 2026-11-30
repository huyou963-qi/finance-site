"use client";

import { useMemo, useState } from "react";
import { useTr } from "@/i18n/TextProvider";
import type { DisplayIssuerReport } from "@/lib/equity/issuerFinancialReportStore";
import { issuerOverviewRow, type ReportFrequency } from "@/lib/equity/issuerFinancialReports";
import { formatCompactMoney, formatPct } from "@/lib/equity/formatFundamentalsDisplay";
import { buildOverviewDimensions, chooseOverviewProfile, findComparableIssuerPeriod, sliceOverviewDimensions } from "@/lib/equity/overviewDimensions";
import { readStatementLines, STATEMENT_PROFILE_NAMES } from "@/lib/equity/statementTemplate";
import { StockStatementsTable, type StatementPeriod } from "./StockStatementsTable";
import { OverviewChartGrid, OverviewPeriodRange } from "./OverviewChartGrid";
import type { IssuerValuationBasis } from "@/lib/equity/issuerValuationHistory";
import type { ValuationHistory } from "@/lib/equity/valuationHistory";

const frequencies: ReportFrequency[] = ["FY","H","Q"];
type IssuerValuation = { basis: IssuerValuationBasis; history: ValuationHistory };

export function IssuerStatements({ reports, mode = "statements", valuation }: {
  reports: DisplayIssuerReport[];
  mode?: "overview" | "statements";
  valuation?: IssuerValuation;
}) {
  const tr = useTr();
  const labels = { FY: tr("年度"), H: tr("半年"), Q: tr("季度") };
  const available = frequencies.filter(frequency => reports.some(report => report.frequency === frequency));
  const [selected, setSelected] = useState<ReportFrequency>("FY");
  const frequency = available.includes(selected) ? selected : available[0];
  const selectedReports = useMemo(() => reports.filter(report => report.frequency === frequency), [reports, frequency]);
  const currencies = [...new Set(selectedReports.map(report => report.currency))];
  const [selectedCurrency, setSelectedCurrency] = useState<string>();
  const [ranges, setRanges] = useState<Record<string, [number, number]>>({});
  const [valueMode, setValueMode] = useState<"value" | "yoy">("value");
  const currency = selectedCurrency && currencies.includes(selectedCurrency) ? selectedCurrency : selectedReports.at(-1)?.currency;
  const matched = useMemo(() => selectedReports.filter(report => report.currency === currency), [selectedReports, currency]);
  const rows: StatementPeriod[] = useMemo(() => matched.map(report => ({
    ...report.fields, ...report.metrics, period: report.end, fiscalDate: report.end,
    lines: readStatementLines({ ...report.fields, netIncomeIncludingNci: report.fields.profitLoss }),
    source: { url: report.sourceUrl, form: report.form, currency: report.currency, filed: report.filed,
      start: report.start, taxonomy: report.taxonomy === "ifrs-full" ? "IFRS" : "US-GAAP" },
  })), [matched]);
  const comparable = useMemo(() => {
    const periods = matched.map(report => ({ fiscalDate: report.end, periodStart: report.start }));
    return periods.map((_, i) => findComparableIssuerPeriod(periods, i));
  }, [matched]);

  if (!rows.length || !frequency || !currency) return null;
  const last = matched.length - 1;
  const startDate = new Date(matched[last]!.end);
  startDate.setUTCFullYear(startDate.getUTCFullYear() - 5);
  const defaultStart = matched.findIndex(report => Date.parse(report.end) > startDate.getTime());
  const key = frequency + ":" + currency;
  const [rangeStart, rangeEnd] = ranges[key] ?? [defaultStart, last];
  return (
    <section aria-label={mode === "overview" ? tr("概览") : tr("财务申报报表")} className="min-w-0 space-y-3 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-1 text-sm font-medium text-fs-text">{mode === "overview" ? tr("概览") : tr("财务申报报表")}</h3>
        <div role="group" aria-label={tr("报告频率")} className="inline-flex flex-wrap gap-1">
          {available.map(item => (
            <button key={item} type="button" aria-pressed={item === frequency} onClick={() => setSelected(item)}
              className={`min-h-9 rounded px-3 text-xs sm:min-h-7 ${item === frequency ? "bg-fs-accent/20 text-fs-accent-text" : "text-fs-muted hover:text-fs-text"}`}>
              {labels[item]}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 text-xs text-fs-muted">
          {tr("财报币种")}
          {currencies.length > 1 ? (
            <select aria-label={tr("财报币种")} className="rounded border border-fs-border bg-fs-bg px-1.5 py-1 text-fs-text"
              value={currency} onChange={event => setSelectedCurrency(event.target.value)}>
              {currencies.map(code => <option key={code}>{code}</option>)}
            </select>
          ) : <span className="text-fs-text">{currency}</span>}
        </div>
        <OverviewPeriodRange periods={rows.map(row => row.period)} rangeStart={rangeStart} rangeEnd={rangeEnd}
          onChange={(start, end) => setRanges(previous => ({ ...previous, [key]: [start, end] }))} />
      </div>
      <p className="text-xs text-fs-muted">{tr("金额采用各期财报币种。点击期末日期可查看 SEC 原始申报。")}</p>
      {frequency === "Q" && matched.slice(rangeStart, rangeEnd + 1).some(report => report.fields.ocf == null) ? (
        <p className="text-xs text-fs-muted">{tr("部分季度缺少可核验的单季现金流，相关科目保留空白。")}</p>
      ) : null}
      {mode === "overview" ? (
        <IssuerOverview reports={matched} frequency={frequency} currency={currency} rangeStart={rangeStart} rangeEnd={rangeEnd}
          valuation={frequency === "FY" && valuation?.basis.currency === currency ? valuation : undefined} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="flex items-center rounded border border-fs-border p-0.5">
              {([["value", tr("数值")], ["yoy", tr("同比")]] as const).map(([mode, label]) => (
                <button key={mode} type="button" aria-pressed={valueMode === mode} onClick={() => setValueMode(mode)}
                  className={`min-h-8 rounded px-2 ${valueMode === mode ? "bg-fs-accent/20 text-fs-accent-text" : "text-fs-muted hover:text-fs-text"}`}>
                  {label}
                </button>
              ))}
            </div>
            {valueMode === "yoy" ? <span className="text-fs-muted">{tr("同比比较同币种的上年同期，利润率显示百分点变化。")}</span> : null}
          </div>
          <StockStatementsTable rows={rows} valueMode={valueMode} yoyLag={1} yoyPeriods={comparable} visibleRange={[rangeStart, rangeEnd]} />
        </>
      )}
    </section>
  );
}

function IssuerOverview({ reports, frequency, currency, rangeStart, rangeEnd, valuation }: {
  reports: DisplayIssuerReport[];
  frequency: ReportFrequency;
  currency: string;
  rangeStart: number;
  rangeEnd: number;
  valuation?: IssuerValuation;
}) {
  const tr = useTr();
  const rows = useMemo(() => reports.map(report => issuerOverviewRow(report, report.metrics)), [reports]);
  const profile = chooseOverviewProfile(rows);
  const dimensions = useMemo(
    () => sliceOverviewDimensions(buildOverviewDimensions(rows, profile, frequency), rangeStart, rangeEnd),
    [rows, profile, frequency, rangeStart, rangeEnd],
  );
  const latest = reports[rangeEnd]!;
  const periods = reports.slice(rangeStart, rangeEnd + 1).reverse();
  const last = rangeEnd === reports.length - 1;
  const from = Date.parse(reports[rangeStart]!.start) / 1000;
  const until = last ? Infinity : Date.parse(latest.end) / 1000;
  const valuationPoints = valuation?.history.points.filter(point => point.t >= from && point.t <= until);
  const items = [
    { name: tr("营业收入"), value: (r: DisplayIssuerReport) => r.fields.revenue, format: formatCompactMoney },
    { name: tr("归母净利润"), value: (r: DisplayIssuerReport) => r.fields.netIncome, format: formatCompactMoney },
    { name: tr("净利润（含少数股东）"), value: (r: DisplayIssuerReport) => r.fields.profitLoss, format: formatCompactMoney },
    { name: tr("资产总计"), value: (r: DisplayIssuerReport) => r.fields.totalAssets, format: formatCompactMoney },
    { name: tr("经营活动现金流净额"), value: (r: DisplayIssuerReport) => r.fields.ocf, format: formatCompactMoney },
    { name: tr("自由现金流"), value: (r: DisplayIssuerReport) => r.metrics.fcf, format: formatCompactMoney },
    { name: tr("毛利率"), value: (r: DisplayIssuerReport) => r.metrics.grossMargin, format: formatPct },
    { name: tr("营业利润率"), value: (r: DisplayIssuerReport) => r.metrics.opMargin, format: formatPct },
    { name: tr("净利率"), value: (r: DisplayIssuerReport) => r.metrics.netMargin, format: formatPct },
  ].filter(item => periods.some(report => item.value(report) != null));

  return (
    <>
      <div className="flex flex-wrap items-baseline gap-2 text-xs text-fs-muted">
        <span>{rangeEnd === reports.length - 1 ? tr("最新一期") : tr("所选区间末期")}</span>
        <a className="text-fs-accent-text underline" href={latest.sourceUrl} target="_blank" rel="noreferrer">{latest.end}</a>
        <span>{latest.currency} · {latest.form}</span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {items.filter(item => item.value(latest) != null).map(item => (
          <div key={item.name} className="rounded-md border border-fs-border bg-fs-elevated/40 px-2.5 py-1.5">
            <div className="text-[10px] text-fs-muted">{item.name}</div>
            <div className="mt-0.5 text-sm font-medium tabular-nums">{item.format(item.value(latest))}</div>
          </div>
        ))}
      </div>
      {profile !== "general" ? (
        <p className="text-[11px] text-fs-muted">{tr("按「")}{tr(STATEMENT_PROFILE_NAMES[profile])}{tr("」披露格式选取指标；不良率、资本充足率、出租率等不在财报科目内，未展示。")}</p>
      ) : null}
      <OverviewChartGrid dimensions={dimensions} currency={currency} issuerValuationBasis={valuation?.basis}
        valuationHistory={last ? valuation?.history : undefined} valuationPoints={valuationPoints} />
      {periods.length > 1 ? (
        <div className="overflow-x-auto rounded-md border border-fs-border">
          <table className="min-w-full text-sm">
            <thead className="text-xs text-fs-muted">
              <tr><th scope="col" className="sticky left-0 bg-fs-bg p-2 text-left">{tr("科目")}</th>
                {periods.map(report => (
                  <th key={report.end} scope="col" className="whitespace-nowrap p-2 text-right font-normal">
                    <a className="text-fs-accent-text underline" href={report.sourceUrl} target="_blank" rel="noreferrer">{report.end}</a>
                    <span className="block">{report.currency}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>{items.map(item => (
              <tr key={item.name} className="border-t border-fs-border/50">
                <th scope="row" className="sticky left-0 bg-fs-bg p-2 text-left text-xs font-normal">{item.name}</th>
                {periods.map(report => <td key={report.end} className="whitespace-nowrap p-2 text-right tabular-nums">{item.format(item.value(report))}</td>)}
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}
