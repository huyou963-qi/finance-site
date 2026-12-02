"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CN_CPI_MOM_MATRIX_ROWS,
  CN_CPI_MOM_MATRIX_SERIES_KEYS,
  CN_CPI_WEIGHT_META,
  cnCpiBaseWeightForComponent,
  cnCpiMomKey,
  cnCpiYoyKey,
  type CnCpiMomMatrixRow,
} from "@/lib/data/cpi/cnCpiMomMatrixCatalog";
import {
  CPI_MOM_MATRIX_DEFAULT_MONTHS,
  CPI_MOM_MATRIX_MAX_MONTHS,
  clampCpiMomMonthRange,
  defaultCpiMomMonthRange,
  filterCpiMomColumns,
} from "@/lib/data/cpi/cpiMomMatrixRange";
import { compareMacroPeriodLabels, formatMacroPeriodDisplay } from "@/lib/macroPeriodLabel";
import { useTr } from "@/i18n/TextProvider";

type UnifiedSeries = { key: string; name: string; data: (number | null)[] };
type UnifiedPayload = { categories: string[]; series: UnifiedSeries[] };

function valuesByPeriod(categories: string[], data: (number | null)[]): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < categories.length; i++) {
    const v = data[i];
    if (v != null && Number.isFinite(v)) out.set(categories[i]!, v);
  }
  return out;
}

function fmtPct(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const s = v.toFixed(1);
  return s === "-0.0" ? "0.0" : s;
}

function fmtWeight(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return String(Number(v.toFixed(3)));
}

function momColorClass(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "text-fs-muted";
  if (v > 0.049) return "text-red-400";
  if (v < -0.049) return "text-emerald-400";
  return "text-fs-muted";
}

function indentPadding(indent: CnCpiMomMatrixRow["indent"]): string {
  return ["pl-3", "pl-6", "pl-10"][indent] ?? "pl-3";
}

const selectClass =
  "h-7 rounded border border-fs-border bg-fs-bg px-1.5 text-[11px] text-fs-text focus:border-fs-accent focus:outline-none";

