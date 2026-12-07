"use client";

import { useEffect, useRef, useState } from "react";
import { useTr } from "@/i18n/TextProvider";
import {
  BATCH_MIN_DATE, BATCH_PERIOD_MODES, batchColumnCount, batchPeriodTargets, expandBatchPeriod,
  type BatchPeriod, type BatchPeriodMode, type BatchTarget, type FiscalQuarter, type SnapshotFrequency,
} from "@/lib/equity/stockData/batchPeriods";
import { columnParamLabel, getIndicator, RANGE_PRESET_LABELS, SCALE_LABELS } from "@/lib/equity/stockData/indicatorRegistry";
import { StockDataRequestError } from "@/lib/equity/stockData/request";
import { MAX_COLUMNS, RANGE_PRESETS, type ColumnParams, type ColumnSpec, type RangePreset } from "@/lib/equity/stockData/types";

type Props = {
  columns: readonly ColumnSpec[];
  selectedKeys: ReadonlySet<string>;
  onApply: (targets: BatchTarget[], periods: ColumnParams[]) => void;
  onClose: () => void;
};

const fieldClass = "block min-h-11 w-full min-w-0 rounded-lg border border-fs-border bg-fs-elevated px-2 text-base md:min-h-9 md:text-sm";
const QUARTERS = [1, 2, 3, 4] as const;
type SnapshotChoice = "latest" | "date" | SnapshotFrequency;

function initialQuarters(columns: readonly ColumnSpec[], today: string) {
  const quarters = columns.flatMap(({ params }) => params.period?.kind === "FQ" ? [params.period] : []);
  quarters.sort((a, b) => a.year - b.year || a.q - b.q);
  const lastYear = Number(today.slice(0, 4)) - 1;
  return {
    from: quarters[0] ?? { year: lastYear, q: 1 as const },
    to: quarters.at(-1) ?? { year: lastYear, q: 4 as const },
  };
}

