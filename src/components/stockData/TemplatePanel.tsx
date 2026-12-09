"use client";

import { useMemo, useState } from "react";
import { columnHeader } from "@/lib/equity/stockData/display";
import { templateKind, type StockDataTemplate } from "@/lib/equity/stockData/templates";
import { useTr } from "@/i18n/TextProvider";

type Props = {
  system: StockDataTemplate[];
  mine: StockDataTemplate[] | null;
  loadError: string;
  /** 正在拉取默认股票池时禁用应用按钮，避免并发覆盖 */
  applying?: boolean;
  /** withStocks：true 时连同模板股票/默认池一起加载；false 时保留当前已选股票 */
  onApply: (t: StockDataTemplate, withStocks: boolean) => void;
  onDelete: (t: StockDataTemplate) => void;
};

/** 统一模板面板（表格与图表共用）：按「行业 / 专题模板」与「通用指标模板」两类分组 */
export function TemplatePanel({ system, mine, loadError, applying = false, onApply, onDelete }: Props) {
  const tr = useTr();
  const [open, setOpen] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const all = useMemo(() => [...(mine ?? []), ...system], [mine, system]);

  const workspaceTemplates = useMemo(
    () => all.filter((t) => templateKind(t) === "workspace"),
    [all],
  );
  const metricsTemplates = useMemo(
    () => all.filter((t) => templateKind(t) === "metrics"),
    [all],
  );

  const summary = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of all) {
      const names = [...new Set(t.columns.map((c) => columnHeader(c, tr).label))];
      const stockHint = t.symbols?.length
        ? tr(" · {stocks}", { stocks: t.symbols.slice(0, 5).join(" / ") + (t.symbols.length > 5 ? tr(" 等") : "") })
        : t.defaultPool
          ? tr(" · 可选股票池：{label}", { label: tr(t.defaultPool.label) })
          : "";
      m.set(
        t.id,
        tr("{length} 列：{v1}{v2}", {
          length: t.columns.length,
          v1: names.slice(0, 6).join("、"),
          v2: names.length > 6 ? tr(" 等") : "",
        }) + stockHint,
      );
    }
    return m;
  }, [all, tr]);

  const renderItem = (t: StockDataTemplate) => {
    const expanded = open === t.id;
    const isWorkspace = templateKind(t) === "workspace";
    return (
      <li key={t.id} className="border-b border-fs-border last:border-b-0">
        <button
          type="button"
          onClick={() => setOpen(expanded ? null : t.id)}
          aria-expanded={expanded}
          className="flex min-h-10 w-full items-center gap-1.5 px-3 text-left text-sm hover:bg-fs-elevated md:min-h-8 md:text-xs"
        >
          <span className="min-w-0 flex-1 truncate font-medium text-fs-text">{tr(t.name)}</span>
          {!t.system ? (
            <span className="shrink-0 rounded bg-fs-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-fs-accent-text">
              {tr("我的")}
            </span>
          ) : null}
          <span className="shrink-0 text-[11px] text-fs-muted">
            {t.symbols?.length ? tr("{length} 股 · ", { length: t.symbols.length }) : ""}
            {t.columns.length} {tr("列")}
            {t.charts?.charts.length ? tr(" · {length} 图", { length: t.charts.charts.length }) : ""}
          </span>
        </button>
        {expanded ? (
          <div className="space-y-2 bg-fs-elevated/35 px-3 pb-3 pt-2 text-xs">
            <p className="text-fs-muted">{summary.get(t.id)}</p>
            <div className="flex flex-wrap gap-1.5">
              {isWorkspace ? (
                <>
                  <button
                    type="button"
                    disabled={applying}
                    onClick={() => onApply(t, true)}
                    className="min-h-9 rounded-md bg-fs-accent px-3 font-medium text-white disabled:opacity-40 md:min-h-7"
                  >
                    {applying ? tr("应用中…") : tr("加载专题")}
                  </button>
                  <button
                    type="button"
                    disabled={applying}
                    onClick={() => onApply(t, false)}
                    className="min-h-9 rounded-md border border-fs-border bg-fs-bg px-2.5 text-fs-text hover:bg-fs-elevated disabled:opacity-40 md:min-h-7"
                  >
                    {tr("仅套用指标与图表")}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={applying}
                    onClick={() => onApply(t, false)}
                    className="min-h-9 rounded-md bg-fs-accent px-3 font-medium text-white disabled:opacity-40 md:min-h-7"
                  >
                    {applying ? tr("应用中…") : tr("套用到当前股票")}
                  </button>
                  {t.defaultPool ? (
                    <button
                      type="button"
                      disabled={applying}
                      onClick={() => onApply(t, true)}
                      className="min-h-9 rounded-md border border-fs-border bg-fs-bg px-2.5 text-fs-text hover:bg-fs-elevated disabled:opacity-40 md:min-h-7"
                    >
                      {tr("套用 + {label}", { label: tr(t.defaultPool.label) })}
                    </button>
                  ) : null}
                </>
              )}
              {!t.system ? (
                confirmDelete === t.id ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onDelete(t);
                        setConfirmDelete(null);
                      }}
                      className="min-h-9 rounded-md border border-fs-border px-2.5 text-fs-negative md:min-h-7"
                    >
                      {tr("确认删除")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(null)}
                      className="min-h-9 rounded-md px-2 text-fs-muted md:min-h-7"
                    >
                      {tr("取消")}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(t.id)}
                    className="ml-auto min-h-9 rounded-md px-2 text-fs-muted hover:text-fs-negative md:min-h-7"
                  >
                    {tr("删除")}
                  </button>
                )
              ) : null}
            </div>
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {loadError ? <p className="px-3 pt-2 text-xs text-fs-muted">{loadError}</p> : null}
      {mine == null && !loadError ? <p className="px-3 pt-2 text-xs text-fs-muted">{tr("正在读取我的模板…")}</p> : null}

      <div className="border-b border-fs-border/70 px-3 pb-1 pt-2.5">
        <h3 className="text-xs font-semibold text-fs-text">{tr("行业 / 专题模板")}</h3>
        <p className="mt-0.5 text-[11px] text-fs-muted">{tr("包含公司、表格指标与图表，一键还原整套研究。")}</p>
      </div>
      <ul>{workspaceTemplates.map(renderItem)}</ul>

      <div className="border-y border-fs-border/70 px-3 pb-1 pt-3">
        <h3 className="text-xs font-semibold text-fs-text">{tr("通用指标模板")}</h3>
        <p className="mt-0.5 text-[11px] text-fs-muted">{tr("固定财务 / 估值 / 技术维度，默认保留当前所选公司。")}</p>
      </div>
      <ul>{metricsTemplates.map(renderItem)}</ul>
    </div>
  );
}
