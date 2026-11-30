"use client";

import { useMemo, useState } from "react";
import { useTr } from "@/i18n/TextProvider";
import type { DisplayIssuerReport } from "@/lib/equity/issuerFinancialReportStore";
import { issuerOverviewRow, type ReportFrequency } from "@/lib/equity/issuerFinancialReports";
import { formatCompactMoney, formatPct } from "@/lib/equity/formatFundamentalsDisplay";
import { buildOverviewDimensions, chooseOverviewProfile, sliceOverviewDimensions } from "@/lib/equity/overviewDimensions";
import { readStatementLines, STATEMENT_PROFILE_NAMES } from "@/lib/equity/statementTemplate";
import { StockStatementsTable, type StatementPeriod } from "./StockStatementsTable";
import { OverviewChartGrid, OverviewPeriodRange } from "./OverviewChartGrid";

const frequencies: ReportFrequency[] = ["FY","H","Q"];

export function IssuerStatements({ reports, mode = "statements" }: { reports: DisplayIssuerReport[]; mode?: "overview" | "statements" }) {
  const tr = useTr();
  const labels = { FY: tr("年度"), H: tr("半年"), Q: tr("季度") };
  const available = frequencies.filter(frequency => reports.some(report => report.frequency === frequency));
  const [selected, setSelected] = useState<ReportFrequency>("FY");
  const frequency = available.includes(selected) ? selected : available[0];
  const selectedReports = useMemo(() => reports.filter(report => report.frequency === frequency), [reports, frequency]);
  const [overviewCurrency, setOverviewCurrency] = useState<string>();
  const [overviewRanges, setOverviewRanges] = useState<Record<string, [number, number]>>({});
  const rows: StatementPeriod[] = selectedReports.map(report => ({
    ...report.fields, ...report.metrics, period: report.end, fiscalDate: report.end,
    lines: readStatementLines({ ...report.fields, netIncomeIncludingNci: report.fields.profitLoss }),
    source: { url: report.sourceUrl, form: report.form, currency: report.currency, filed: report.filed,
      start: report.start, taxonomy: report.taxonomy === "ifrs-full" ? "IFRS" : "US-GAAP" },
  }));

  if (!rows.length) return null;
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
      </div>
      <p className="text-xs text-fs-muted">{tr("金额采用各期财报币种。点击期末日期可查看 SEC 原始申报。")}</p>
      {mode === "overview" ? <IssuerOverview reports={selectedReports} frequency={frequency!}
        selectedCurrency={overviewCurrency} onCurrencyChange={setOverviewCurrency}
        ranges={overviewRanges} onRangeChange={(key, range) => setOverviewRanges(previous => ({ ...previous, [key]: range }))} /> : <>
      <StockStatementsTable rows={rows} valueMode="value" yoyLag={1} visibleRange={[Math.max(0, rows.length - 24), rows.length - 1]} />
      {rows.length > 24 ? <details className="text-xs text-fs-muted">
        <summary className="cursor-pointer py-1">{tr("更早报告期")}</summary>
        <StockStatementsTable rows={rows.slice(0,-24)} valueMode="value" yoyLag={1} />
      </details> : null}
      </>}
    </section>
  );
}

function IssuerOverview({ reports, frequency, selectedCurrency, onCurrencyChange, ranges, onRangeChange }: {
  reports: DisplayIssuerReport[];
  frequency: ReportFrequency;
  selectedCurrency?: string;
  onCurrencyChange: (currency: string) => void;
  ranges: Record<string, [number, number]>;
  onRangeChange: (key: string, range: [number, number]) => void;
}) {
  const tr = useTr();
  const currencies = [...new Set(reports.map(report => report.currency))];
  const currency = selectedCurrency && currencies.includes(selectedCurrency) ? selectedCurrency : reports.at(-1)!.currency;
  const rows = useMemo(() => reports.filter(report => report.currency === currency).map(report => issuerOverviewRow(report, report.metrics)), [reports, currency]);
  const profile = chooseOverviewProfile(rows);
  const rangeKey = `${frequency}:${currency}`;
  const latestIndex = rows.length - 1;
  const latestEnd = rows[latestIndex]!.fiscalDate;
  const startDate = new Date(latestEnd);
  startDate.setUTCFullYear(startDate.getUTCFullYear() - 5);
  const defaultStart = rows.findIndex(row => Date.parse(row.fiscalDate) > startDate.getTime());
  const [rangeStart, rangeEnd] = ranges[rangeKey] ?? [defaultStart, latestIndex];
  const dimensions = useMemo(
    () => sliceOverviewDimensions(buildOverviewDimensions(rows, profile, frequency), rangeStart, rangeEnd),
    [rows, profile, frequency, rangeStart, rangeEnd],
  );
  const latest = reports.at(-1)!;
  const periods = reports.slice(-8).reverse();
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
        <span>{tr("最新一期")}</span>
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
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="flex items-center gap-1 text-fs-muted">
          {tr("财报币种")}
          {currencies.length > 1 ? (
            <select aria-label={tr("财报币种")} className="rounded border border-fs-border bg-fs-bg px-1.5 py-1 text-fs-text"
              value={currency} onChange={event => onCurrencyChange(event.target.value)}>
              {currencies.map(code => <option key={code}>{code}</option>)}
            </select>
          ) : <span className="text-fs-text">{currency}</span>}
        </div>
        <OverviewPeriodRange periods={rows.map(row => row.period)} rangeStart={rangeStart} rangeEnd={rangeEnd}
          onChange={(start, end) => onRangeChange(rangeKey, [start, end])} />
      </div>
      {profile !== "general" ? (
        <p className="text-[11px] text-fs-muted">{tr("按「")}{tr(STATEMENT_PROFILE_NAMES[profile])}{tr("」披露格式选取指标；不良率、资本充足率、出租率等不在财报科目内，未展示。")}</p>
      ) : null}
      <OverviewChartGrid dimensions={dimensions} currency={currency} />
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
