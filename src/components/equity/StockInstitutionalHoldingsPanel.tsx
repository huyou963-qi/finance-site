"use client";

import { useEffect, useState } from "react";
import { Link } from "@/i18n/navigation";
import { useTr } from "@/i18n/TextProvider";
import { useVisibleFeatures } from "@/hooks/useVisibleFeatures";
import { StockInstitutionalTrendChart } from "./InstitutionalCharts";
import {
  actionBadgeClass,
  actionLabel,
  fmtPct,
  fmtSharesCompact,
  fmtUsdCompact,
  managerTypeLabel,
  signedColorClass,
} from "./institutionalFormat";
import type {
  StockHolderItem,
  StockInstitutionsSnapshot,
} from "@/lib/equity/institutional/query";

type HolderView = "top" | "adds" | "trims" | "featured";

type StockInstitutionsResponse = Omit<StockInstitutionsSnapshot, "holders"> & {
  holders: StockHolderItem[];
  totalFiltered: number;
};

export function StockInstitutionalHoldingsPanel({
  symbol,
  onSwitchToInsiders,
}: {
  symbol: string;
  onSwitchToInsiders?: () => void;
}) {
  const tr = useTr();
  const features = useVisibleFeatures();
  const [periodEnd, setPeriodEnd] = useState("");
  const [view, setView] = useState<HolderView>("top");
  const [activeOnly, setActiveOnly] = useState(false);
  const [page, setPage] = useState(0);
  const [data, setData] = useState<StockInstitutionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 切换标的时重置筛选态
  useEffect(() => {
    setPeriodEnd("");
    setPage(0);
  }, [symbol]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({
      view,
      offset: String(page * 30),
      limit: "30",
    });
    if (periodEnd) params.set("periodEnd", periodEnd);
    if (activeOnly) params.set("activeOnly", "true");

    fetch(`/api/equity/stocks/${encodeURIComponent(symbol)}/institutions?${params.toString()}`, {
      cache: "no-store",
    })
      .then(async (r) => {
        const j = (await r.json()) as StockInstitutionsResponse & { error?: string };
        if (!r.ok) throw new Error(j.error ?? tr("机构持仓加载失败"));
        if (!cancelled) {
          setData(j);
          if (!periodEnd && j.periodEnd) setPeriodEnd(j.periodEnd);
        }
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
  }, [symbol, periodEnd, view, activeOnly, page, tr]);

  const totalPages = Math.max(1, Math.ceil((data?.totalFiltered ?? 0) / 30));

  if (error) {
    return (
      <div className="rounded-md border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
        {error}
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="flex h-48 items-center justify-center text-sm text-fs-muted">
        {tr("正在加载 13F 机构持仓…")}
      </div>
    );
  }

  if (!data || !data.periodEnd) {
    return (
      <div className="rounded-md border border-fs-border bg-fs-surface p-6 text-center text-sm text-fs-muted">
        <p>{tr("站内暂未同步 {sym} 的 13F 机构持仓记录。", { sym: symbol })}</p>
        <p className="mt-1 text-xs">{tr("原因可能是该标的尚未建立 CUSIP 映射，或近期未出现在已同步季度中。")}</p>
      </div>
    );
  }

  const s = data.summary;

  return (
    <div className="flex flex-col gap-4">
      {/* 顶部控制栏与互证引导 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-fs-border bg-fs-surface px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-fs-text">{tr("SEC Form 13F 机构持仓")}</span>
          <label className="text-fs-muted">
            {tr("报告期")}
            <select
              aria-label={tr("选择机构持仓报告期")}
              value={periodEnd}
              onChange={(e) => {
                setPeriodEnd(e.target.value);
                setPage(0);
              }}
              className="ml-1.5 rounded border border-fs-border bg-fs-elevated px-2 py-1 text-xs text-fs-text"
            >
              {data.availablePeriods.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          {s.optionHolderCount > 0 ? (
            <span className="rounded-full bg-fs-elevated px-2 py-0.5 text-fs-muted">
              {tr("另有 {n} 家机构持有该股期权", { n: s.optionHolderCount })}
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {onSwitchToInsiders ? (
            <button
              type="button"
              onClick={onSwitchToInsiders}
              className="text-fs-accent-text hover:underline"
            >
              {tr("对照内部人交易 →")}
            </button>
          ) : null}
          {features.can("equity-ownership") ? (
            <Link
              href={`/equity/ownership?symbol=${encodeURIComponent(symbol)}`}
              className="text-fs-accent-text hover:underline"
            >
              {tr("持股监控 · Form 4 ↗")}
            </Link>
          ) : null}
          <Link href="/equity/institutions" className="text-fs-accent-text hover:underline">
            {tr("明星机构总览 ↗")}
          </Link>
        </div>
      </div>

      {!s.coverageAdequate && s.coverageNote ? (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-500">
          {s.coverageNote}
        </div>
      ) : null}

      {/* 4 张 KPI 卡 */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <div className="rounded-md border border-fs-border bg-fs-surface p-3.5">
          <div className="text-xs text-fs-muted">{tr("机构持股占比")}</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums">
            {fmtPct(s.ownershipPct)}
          </div>
          <div className="mt-1 text-[11px] text-fs-muted">
            {tr("合计 {v} · {sh} 股", {
              v: fmtUsdCompact(s.totalValue),
              sh: fmtSharesCompact(s.totalShares),
            })}
          </div>
        </div>
        <div className="rounded-md border border-fs-border bg-fs-surface p-3.5">
          <div className="text-xs text-fs-muted">{tr("持有机构家数")}</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums">
            {s.holderCount}
            {s.holderCountDelta != null ? (
              <span className={`ml-1.5 text-xs font-medium ${signedColorClass(s.holderCountDelta)}`}>
                {s.holderCountDelta > 0 ? `+${s.holderCountDelta}` : s.holderCountDelta}
              </span>
            ) : null}
          </div>
          <div className="mt-1 text-[11px] text-fs-muted">
            {tr("当期全市场已入库 {n} 家", { n: s.marketFilerCount })}
          </div>
        </div>
        <div className="rounded-md border border-fs-border bg-fs-surface p-3.5">
          <div className="text-xs text-fs-muted">{tr("本期机构净变动")}</div>
          <div
            className={`mt-1.5 text-2xl font-semibold tabular-nums ${signedColorClass(
              s.netSharesDeltaPct ?? s.matchedNetSharesDeltaPct,
            )}`}
          >
            {fmtPct(s.netSharesDeltaPct ?? s.matchedNetSharesDeltaPct, true)}
          </div>
          <div className="mt-1 text-[11px] text-fs-muted">
            {s.netSharesDelta != null
              ? tr("净变动 {sh} 股", {
                  sh: `${s.netSharesDelta > 0 ? "+" : ""}${fmtSharesCompact(s.netSharesDelta)}`,
                })
              : s.matchedNetSharesDelta != null
                ? tr("同机构匹配 {n} 家（净变动 {sh} 股）", {
                    n: s.matchedFilerCount,
                    sh: `${s.matchedNetSharesDelta > 0 ? "+" : ""}${fmtSharesCompact(s.matchedNetSharesDelta)}`,
                  })
                : tr("需相邻完整报告期方可计算环比")}
          </div>
        </div>
        <div className="rounded-md border border-fs-border bg-fs-surface p-3.5">
          <div className="text-xs text-fs-muted">{tr("持仓集中度（HHI）")}</div>
          <div className="mt-1.5 text-2xl font-semibold tabular-nums">
            {s.hhi != null ? s.hhi.toFixed(4) : "—"}
          </div>
          <div className="mt-1 text-[11px] text-fs-muted">
            {tr("越低表示筹码越分散，越高表示少数机构集中持有")}
          </div>
        </div>
      </div>

      {/* 历史季度趋势图 */}
      <section className="rounded-md border border-fs-border bg-fs-surface p-3.5">
        <div className="mb-2 text-sm font-medium">{tr("历季机构持股占比与持有家数趋势")}</div>
        <StockInstitutionalTrendChart history={data.history} />
      </section>

      {/* 机构持仓明细表 */}
      <section className="rounded-md border border-fs-border bg-fs-surface">
        <div className="flex flex-col gap-2 border-b border-fs-border p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["top", tr("重仓机构 Top")],
                ["featured", tr("明星与重点机构")],
                ["adds", tr("本期增持最多")],
                ["trims", tr("本期减持最多")],
              ] as [HolderView, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setView(id);
                  setPage(0);
                }}
                className={`rounded px-2.5 py-1 text-xs font-medium transition ${
                  view === id
                    ? "bg-fs-accent-soft text-fs-accent-text"
                    : "bg-fs-elevated/60 text-fs-muted hover:text-fs-text"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3 text-xs">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-fs-muted">
              <input
                type="checkbox"
                checked={activeOnly}
                onChange={(e) => {
                  setActiveOnly(e.target.checked);
                  setPage(0);
                }}
              />
              {tr("仅看主动机构")}
            </label>
            <span className="tabular-nums text-fs-muted">
              {tr("共 {n} 家", { n: data.totalFiltered })}
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full whitespace-nowrap text-left text-xs sm:text-sm">
            <thead className="border-b border-fs-border bg-fs-elevated/40 text-xs text-fs-muted">
              <tr>
                <th className="px-3 py-2">{tr("机构名称")}</th>
                <th className="px-3 py-2">{tr("类型")}</th>
                <th className="px-3 py-2">{tr("动作")}</th>
                <th className="px-3 py-2 text-right">{tr("持股数")}</th>
                <th className="px-3 py-2 text-right">{tr("持仓市值")}</th>
                <th className="px-3 py-2 text-right">{tr("占总股本")}</th>
                <th className="px-3 py-2 text-right">{tr("占机构组合")}</th>
                <th className="px-3 py-2 text-right">{tr("较上季变动")}</th>
                <th className="px-3 py-2">{tr("披露日")}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-fs-muted">
                    {tr("加载中…")}
                  </td>
                </tr>
              ) : data.holders.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-fs-muted">
                    {tr("当前筛选条件下暂无机构记录")}
                  </td>
                </tr>
              ) : (
                data.holders.map((h) => (
                  <tr key={h.filerCik} className="border-t border-fs-border/60 hover:bg-fs-elevated/30">
                    <td className="px-3 py-2">
                      <Link
                        href={`/equity/institutions/${h.filerCik}?periodEnd=${data.periodEnd}`}
                        className="font-medium text-fs-text hover:text-fs-accent-text hover:underline"
                      >
                        {h.displayNameZh ?? h.displayNameEn ?? h.canonicalName}
                      </Link>
                      {h.isCurated ? (
                        <span className="ml-1.5 rounded bg-fs-accent-soft px-1 py-0.5 text-[10px] text-fs-accent-text">
                          {tr("精选")}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-xs text-fs-muted">
                      {managerTypeLabel(h.managerType, tr)}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-medium ${actionBadgeClass(
                          h.action,
                        )}`}
                      >
                        {actionLabel(h.action, tr)}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {fmtSharesCompact(h.shares)}
                    </td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums">
                      {fmtUsdCompact(h.value)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-fs-muted">
                      {fmtPct(h.pctOfSharesOut)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-fs-muted">
                      {fmtPct(h.portfolioWeight)}
                    </td>
                    <td className={`px-3 py-2 text-right tabular-nums ${signedColorClass(h.sharesDelta)}`}>
                      {h.sharesDelta == null
                        ? "—"
                        : h.sharesDelta === 0
                          ? "0"
                          : `${h.sharesDelta > 0 ? "+" : ""}${fmtSharesCompact(h.sharesDelta)}`}
                      {h.sharesDeltaPct != null ? (
                        <span className="ml-1 text-[11px]">({fmtPct(h.sharesDeltaPct, true)})</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-xs tabular-nums text-fs-muted">
                      {h.primaryDocUrl ? (
                        <a
                          href={h.primaryDocUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="hover:text-fs-accent-text hover:underline"
                        >
                          {h.filedAt} ↗
                        </a>
                      ) : (
                        h.filedAt
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-fs-border px-3 py-2.5 text-xs">
          <button
            type="button"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="rounded border border-fs-border px-2.5 py-1 disabled:opacity-40"
          >
            {tr("上一页")}
          </button>
          <span className="tabular-nums text-fs-muted">
            {page + 1} / {totalPages}
          </span>
          <button
            type="button"
            disabled={page + 1 >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="rounded border border-fs-border px-2.5 py-1 disabled:opacity-40"
          >
            {tr("下一页")}
          </button>
        </div>
      </section>
    </div>
  );
}
