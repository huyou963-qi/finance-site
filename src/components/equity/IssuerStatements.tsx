"use client";

import { useState } from "react";
import { useTr } from "@/i18n/TextProvider";
import type { DisplayIssuerReport } from "@/lib/equity/issuerFinancialReportStore";
import type { ReportFrequency } from "@/lib/equity/issuerFinancialReports";
import { StockStatementsTable, type StatementPeriod } from "./StockStatementsTable";

const frequencies: ReportFrequency[] = ["FY","H","Q"];

export function IssuerStatements({ reports }: { reports: DisplayIssuerReport[] }) {
  const tr = useTr();
  const labels = { FY: tr("年度"), H: tr("半年"), Q: tr("季度") };
  const available = frequencies.filter(frequency => reports.some(report => report.frequency === frequency));
  const [selected, setSelected] = useState<ReportFrequency>("FY");
  const frequency = available.includes(selected) ? selected : available[0];
  const rows: StatementPeriod[] = reports.filter(report => report.frequency === frequency).map(report => {
    const { grossProfit, operatingIncome, profitLoss, currentAssets, currentLiabilities, inventory,
      investingCashFlow, financingCashFlow, ...headlines } = report.fields;
    const lines = { grossProfit, operatingIncome, consolidatedProfitLoss: profitLoss, currentAssets,
      currentLiabilities, inventory, investingCashFlow, financingCashFlow };
    return {
      ...headlines, ...report.metrics, period: report.end, fiscalDate: report.end,
      lines: Object.fromEntries(Object.entries(lines).filter((entry): entry is [string,number] => entry[1] !== undefined)),
      source: { url: report.sourceUrl, form: report.form, currency: report.currency, filed: report.filed,
        start: report.start, taxonomy: report.taxonomy === "ifrs-full" ? "IFRS" : "US-GAAP" },
    };
  });

  if (!rows.length) return null;
  return (
    <section aria-label={tr("财务申报报表")} className="min-w-0 space-y-3 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-1 text-sm font-medium text-fs-text">{tr("财务申报报表")}</h3>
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
      <StockStatementsTable rows={rows} valueMode="value" yoyLag={1} visibleRange={[Math.max(0, rows.length - 24), rows.length - 1]} />
      {rows.length > 24 ? <details className="text-xs text-fs-muted">
        <summary className="cursor-pointer py-1">{tr("更早报告期")}</summary>
        <StockStatementsTable rows={rows.slice(0,-24)} valueMode="value" yoyLag={1} />
      </details> : null}
    </section>
  );
}
