"use client";

import { Fragment, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Link } from "@/i18n/navigation";
import { useTr } from "@/i18n/TextProvider";
import { useVisibleFeatures } from "@/hooks/useVisibleFeatures";
import {
  HoldingHistoryChart,
  ManagerAumHistoryChart,
  ManagerSectorBarChart,
} from "@/components/equity/InstitutionalCharts";
import {
  actionBadgeClass,
  actionLabel,
  fmtPct,
  fmtPp,
  fmtSharesCompact,
  fmtUsdCompact,
  managerTypeLabel,
  signedColorClass,
} from "@/components/equity/institutionalFormat";
import type {
  ManagerHoldingHistoryPoint,
  ManagerPortfolioHoldingView,
  ManagerPortfolioSnapshot,
} from "@/lib/equity/institutional/query";

type ActionFilter = "all" | "new" | "add" | "trim" | "sold" | "option";

type PortfolioResponse = Omit<ManagerPortfolioSnapshot, "holdings"> & {
  holdings: ManagerPortfolioHoldingView[];
  totalFiltered: number;
};

export function InstitutionDetailClient({ cik }: { cik: string }) {
  const tr = useTr();
  const searchParams = useSearchParams();
  const features = useVisibleFeatures();

  const [periodEnd, setPeriodEnd] = useState(searchParams.get("periodEnd") ?? "");
  const [filter, setFilter] = useState<ActionFilter>("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(0);
  const [data, setData] = useState<PortfolioResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 行内展开单票历史持仓轨迹
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [historyMap, setHistoryMap] = useState<Record<string, ManagerHoldingHistoryPoint[] | "loading">>({});

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(0);
    }, 200);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({
      offset: String(page * 50),
      limit: "50",
    });
    if (periodEnd) params.set("periodEnd", periodEnd);
    if (filter === "option") {
      params.set("assetKind", "option");
    } else if (filter !== "all") {
      params.set("action", filter);
    }
    if (debouncedSearch) params.set("q", debouncedSearch);

    fetch(`/api/equity/institutions/${encodeURIComponent(cik)}?${params.toString()}`, {
      cache: "no-store",
    })
      .then(async (r) => {
        const j = (await r.json()) as PortfolioResponse & { error?: string };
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
  }, [cik, periodEnd, filter, debouncedSearch, page, tr]);

  const toggleHistory = (h: ManagerPortfolioHoldingView) => {
    const key = `${h.cusip}|${h.putCall}`;
    if (expandedKey === key) {
      setExpandedKey(null);
      return;
    }
    setExpandedKey(key);
    if (historyMap[key]) return;
    setHistoryMap((prev) => ({ ...prev, [key]: "loading" }));
    const params = new URLSearchParams({ cusip: h.cusip });
    if (h.putCall) params.set("putCall", h.putCall);
    fetch(`/api/equity/institutions/${encodeURIComponent(cik)}/history?${params.toString()}`, {
      cache: "no-store",
    })
      .then(async (r) => {
        if (!r.ok) return [];
        const j = (await r.json()) as { points?: ManagerHoldingHistoryPoint[] };
        return j.points ?? [];
      })
      .then((pts) => {
        setHistoryMap((prev) => ({ ...prev, [key]: pts }));
      })
      .catch(() => {
        setHistoryMap((prev) => ({ ...prev, [key]: [] }));
      });
  };

  const totalPages = Math.max(1, Math.ceil((data?.totalFiltered ?? 0) / 50));
  const mgr = data?.manager;

  return (
    <div className="mx-auto flex w-full max-w-[1560px] flex-col gap-5 px-3 py-5 text-fs-text sm:px-6">
      <nav aria-label={tr("面包屑导航")} className="flex flex-wrap items-center gap-1.5 text-xs text-fs-muted">
        <Link href="/equity/institutions" className="hover:text-fs-accent-text hover:underline">
          {tr("机构持仓")}
        </Link>
        <span>/</span>
        <span className="text-fs-text">
          {mgr ? (mgr.displayNameZh ?? mgr.displayNameEn ?? mgr.canonicalName) : cik}
        </span>
      </nav>

      {error ? (
        <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-400">
          {error}
        </div>
      ) : null}

      {mgr && data ? (
        <>
          <header className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-semibold sm:text-3xl">
                  {mgr.displayNameZh ?? mgr.displayNameEn ?? mgr.canonicalName}
                </h1>
                <span className="rounded-full bg-fs-elevated px-2.5 py-0.5 text-xs text-fs-muted">
                  {managerTypeLabel(mgr.managerType, tr)}
                </span>
                {mgr.isCurated ? (
                  <span className="rounded-full bg-fs-accent-soft px-2.5 py-0.5 text-xs font-medium text-fs-accent-text">
                    {tr("精选明星机构")}
                  </span>
                ) : null}
              </div>
              <p className="mt-1 text-xs text-fs-muted">
                {mgr.canonicalName} · CIK {mgr.cik}
                {mgr.city || mgr.stateOrCountry
                  ? ` · ${[mgr.city, mgr.stateOrCountry].filter(Boolean).join(", ")}`
                  : ""}
              </p>
              {mgr.relatedManagers.length > 0 ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-fs-muted">
                  <span>
                    {tr("关联申报实体（按 SEC 原始 CIK 分开展示，不跨实体合并）：")}
                  </span>
                  {mgr.relatedManagers.map((rm) => (
                    <Link
                      key={rm.cik}
                      href={`/equity/institutions/${rm.cik}`}
                      className="rounded border border-fs-border bg-fs-surface px-2 py-0.5 text-fs-accent-text hover:underline"
                    >
                      {rm.displayNameZh ?? rm.displayNameEn ?? rm.canonicalName} ↗
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-fs-muted">
                {tr("报告期")}
                <select
                  aria-label={tr("切换报告期")}
                  value={periodEnd}
                  onChange={(e) => {
                    setPeriodEnd(e.target.value);
                    setPage(0);
                    setExpandedKey(null);
                  }}
                  className="ml-1.5 rounded-lg border border-fs-border bg-fs-elevated px-2.5 py-1.5 text-sm text-fs-text"
                >
                  {data.availablePeriods.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>
              {data.filing.primaryDocUrl ? (
                <a
                  href={data.filing.primaryDocUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-lg border border-fs-border bg-fs-surface px-3 py-1.5 text-xs font-medium text-fs-accent-text hover:bg-fs-elevated"
                >
                  {tr("SEC 申报原文 ↗")}
                </a>
              ) : null}
              {features.can("equity-stock-data") ? (
                <Link
                  href={`/equity/data?pool=13f:${encodeURIComponent(cik)}`}
                  className="rounded-lg bg-fs-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
                >
                  {tr("去「股票数据」对比基本面 →")}
                </Link>
              ) : null}
            </div>
          </header>

          {/* 口径与保密持仓提示条 */}
          <div className="flex flex-wrap gap-2 text-xs text-fs-muted">
            <span className="rounded-full border border-fs-border px-3 py-1">
              {tr("披露日：{d}", { d: data.filing.latestFiledAt ?? "—" })}
            </span>
            <span className="rounded-full border border-fs-border px-3 py-1">
              {data.filing.totalValueBasis === "official_summary"
                ? tr("权重分母：SEC 官方汇总总市值")
                : tr("权重分母：已入库持仓求和")}
            </span>
            {data.filing.coverageRatio != null && data.filing.coverageRatio < 0.95 ? (
              <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-amber-500">
                {tr("明细覆盖官方总市值 {pct}（非精选机构仅入库已映射美股/ETF）", {
                  pct: fmtPct(data.filing.coverageRatio),
                })}
              </span>
            ) : null}
            {data.filing.isConfidentialOmitted ? (
              <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-3 py-1 text-sky-400">
                {tr("本期申报含 SEC 获批保密持仓（后续解密将通过 13F-HR/A 增补）")}
              </span>
            ) : null}
            {data.filing.hasAmendments ? (
              <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-emerald-500">
                {tr("已自动合并有效修正报（13F-HR/A）")}
              </span>
            ) : null}
          </div>

          {data.filing.dataQualityWarning || data.filing.priorQuarterNote ? (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-500">
              {data.filing.dataQualityWarning ?? data.filing.priorQuarterNote}
            </div>
          ) : null}

          {/* 4 张核心 KPI 卡 */}
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <div className="rounded-xl border border-fs-border bg-fs-surface p-4">
              <div className="text-xs text-fs-muted">{tr("13F 申报总市值")}</div>
              <div className="mt-2 text-2xl font-semibold tabular-nums">
                {fmtUsdCompact(data.filing.totalValue)}
              </div>
              <div className="mt-1 text-xs text-fs-muted">
                {tr("已载入明细合计 {v}", { v: fmtUsdCompact(data.filing.holdingsValueSum) })}
              </div>
            </div>
            <div className="rounded-xl border border-fs-border bg-fs-surface p-4">
              <div className="text-xs text-fs-muted">{tr("持仓标的数")}</div>
              <div className="mt-2 text-2xl font-semibold tabular-nums">
                {data.filing.stockCount}
                {data.filing.optionCount > 0 ? (
                  <span className="ml-1.5 text-sm font-normal text-fs-muted">
                    +{data.filing.optionCount} {tr("期权")}
                  </span>
                ) : null}
              </div>
              <div className="mt-1 text-xs text-fs-muted">
                {data.filing.officialEntryTotal != null
                  ? tr("官方 Summary 申报条目：{n}", { n: data.filing.officialEntryTotal })
                  : tr("已按 (CUSIP, 期权类型) 聚合")}
              </div>
            </div>
            <div className="rounded-xl border border-fs-border bg-fs-surface p-4">
              <div className="text-xs text-fs-muted">{tr("前 10 大正股集中度（CR10）")}</div>
              <div className="mt-2 text-2xl font-semibold tabular-nums">
                {fmtPct(data.filing.cr10)}
              </div>
              <div className="mt-1 text-xs text-fs-muted">
                {tr("占 13F 申报总市值比例")}
              </div>
            </div>
            <div className="rounded-xl border border-fs-border bg-fs-surface p-4">
              <div className="text-xs text-fs-muted">
                {data.prevPeriodEnd
                  ? tr("较 {p} 调仓动作", { p: data.prevPeriodEnd })
                  : tr("本期调仓动作")}
              </div>
              <div className="mt-2 flex flex-wrap gap-2 text-sm font-semibold tabular-nums">
                <span className="text-emerald-500">+{data.counts.newCount} {tr("新")}</span>
                <span className="text-emerald-400">↑{data.counts.addCount} {tr("加")}</span>
                <span className="text-amber-500">↓{data.counts.trimCount} {tr("减")}</span>
                <span className="text-red-400">×{data.counts.soldCount} {tr("清")}</span>
              </div>
              <div className="mt-1 text-xs text-fs-muted">
                {data.prevPeriodEnd
                  ? tr("不变 {n} 只（已按拆股事件归一对比）", { n: data.counts.unchangedCount })
                  : tr("库内暂无更早一期可供对比")}
              </div>
            </div>
          </div>

          {/* 图表区：历史规模 + GICS 行业分布 */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-fs-border bg-fs-surface p-4">
              <h2 className="mb-2 text-sm font-semibold">{tr("历季 13F 总市值与条目数")}</h2>
              <ManagerAumHistoryChart points={data.aumHistory} />
            </section>
            <section className="rounded-xl border border-fs-border bg-fs-surface p-4">
              <h2 className="mb-2 text-sm font-semibold">{tr("正股行业配置分布（GICS）")}</h2>
              <ManagerSectorBarChart sectors={data.sectorBreakdown} />
            </section>
          </div>

          {/* 持仓与调仓明细表 */}
          <section className="rounded-xl border border-fs-border bg-fs-surface">
            <div className="flex flex-col gap-3 border-b border-fs-border p-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ["all", tr("全部持仓")],
                    ["new", tr("新建 ({n})", { n: data.counts.newCount })],
                    ["add", tr("加仓 ({n})", { n: data.counts.addCount })],
                    ["trim", tr("减仓 ({n})", { n: data.counts.trimCount })],
                    ["sold", tr("清仓 ({n})", { n: data.counts.soldCount })],
                    ["option", tr("期权 ({n})", { n: data.filing.optionCount })],
                  ] as [ActionFilter, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setFilter(id);
                      setPage(0);
                    }}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      filter === id
                        ? "bg-fs-accent-soft text-fs-accent-text"
                        : "bg-fs-elevated/60 text-fs-muted hover:text-fs-text"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <input
                  aria-label={tr("搜索组合内标的")}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={tr("筛选代码 / 公司名 / CUSIP")}
                  className="w-52 rounded-lg border border-fs-border bg-fs-elevated px-3 py-1.5 text-xs text-fs-text placeholder:text-fs-muted focus:border-fs-accent focus:outline-none"
                />
                <span className="text-xs tabular-nums text-fs-muted">
                  {tr("{n} 行", { n: data.totalFiltered })}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full whitespace-nowrap text-left text-xs sm:text-sm">
                <thead className="border-b border-fs-border bg-fs-elevated/40 text-xs text-fs-muted">
                  <tr>
                    <th className="px-4 py-2.5">{tr("标的 / 证券")}</th>
                    <th className="px-3 py-2.5">{tr("动作")}</th>
                    <th className="px-3 py-2.5 text-right">{tr("组合权重")}</th>
                    <th className="px-3 py-2.5 text-right">{tr("权重变动")}</th>
                    <th className="px-3 py-2.5 text-right">{tr("持仓市值")}</th>
                    <th className="px-3 py-2.5 text-right">{tr("持股数")}</th>
                    <th className="px-3 py-2.5 text-right">{tr("股数变动")}</th>
                    <th className="px-3 py-2.5 text-right">{tr("季末至今（参考）")}</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-fs-muted">
                        {tr("加载组合明细中…")}
                      </td>
                    </tr>
                  ) : data.holdings.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-fs-muted">
                        {tr("该筛选条件下无持仓记录")}
                      </td>
                    </tr>
                  ) : (
                    data.holdings.map((h) => {
                      const rowKey = `${h.cusip}|${h.putCall}`;
                      const expanded = expandedKey === rowKey;
                      const hist = historyMap[rowKey];
                      return (
                        <Fragment key={rowKey}>
                          <tr
                            onClick={() => toggleHistory(h)}
                            className="cursor-pointer border-t border-fs-border/60 hover:bg-fs-elevated/35"
                          >
                            <td className="px-4 py-2.5">
                              <div className="flex items-center gap-1.5">
                                {h.symbol ? (
                                  <Link
                                    href={`/equity/stocks/${encodeURIComponent(h.symbol)}?tab=institutions`}
                                    onClick={(e) => e.stopPropagation()}
                                    className="font-semibold text-fs-accent-text hover:underline"
                                  >
                                    {h.symbol}
                                  </Link>
                                ) : (
                                  <span className="font-mono text-xs text-fs-muted">{h.cusip}</span>
                                )}
                                {h.putCall ? (
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                      h.putCall === "CALL"
                                        ? "bg-emerald-500/15 text-emerald-500"
                                        : "bg-red-500/15 text-red-400"
                                    }`}
                                  >
                                    {h.putCall}
                                  </span>
                                ) : null}
                                {h.fromAmendment ? (
                                  <span
                                    title={h.filedAt ?? ""}
                                    className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-400"
                                  >
                                    {h.amendmentType === "NEW HOLDINGS"
                                      ? tr("保密/增补")
                                      : tr("修正报")}
                                  </span>
                                ) : null}
                              </div>
                              <div className="max-w-[220px] truncate text-[11px] text-fs-muted">
                                {h.name}
                                {h.gicsSectorZh ? ` · ${tr(h.gicsSectorZh)}` : ""}
                              </div>
                            </td>
                            <td className="px-3 py-2.5">
                              <span
                                className={`inline-block rounded px-2 py-0.5 text-[11px] font-medium ${actionBadgeClass(
                                  h.action,
                                )}`}
                              >
                                {actionLabel(h.action, tr)}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                              {fmtPct(h.weight)}
                            </td>
                            <td className={`px-3 py-2.5 text-right tabular-nums ${signedColorClass(h.weightDeltaPp)}`}>
                              {fmtPp(h.weightDeltaPp)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                              {fmtUsdCompact(h.value)}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-fs-muted">
                              {fmtSharesCompact(h.shares)}
                            </td>
                            <td className={`px-3 py-2.5 text-right tabular-nums ${signedColorClass(h.sharesDelta)}`}>
                              <div>{h.sharesDelta === 0 ? "0" : `${h.sharesDelta > 0 ? "+" : ""}${fmtSharesCompact(h.sharesDelta)}`}</div>
                              {h.sharesDeltaPct != null ? (
                                <div className="text-[11px]">{fmtPct(h.sharesDeltaPct, true)}</div>
                              ) : null}
                              {h.splitFactorApplied !== 1 ? (
                                <div className="text-[10px] text-fs-muted">
                                  {tr("已按 {r}:1 拆股归一", { r: h.splitFactorApplied })}
                                </div>
                              ) : null}
                            </td>
                            <td className={`px-3 py-2.5 text-right tabular-nums ${signedColorClass(h.postPeriodReturn)}`}>
                              {fmtPct(h.postPeriodReturn, true)}
                            </td>
                          </tr>
                          {expanded ? (
                            <tr className="border-t border-fs-border/40 bg-fs-elevated/25">
                              <td colSpan={8} className="px-4 py-3">
                                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <span className="font-medium text-fs-text">
                                    {tr("{name} — 该机构历季持仓轨迹（点击行收起）", {
                                      name: h.symbol ? `${h.symbol} (${h.name})` : h.name,
                                    })}
                                  </span>
                                  {h.symbol ? (
                                    <Link
                                      href={`/equity/stocks/${encodeURIComponent(h.symbol)}?tab=institutions`}
                                      className="text-fs-accent-text hover:underline"
                                    >
                                      {tr("查看 {sym} 全部机构持有者 →", { sym: h.symbol })}
                                    </Link>
                                  ) : null}
                                </div>
                                {hist === "loading" || !hist ? (
                                  <p className="py-6 text-center text-xs text-fs-muted">{tr("正在加载历史轨迹…")}</p>
                                ) : (
                                  <HoldingHistoryChart points={hist} />
                                )}
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-fs-border px-4 py-3 text-xs text-fs-muted">
              <span>{tr("提示：点击任意持仓行可展开该机构对该标的的历史持仓轨迹；「季末至今」仅为复权收盘价区间表现参考，非机构真实成交盈亏。")}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="rounded border border-fs-border px-2.5 py-1 text-fs-text disabled:opacity-40"
                >
                  {tr("上一页")}
                </button>
                <span className="tabular-nums">
                  {page + 1} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page + 1 >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="rounded border border-fs-border px-2.5 py-1 text-fs-text disabled:opacity-40"
                >
                  {tr("下一页")}
                </button>
              </div>
            </div>
          </section>
        </>
      ) : loading ? (
        <p className="py-12 text-center text-sm text-fs-muted">{tr("正在加载机构 13F 组合…")}</p>
      ) : null}
    </div>
  );
}