export function BatchPeriodEditor({ columns, selectedKeys, onApply, onClose }: Props) {
  const tr = useTr();
  const dialog = useRef<HTMLDialogElement>(null);
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const [selectedOnly, setSelectedOnly] = useState(selectedKeys.size > 0);
  const [mode, setMode] = useState<BatchPeriodMode>(() =>
    BATCH_PERIOD_MODES.find((type) => batchPeriodTargets(columns, type, selectedKeys.size ? selectedKeys : undefined).length)
    ?? BATCH_PERIOD_MODES.find((type) => batchPeriodTargets(columns, type).length)
    ?? "period");
  const [excluded, setExcluded] = useState<Record<BatchPeriodMode, ReadonlySet<string>>>({
    period: new Set(), asOf: new Set(), range: new Set(),
  });
  const [fiscal, setFiscal] = useState(() => initialQuarters(
    batchPeriodTargets(columns, "period", selectedKeys.size ? selectedKeys : undefined).flatMap((target) => target.columns),
    today,
  ));
  const [pointChoice, setPointChoice] = useState<SnapshotChoice>("latest");
  const [pointDate, setPointDate] = useState(today);
  const [pointFrom, setPointFrom] = useState(today.slice(0, 4) + "-01-01");
  const [pointTo, setPointTo] = useState(today);
  const [rangeChoice, setRangeChoice] = useState<RangePreset | "custom">("1y");
  const [rangeFrom, setRangeFrom] = useState(today.slice(0, 4) + "-01-01");
  const [rangeTo, setRangeTo] = useState(today);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const titles = {
    period: tr("财务报告期"),
    asOf: tr("取值截止日"),
    range: tr("统计区间"),
  };
  const scopeTitles = {
    period: tr("已加入模板的财务指标"),
    asOf: tr("已加入模板且支持截止日的指标"),
    range: tr("已加入模板且支持统计区间的指标"),
  };
  const targets = batchPeriodTargets(columns, mode, selectedOnly ? selectedKeys : undefined);
  const chosen = targets.filter((target) => !excluded[mode].has(target.id));
  const batch: BatchPeriod = mode === "period" ? { mode, ...fiscal }
    : mode === "asOf" ? {
      mode,
      value: pointChoice === "latest" ? { kind: "latest" } : pointChoice === "date" ? { kind: "date", date: pointDate }
        : { kind: "sample", frequency: pointChoice, from: pointFrom, to: pointTo },
    } : {
      mode,
      value: rangeChoice === "custom" ? { kind: "custom", from: rangeFrom, to: rangeTo } : { kind: "preset", preset: rangeChoice },
    };
  let periods: ColumnParams[] = [];
  let validation = "";
  try {
    periods = expandBatchPeriod(batch, today);
  } catch (error) {
    if (!(error instanceof StockDataRequestError)) throw error;
    validation = tr(error.message);
  }
  const total = periods.length ? batchColumnCount(columns, chosen, periods.length) : columns.length;
  if (total > MAX_COLUMNS) validation = tr("确定后共 {total} 列，超过 {MAX_COLUMNS} 列上限", { total, MAX_COLUMNS });
  const first = periods[0];
  const last = periods.at(-1);
  const summary = first && last && (periods.length === 1
    ? columnParamLabel(first, tr)
    : tr("{length} 期 · {from} 至 {to}", {
      length: periods.length, from: first.asOf?.kind === "date" ? first.asOf.date : columnParamLabel(first, tr),
      to: last.asOf?.kind === "date" ? last.asOf.date : columnParamLabel(last, tr),
    }));

  const toggleTargets = (ids: string[], checked: boolean) => {
    const next = new Set(excluded[mode]);
    for (const id of ids) {
      if (checked) next.delete(id);
      else next.add(id);
    }
    setExcluded({ ...excluded, [mode]: next });
  };
  const maxYear = Math.min(2100, Math.max(Number(today.slice(0, 4)) + 1, fiscal.to.year, fiscal.from.year));
  const years = Array.from({ length: maxYear - 1989 }, (_, i) => maxYear - i);
  const fiscalField = (key: "from" | "to", label: string, yearLabel: string, quarterLabel: string) => (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-sm">{label}</legend>
      <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)] gap-1">
        <select className={fieldClass} value={fiscal[key].year} aria-label={yearLabel}
          onChange={(e) => setFiscal({ ...fiscal, [key]: { ...fiscal[key], year: Number(e.target.value) } })}>
          {years.map((year) => <option key={year} value={year}>FY{year}</option>)}
        </select>
        <select className={fieldClass} value={fiscal[key].q} aria-label={quarterLabel}
          onChange={(e) => setFiscal({ ...fiscal, [key]: { ...fiscal[key], q: Number(e.target.value) as FiscalQuarter["q"] } })}>
          {QUARTERS.map((q) => <option key={q} value={q}>Q{q}</option>)}
        </select>
      </div>
    </fieldset>
  );
  const dateField = (label: string, value: string, change: (date: string) => void) => (
    <label className="block min-w-0 text-sm">
      <span className="mb-1 block">{label}</span>
      <input type="date" className={fieldClass} min={BATCH_MIN_DATE} max={today} value={value} onChange={(e) => change(e.target.value)} />
    </label>
  );

  return (
    <dialog ref={dialog} aria-labelledby="stock-batch-period-heading" onCancel={(e) => { e.preventDefault(); onClose(); }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 mx-auto max-h-[90dvh] w-full max-w-none overflow-y-auto rounded-t-2xl border border-fs-border bg-fs-bg text-fs-text shadow-xl backdrop:bg-black/40 md:inset-y-0 md:my-auto md:h-fit md:max-w-[760px] md:rounded-xl">
      <div className="px-3 py-4 sm:px-5">
        <div className="flex items-center justify-between gap-2">
          <h2 id="stock-batch-period-heading" className="text-base font-semibold">{tr("批量设置期间")}</h2>
          <button type="button" onClick={onClose} className="min-h-11 rounded-lg px-3 text-sm text-fs-muted hover:bg-fs-elevated md:min-h-8">{tr("关闭")}</button>
        </div>
        <div className="my-3 flex flex-wrap gap-1" role="group" aria-label={tr("期间类型")}>
          {BATCH_PERIOD_MODES.map((type) => (
            <button key={type} type="button" aria-pressed={mode === type} onClick={() => setMode(type)}
              className={`min-h-11 rounded-lg border px-2.5 text-sm md:min-h-9 ${mode === type ? "border-fs-accent bg-fs-accent/10 text-fs-accent-text" : "border-fs-border hover:bg-fs-elevated"}`}>
              {titles[type]}
            </button>
          ))}
        </div>
        <div className="grid gap-5 md:grid-cols-2">
          <div className="min-w-0 space-y-3">
            {mode === "period" ? (
              <>
                <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
                  {fiscalField("from", tr("起始财季"), tr("起始财年"), tr("起始季度"))}
                  {fiscalField("to", tr("结束财季"), tr("结束财年"), tr("结束季度"))}
                </div>
                <p className="text-xs text-fs-muted">{tr("按各公司财年逐季展开，包含起止季度。单季、TTM 和期末余额口径随指标保留。")}</p>
              </>
            ) : mode === "asOf" ? (
              <>
                <label className="block text-sm">
                  <span className="mb-1 block">{tr("取值方式")}</span>
                  <select className={fieldClass} value={pointChoice} onChange={(e) => setPointChoice(e.target.value as SnapshotChoice)}>
                    <option value="latest">{tr("最近可用日")}</option>
                    <option value="date">{tr("指定日期")}</option>
                    <option value="week">{tr("按周末取样")}</option>
                    <option value="month">{tr("按月末取样")}</option>
                    <option value="quarter">{tr("按自然季末取样")}</option>
                  </select>
                </label>
                {pointChoice === "date" ? dateField(tr("截止日"), pointDate, setPointDate) : null}
                {pointChoice !== "latest" && pointChoice !== "date" ? (
                  <>
                    <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
                      {dateField(tr("开始日期"), pointFrom, setPointFrom)}
                      {dateField(tr("结束日期"), pointTo, setPointTo)}
                    </div>
                    <p className="text-xs text-fs-muted">{tr("周末取样以周五为截止日，月末和季末按自然日历。日线指标保留原有计算窗口。")}</p>
                  </>
                ) : null}
              </>
            ) : (
              <>
                <label className="block text-sm">
                  <span className="mb-1 block">{tr("统计区间")}</span>
                  <select className={fieldClass} value={rangeChoice} onChange={(e) => setRangeChoice(e.target.value as RangePreset | "custom")}>
                    {RANGE_PRESETS.map((preset) => <option key={preset} value={preset}>{tr(RANGE_PRESET_LABELS[preset])}</option>)}
                    <option value="custom">{tr("自定义日期")}</option>
                  </select>
                </label>
                {rangeChoice === "custom" ? (
                  <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
                    {dateField(tr("开始日期"), rangeFrom, setRangeFrom)}
                    {dateField(tr("结束日期"), rangeTo, setRangeTo)}
                  </div>
                ) : null}
                <p className="text-xs text-fs-muted">{tr("每个指标输出一个区间汇总。多个时点请用「取值截止日」。")}</p>
              </>
            )}
            {summary ? <p className="break-words border-l-2 border-fs-accent bg-fs-accent/10 px-2 py-2 text-sm">{summary}</p> : null}
          </div>
          <fieldset className="min-w-0">
            <legend className="text-sm font-semibold">{scopeTitles[mode]}</legend>
            {selectedKeys.size ? (
              <label className="flex min-h-11 items-center gap-2 text-sm md:min-h-9">
                <input type="checkbox" checked={selectedOnly} onChange={(e) => setSelectedOnly(e.target.checked)} />
                {tr("仅在表格选中的列中查找")}
              </label>
            ) : null}
            {targets.length ? (
              <>
                <label className="flex min-h-11 items-center gap-2 border-b border-fs-border text-sm md:min-h-9">
                  <input type="checkbox" checked={chosen.length === targets.length}
                    ref={(input) => { if (input) input.indeterminate = chosen.length > 0 && chosen.length < targets.length; }}
                    onChange={(e) => toggleTargets(targets.map((target) => target.id), e.target.checked)} />
                  {tr("全选下方指标")}
                  <span className="ml-auto whitespace-nowrap text-xs text-fs-muted">{tr("{selected} / {total} 项", { selected: chosen.length, total: targets.length })}</span>
                </label>
                <div className="md:max-h-[32dvh] md:overflow-y-auto">
                  {targets.map((target) => {
                    const def = getIndicator(target.columns[0]!.indicatorId)!;
                    const settings = columnParamLabel(mode === "period" && def.params.includes("basis")
                      ? { ...target.other, basis: target.other.basis ?? "single" } : target.other, tr);
                    const detail = [settings, target.other.scale ? tr(SCALE_LABELS[target.other.scale]) : ""].filter(Boolean).join(" · ");
                    return (
                      <label key={target.id} className="flex min-h-11 items-center gap-2 border-b border-fs-border py-1 text-sm md:min-h-9">
                        <input type="checkbox" checked={!excluded[mode].has(target.id)}
                          onChange={(e) => toggleTargets([target.id], e.target.checked)} />
                        <span>{tr(def.label)}</span>
                        {detail ? <span className="ml-auto text-right text-xs text-fs-muted">{detail}</span> : null}
                      </label>
                    );
                  })}
                </div>
              </>
            ) : <p className="mt-2 text-sm text-fs-muted">{tr("当前范围没有支持此参数的指标。")}</p>}
          </fieldset>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-fs-border pt-3">
          <div aria-live="polite">
            <p className="text-sm font-medium">{tr("修改 {length} 项 · 总列数 {before} → {after}", { length: chosen.length, before: columns.length, after: total })}</p>
            {validation ? <p role="alert" className="text-xs text-fs-accent-text">{validation}</p> : null}
          </div>
          <button type="button" className="min-h-11 rounded-lg bg-fs-accent px-4 text-sm text-white disabled:opacity-40 md:min-h-9"
            disabled={!!validation || !periods.length || !chosen.length}
            onClick={() => onApply(chosen, periods)}>{tr("应用到当前模板")}</button>
        </div>
      </div>
    </dialog>
  );
}
