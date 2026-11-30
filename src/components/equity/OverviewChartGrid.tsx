"use client";

import type { ReactNode } from "react";
import { useTr } from "@/i18n/TextProvider";
import { formatRatio } from "@/lib/equity/formatFundamentalsDisplay";
import type { OverviewDimensions } from "@/lib/equity/overviewDimensions";
import type { ValuationHistory } from "@/lib/equity/valuationHistory";
import type { IssuerValuationBasis } from "@/lib/equity/issuerValuationHistory";
import { DimensionChartView, ValuationBandChart, type ValuationBandPoint } from "./StockFundamentalCharts";

const DIMENSION_MARKS = ["①", "②", "③", "④", "⑤", "⑥", "⑦"];

export function OverviewChartGrid({
  dimensions, currency, valuationMetric, valuationHistory, valuationPoints = [], issuerValuationBasis,
}: {
  dimensions: OverviewDimensions | null;
  currency?: string;
  valuationMetric?: "pe" | "pffo";
  valuationHistory?: ValuationHistory | null;
  valuationPoints?: ValuationBandPoint[];
  issuerValuationBasis?: IssuerValuationBasis;
}) {
  const tr = useTr();
  const valuationLabel = valuationMetric === "pffo" ? "P/FFO" : "PE";
  const valuationNote = issuerValuationBasis
    ? tr("按已披露年报和交易日汇率换算。每份 ADS 对应 {shares} 股普通股。", { shares: issuerValuationBasis.sharesPerAds })
    : currency ? undefined : valuationMetric === "pffo"
    ? tr("P/FFO = 股价 / TTM 每股 FFO（近似）；REIT 折旧大，PE 失真。财报按季末 + 40 天视为可得，避免前视")
    : tr("PE = 股价 / TTM EPS，PB = 股价 / 每股净资产；财报按季末 + 40 天视为可得，避免前视");
  return (
    <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
      {dimensions?.charts.map((chart) => (
        <div key={chart.id} className="min-w-0">
          <DimensionTitle mark={DIMENSION_MARKS[chart.index - 1]!} title={chart.title} note={chart.note} />
          {chart.series.length ? (
            <DimensionChartView periods={dimensions.periods} chart={chart} currency={currency} />
          ) : (
            <div className="flex h-40 items-center justify-center rounded-md border border-dashed border-fs-border text-xs text-fs-muted">{tr("该公司未披露所需科目")}</div>
          )}
        </div>
      ))}

      <div className="min-w-0 lg:col-span-2 2xl:col-span-3">
        <DimensionTitle
          mark={DIMENSION_MARKS[6]!}
          title={tr("估值（约 5 年）")}
          note={valuationNote}
          extra={
            valuationHistory?.pePercentile != null ? (
              <>{tr("当前")}{" "}{valuationLabel} {formatRatio(valuationHistory.peCurrent)} {tr("· 分位")}{" "}
                {(valuationHistory.pePercentile * 100).toFixed(0)}%
                {valuationHistory.pbPercentile != null
                  ? tr(" · PB 分位 {v0}%", { v0: (valuationHistory.pbPercentile * 100).toFixed(0) })
                  : ""}
              </>
            ) : null
          }
        />
        {/* 按区间过滤后的点数判断：区间落在股价窗口之外时显示占位，而不是空图 */}
        {valuationPoints.filter(point => point.pe != null || point.pb != null).length >= 8 ? (
          <ValuationBandChart
            points={valuationPoints}
            primaryName={issuerValuationBasis ? tr("PE（年报）") : `${valuationLabel} (TTM)`}
          />
        ) : (
          <div className="flex h-40 items-center justify-center p-3 text-center text-sm text-fs-muted">
            {currency && !issuerValuationBasis ? tr("估值需要核对财报币种、上市证券的每股口径和可用的价格历史。") : tr("历史不足")}
          </div>
        )}
      </div>
    </div>
  );
}

export function OverviewPeriodRange({ periods, rangeStart, rangeEnd, onChange }: {
  periods: string[];
  rangeStart: number;
  rangeEnd: number;
  onChange: (start: number, end: number) => void;
}) {
  const tr = useTr();
  return (
    <>
      <select
        aria-label={tr("起始报告期")}
        value={rangeStart}
        onChange={(e) => onChange(Number(e.target.value), rangeEnd)}
        className="rounded border border-fs-border bg-fs-bg px-1.5 py-1 text-xs text-fs-text tabular-nums"
      >
        {periods.map((period, i) => (
          <option key={period} value={i} disabled={i > rangeEnd}>
            {period}
          </option>
        ))}
      </select>
      <span className="text-fs-muted">{tr("至")}</span>
      <select
        aria-label={tr("结束报告期")}
        value={rangeEnd}
        onChange={(e) => onChange(rangeStart, Number(e.target.value))}
        className="rounded border border-fs-border bg-fs-bg px-1.5 py-1 text-xs text-fs-text tabular-nums"
      >
        {periods.map((period, i) => (
          <option key={period} value={i} disabled={i < rangeStart}>
            {period}
          </option>
        ))}
      </select>
    </>
  );
}

/** 维度图标题：编号 + 名称；口径说明点开查看（手机无 hover，用 details 而非 title） */
function DimensionTitle({
  mark,
  title,
  note,
  extra,
}: {
  mark: string;
  title: string;
  note?: string;
  extra?: ReactNode;
}) {
  const tr = useTr();
  return (
    <details className="group px-1 pb-1">
      <summary className="flex cursor-pointer list-none flex-wrap items-baseline justify-between gap-x-2 [&::-webkit-details-marker]:hidden">
        <span className="text-xs text-fs-muted">
          <span className="mr-1 text-fs-text">{mark}</span>
          {tr(title)}
          {note ? (
            <span className="ml-1.5 text-[10px] text-fs-muted/70 group-open:text-fs-accent-text">{tr("口径")}</span>
          ) : null}
        </span>
        {extra ? <span className="text-[11px] text-fs-muted">{extra}</span> : null}
      </summary>
      {note ? <p className="mt-1 text-[11px] leading-relaxed text-fs-muted">{note}</p> : null}
    </details>
  );
}