export function CnCpiMomMatrixTable() {
  const tr = useTr();
  const [payload, setPayload] = useState<UnifiedPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<{ start: string; end: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const series = CN_CPI_MOM_MATRIX_SERIES_KEYS.join(",");
    const url = `/api/data/macro?source=unified&series=${encodeURIComponent(series)}`;
    setLoading(true);
    setError(null);
    fetch(url, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);
        return json as UnifiedPayload;
      })
      .then((json) => {
        if (!cancelled) setPayload(json);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : tr("加载失败"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tr]);

  const { allPeriods, momByRow, yoyByRowLevels } = useMemo(() => {
    if (!payload) {
      return {
        allPeriods: [] as string[],
        momByRow: new Map<string, Map<string, number>>(),
        yoyByRowLevels: new Map<string, Map<string, number>>(),
      };
    }
    const seriesByKey = new Map(payload.series.map((s) => [s.key, s]));
    const perMom = new Map<string, Map<string, number>>();
    const perYoy = new Map<string, Map<string, number>>();
    const periodSet = new Set<string>();
    for (const row of CN_CPI_MOM_MATRIX_ROWS) {
      const momSeries = seriesByKey.get(cnCpiMomKey(row.component));
      const yoySeries = seriesByKey.get(cnCpiYoyKey(row.component));
      const mom = momSeries
        ? valuesByPeriod(payload.categories, momSeries.data)
        : new Map<string, number>();
      const yoy = yoySeries
        ? valuesByPeriod(payload.categories, yoySeries.data)
        : new Map<string, number>();
      perMom.set(row.component, mom);
      perYoy.set(row.component, yoy);
      for (const p of mom.keys()) periodSet.add(p);
    }
    const periods = [...periodSet].sort(compareMacroPeriodLabels);
    return { allPeriods: periods, momByRow: perMom, yoyByRowLevels: perYoy };
  }, [payload]);

  const effectiveRange = useMemo(() => {
    if (allPeriods.length === 0) return null;
    if (!range) return defaultCpiMomMonthRange(allPeriods, CPI_MOM_MATRIX_DEFAULT_MONTHS);
    return (
      clampCpiMomMonthRange(allPeriods, range.start, range.end, "end") ??
      defaultCpiMomMonthRange(allPeriods, CPI_MOM_MATRIX_DEFAULT_MONTHS)
    );
  }, [allPeriods, range]);

  const { columns, yoyByRow, endPeriod } = useMemo(() => {
    if (!effectiveRange) {
      return {
        columns: [] as string[],
        yoyByRow: new Map<string, number | null>(),
        endPeriod: null as string | null,
      };
    }
    const cols = filterCpiMomColumns(allPeriods, effectiveRange.start, effectiveRange.end);
    const end = effectiveRange.end;
    const perYoy = new Map<string, number | null>();
    for (const row of CN_CPI_MOM_MATRIX_ROWS) {
      perYoy.set(row.component, yoyByRowLevels.get(row.component)?.get(end) ?? null);
    }
    return { columns: cols, yoyByRow: perYoy, endPeriod: end };
  }, [allPeriods, effectiveRange, yoyByRowLevels]);

  const setStartMonth = (nextStart: string) => {
    if (!effectiveRange) return;
    const next = clampCpiMomMonthRange(
      allPeriods,
      nextStart,
      effectiveRange.end,
      "start",
      CPI_MOM_MATRIX_MAX_MONTHS,
    );
    if (next) setRange(next);
  };

  const setEndMonth = (nextEnd: string) => {
    if (!effectiveRange) return;
    const next = clampCpiMomMonthRange(
      allPeriods,
      effectiveRange.start,
      nextEnd,
      "end",
      CPI_MOM_MATRIX_MAX_MONTHS,
    );
    if (next) setRange(next);
  };

  if (loading) {
    return <div className="py-10 text-center text-sm text-fs-muted">{tr("加载中国 CPI 分项数据中…")}</div>;
  }
  if (error) {
    return (
      <div className="py-10 text-center text-sm text-red-400">
        {tr("加载失败：")}
        {error}
      </div>
    );
  }

  const yoyTitle = endPeriod
    ? tr("结束月（{v0}）官方同比", { v0: formatMacroPeriodDisplay(endPeriod, columns) })
    : tr("结束月官方同比");

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 overflow-auto">
      <div className="flex flex-wrap items-center justify-end gap-2 text-[11px] text-fs-muted">
        <label className="flex items-center gap-1.5">
          <span className="shrink-0">{tr("开始月份")}</span>
          <select
            className={selectClass}
            value={effectiveRange?.start ?? ""}
            aria-label={tr("开始月份")}
            disabled={allPeriods.length === 0}
            onChange={(e) => setStartMonth(e.target.value)}
          >
            {allPeriods.map((p) => (
              <option key={`start-${p}`} value={p}>
                {formatMacroPeriodDisplay(p, allPeriods)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1.5">
          <span className="shrink-0">{tr("结束月份")}</span>
          <select
            className={selectClass}
            value={effectiveRange?.end ?? ""}
            aria-label={tr("结束月份")}
            disabled={allPeriods.length === 0}
            onChange={(e) => setEndMonth(e.target.value)}
          >
            {allPeriods.map((p) => (
              <option key={`end-${p}`} value={p}>
                {formatMacroPeriodDisplay(p, allPeriods)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="overflow-x-auto rounded-lg border border-fs-border">
        <table className="w-max min-w-full border-separate border-spacing-0 text-xs">
          <thead>
            <tr className="bg-fs-elevated">
              <th className="sticky left-0 z-10 border-b border-fs-border bg-fs-elevated px-3 py-2 text-left font-semibold text-fs-text">
                {tr("分项（环比 %）")}
              </th>
              {columns.map((c) => (
                <th
                  key={c}
                  className="border-b border-l border-fs-border px-3 py-2 text-right font-semibold text-fs-text whitespace-nowrap"
                >
                  {formatMacroPeriodDisplay(c, columns)}
                </th>
              ))}
              <th
                className="border-b border-l border-fs-border bg-fs-elevated px-3 py-2 text-right font-semibold text-fs-text whitespace-nowrap"
                title={yoyTitle}
              >
                {tr("同比 %")}
              </th>
              <th
                className="border-b border-l border-fs-border bg-fs-elevated px-3 py-2 text-right font-semibold text-fs-text whitespace-nowrap"
                title={tr("权重 %（{v0} 基期定基）", { v0: CN_CPI_WEIGHT_META.asOf })}
              >
                {tr("权重 %")}
              </th>
            </tr>
          </thead>
          <tbody>
            {CN_CPI_MOM_MATRIX_ROWS.map((row) => {
              const mom = momByRow.get(row.component);
              const yoy = yoyByRow.get(row.component) ?? null;
              const weight = cnCpiBaseWeightForComponent(row.component);
              return (
                <tr key={row.component}>
                  <th
                    scope="row"
                    className={`sticky left-0 z-10 border-b border-fs-border bg-fs-bg px-3 py-1.5 text-left font-normal ${indentPadding(
                      row.indent,
                    )} ${row.emphasize ? "font-semibold text-fs-text" : "text-fs-secondary"}`}
                  >
                    <span className="whitespace-nowrap">{tr(row.labelZh)}</span>
                  </th>
                  {columns.map((c) => {
                    const v = mom?.get(c) ?? null;
                    return (
                      <td
                        key={c}
                        className={`border-b border-l border-fs-border px-3 py-1.5 text-right tabular-nums ${momColorClass(
                          v,
                        )}`}
                      >
                        {fmtPct(v)}
                      </td>
                    );
                  })}
                  <td
                    className={`border-b border-l border-fs-border px-3 py-1.5 text-right tabular-nums ${momColorClass(
                      yoy,
                    )}`}
                    title={yoyTitle}
                  >
                    {fmtPct(yoy)}
                  </td>
                  <td className="border-b border-l border-fs-border px-3 py-1.5 text-right tabular-nums font-medium text-fs-secondary">
                    {fmtWeight(weight)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="px-1 text-[10px] leading-relaxed text-fs-muted">
        {tr(
          "环比为官方公布口径（未季调）。食品烟酒含在外餐饮与烟酒；交通通信不能写成能源分项。权重列为 {v0} 基期定基权数；非食品、消费品、服务与核心官方未公布基期权数。月度环比/同比权数随价格变动，官方未按月公开。",
          { v0: CN_CPI_WEIGHT_META.asOf },
        )}
      </p>
    </div>
  );
}
