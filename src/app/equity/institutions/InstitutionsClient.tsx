"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Link } from "@/i18n/navigation";
import { useTr } from "@/i18n/TextProvider";
import { useVisibleFeatures } from "@/hooks/useVisibleFeatures";
import { ConsensusSectorFlowChart } from "@/components/equity/InstitutionalCharts";
import {
  fmtPct,
  fmtUsdCompact,
  managerTypeLabel,
  signedColorClass,
} from "@/components/equity/institutionalFormat";
import type {
  ConsensusStockItem,
  LatestFilingItem,
  ManagerListItem,
  QuarterlyConsensusResult,
} from "@/lib/equity/institutional/query";

type MainTab = "managers" | "filings" | "consensus";

const MANAGER_TYPE_OPTIONS = [
  { id: "all", label: "全部类型" },
  { id: "active_long", label: "主动长线" },
  { id: "hedge_fund", label: "对冲基金" },
  { id: "passive", label: "被动巨头" },
  { id: "bank_wealth", label: "银行资管" },
  { id: "sovereign", label: "主权养老" },
] as const;

export function InstitutionsClient() {
  const tr = useTr();
  const router = useRouter();
  const searchParams = useSearchParams();
  const features = useVisibleFeatures();

  const initialTab = searchParams.get("tab");
  const [tab, setTab] = useState<MainTab>(
    initialTab === "filings" || initialTab === "consensus" ? initialTab : "managers",
  );
  const [stockDraft, setStockDraft] = useState("");

  // Tab 1: 明星卡片 + 全市场机构榜
  const [curatedCards, setCuratedCards] = useState<ManagerListItem[]>([]);
  const [query, setQuery] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [managerType, setManagerType] = useState("all");
  const [featuredOnly, setFeaturedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<"aum" | "holdings" | "filedAt" | "featured">("aum");
  const [page, setPage] = useState(0);
  const [managers, setManagers] = useState<ManagerListItem[]>([]);
  const [managerTotal, setManagerTotal] = useState(0);
  const [managersLoading, setManagersLoading] = useState(true);

  // Tab 2: 最新披露动态
  const [filingsFeaturedOnly, setFilingsFeaturedOnly] = useState(true);
  const [filingsPage, setFilingsPage] = useState(0);
  const [filings, setFilings] = useState<LatestFilingItem[]>([]);
  const [filingsTotal, setFilingsTotal] = useState(0);
  const [filingsLoading, setFilingsLoading] = useState(false);

  // Tab 3: 季度共识与行业流向
  const [consensusPeriod, setConsensusPeriod] = useState("");
  const [consensusScope, setConsensusScope] = useState<"active" | "featured" | "all">("active");
  const [consensus, setConsensus] = useState<QuarterlyConsensusResult | null>(null);
  const [consensusLoading, setConsensusLoading] = useState(false);

  const [error, setError] = useState<string | null>(null);

  // 搜索词防抖
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQ(query.trim());
      setPage(0);
    }, 220);
    return () => clearTimeout(timer);
  }, [query]);

  // 加载精选明星机构卡片（仅初始化加载一次）
  useEffect(() => {
    let cancelled = false;
    fetch("/api/equity/institutions?mode=managers&curatedOnly=true&sortBy=featured&includeTopHoldings=true&limit=12", {
      cache: "no-store",
    })
      .then(async (r) => {
        if (!r.ok) return null;
        return (await r.json()) as { items?: ManagerListItem[] };
      })
      .then((j) => {
        if (!cancelled && j?.items) {
          setCuratedCards(j.items.filter((m) => m.latestPeriodEnd));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // 加载机构列表
  useEffect(() => {
    if (tab !== "managers") return;
    let cancelled = false;
    setManagersLoading(true);
    setError(null);
    const params = new URLSearchParams({
      mode: "managers",
      managerType,
      sortBy,
      offset: String(page * 25),
      limit: "25",
    });
    if (debouncedQ) params.set("q", debouncedQ);
    if (featuredOnly) params.set("featuredOnly", "true");

    fetch(`/api/equity/institutions?${params.toString()}`, { cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json()) as { error?: string; items?: ManagerListItem[]; total?: number };
        if (!r.ok) throw new Error(j.error ?? tr("机构列表加载失败"));
        if (!cancelled) {
          setManagers(j.items ?? []);
          setManagerTotal(j.total ?? 0);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : tr("加载失败"));
      })
      .finally(() => {
        if (!cancelled) setManagersLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, debouncedQ, managerType, featuredOnly, sortBy, page, tr]);

  // 加载最新披露动态
  useEffect(() => {
    if (tab !== "filings") return;
    let cancelled = false;
    setFilingsLoading(true);
    setError(null);
    const params = new URLSearchParams({
      mode: "filings",
      offset: String(filingsPage * 30),
      limit: "30",
    });
    if (filingsFeaturedOnly) params.set("featuredOnly", "true");

    fetch(`/api/equity/institutions?${params.toString()}`, { cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json()) as { error?: string; items?: LatestFilingItem[]; total?: number };
        if (!r.ok) throw new Error(j.error ?? tr("最新披露加载失败"));
        if (!cancelled) {
          setFilings(j.items ?? []);
          setFilingsTotal(j.total ?? 0);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : tr("加载失败"));
      })
      .finally(() => {
        if (!cancelled) setFilingsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, filingsFeaturedOnly, filingsPage, tr]);

  // 加载季度共识与行业流向
  useEffect(() => {
    if (tab !== "consensus") return;
    let cancelled = false;
    setConsensusLoading(true);
    setError(null);
    const params = new URLSearchParams({
      mode: "consensus",
      scope: consensusScope,
      limit: "20",
    });
    if (consensusPeriod) params.set("periodEnd", consensusPeriod);

    fetch(`/api/equity/institutions?${params.toString()}`, { cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json()) as QuarterlyConsensusResult & { error?: string };
        if (!r.ok) throw new Error(j.error ?? tr("季度共识加载失败"));
        if (!cancelled) {
          setConsensus(j);
          if (!consensusPeriod && j.periodEnd) setConsensusPeriod(j.periodEnd);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : tr("加载失败"));
      })
      .finally(() => {
        if (!cancelled) setConsensusLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, consensusPeriod, consensusScope, tr]);

  const jumpStock = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const sym = stockDraft.trim().toUpperCase();
      if (!/^[A-Z0-9.\-]{1,16}$/.test(sym)) return;
      router.push(`/equity/stocks/${encodeURIComponent(sym)}?tab=institutions`);
    },
    [router, stockDraft],
  );

  const pageCount = Math.max(1, Math.ceil(managerTotal / 25));
  const filingsPageCount = Math.max(1, Math.ceil(filingsTotal / 30));

  return (
    <div className="mx-auto flex w-full max-w-[1560px] flex-col gap-5 px-3 py-5 text-fs-text sm:px-6">
      <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs font-medium tracking-widest text-fs-accent">SEC FORM 13F TRACKER</p>
          <h1 className="mt-1 text-2xl font-semibold sm:text-3xl">{tr("机构持仓 · 13F 追踪")}</h1>
          <p className="mt-1 text-sm text-fs-muted">
            {tr("追踪全球明星基金、主动机构与全市场 13F 重仓组合、最新披露及季度行业资金共识")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={jumpStock} className="flex items-center gap-1.5">
            <input
              aria-label={tr("按股票代码查机构持仓")}
              value={stockDraft}
              onChange={(e) => setStockDraft(e.target.value)}
              placeholder={tr("输入代码如 AAPL / NVDA")}
              maxLength={16}
              className="w-44 rounded-lg border border-fs-border bg-fs-elevated px-3 py-1.5 text-sm uppercase text-fs-text placeholder:normal-case placeholder:text-fs-muted focus:border-fs-accent focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-lg bg-fs-accent px-3 py-1.5 text-sm font-medium text-white hover:opacity-90"
            >
              {tr("查个股机构")}
            </button>
          </form>
          {features.can("equity-ownership") ? (
            <Link
              href="/equity/ownership"
              className="rounded-lg border border-fs-border bg-fs-surface px-3 py-1.5 text-xs font-medium text-fs-accent-text hover:bg-fs-elevated"
            >
              {tr("持股监控 · Form 4 ↗")}
            </Link>
          ) : null}
        </div>
      </header>

      {/* 主视图标签栏（桌面与手机通用横向滚动） */}
      <div
        role="tablist"
        aria-label={tr("机构持仓视图")}
        className="flex gap-1.5 overflow-x-auto border-b border-fs-border pb-2"
      >
        {(
          [
            ["managers", tr("明星机构与全市场榜")],
            ["filings", tr("最新披露动态")],
            ["consensus", tr("季度共识与行业流向")],
          ] as [MainTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`shrink-0 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
              tab === id
                ? "bg-fs-accent-soft text-fs-accent-text"
                : "text-fs-muted hover:bg-fs-elevated hover:text-fs-text"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error ? (
        <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          {error}
        </div>
      ) : null}

      {/* ── Tab 1: 明星机构与全市场榜 ────────────────────────────────────── */}
      {tab === "managers" ? (
        <div className="flex flex-col gap-6">
          {curatedCards.length > 0 && !debouncedQ && page === 0 && managerType === "all" ? (
            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold">{tr("精选明星机构")}</h2>
                <span className="text-xs text-fs-muted">
                  {tr("享有披露日 EDGAR XML 快轨直抓与 100% 全持仓还原")}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {curatedCards.slice(0, 9).map((m) => (
                  <Link
                    key={m.cik}
                    href={`/equity/institutions/${m.cik}`}
                    className="group flex flex-col justify-between gap-3 rounded-xl border border-fs-border bg-fs-surface p-4 transition hover:border-fs-accent/60 hover:bg-fs-elevated/40"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-base font-semibold text-fs-text group-hover:text-fs-accent-text">
                          {m.displayNameZh ?? m.displayNameEn ?? m.canonicalName}
                        </div>
                        <div className="mt-0.5 truncate text-xs text-fs-muted">
                          {m.displayNameEn && m.displayNameEn !== m.displayNameZh
                            ? m.displayNameEn
                            : m.canonicalName}
                        </div>
                      </div>
                      <span className="shrink-0 rounded-full bg-fs-elevated px-2 py-0.5 text-[11px] text-fs-muted">
                        {managerTypeLabel(m.managerType, tr)}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 rounded-lg bg-fs-elevated/50 px-3 py-2 text-xs">
                      <div>
                        <div className="text-fs-muted">{tr("13F 规模")}</div>
                        <div className="mt-0.5 font-semibold tabular-nums">
                          {fmtUsdCompact(m.latestTotalValue)}
                        </div>
                      </div>
                      <div>
                        <div className="text-fs-muted">{tr("持仓条目")}</div>
                        <div className="mt-0.5 font-semibold tabular-nums">
                          {m.latestHoldingsCount ?? "—"}
                        </div>
                      </div>
                      <div>
                        <div className="text-fs-muted">{tr("最新报告期")}</div>
                        <div className="mt-0.5 font-semibold tabular-nums">
                          {m.latestPeriodEnd ?? "—"}
                        </div>
                      </div>
                    </div>

                    {m.topHoldings && m.topHoldings.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {m.topHoldings.map((h) => (
                          <span
                            key={h.cusip}
                            className="inline-flex items-center gap-1 rounded border border-fs-border/80 bg-fs-bg px-2 py-0.5 text-[11px]"
                          >
                            <span className="font-medium text-fs-text">{h.symbol ?? h.name.slice(0, 10)}</span>
                            <span className="tabular-nums text-fs-muted">
                              {h.weight != null ? fmtPct(h.weight) : fmtUsdCompact(h.value)}
                            </span>
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </Link>
                ))}
              </div>
            </section>
          ) : null}

          {/* 全市场检索表 */}
          <section className="rounded-xl border border-fs-border bg-fs-surface">
            <div className="flex flex-col gap-3 border-b border-fs-border p-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  aria-label={tr("搜索机构名称、别名或 CIK")}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={tr("搜基金名 / 人物（如 巴菲特、段永平、高瓴、Berkshire、CIK）")}
                  className="w-full rounded-lg border border-fs-border bg-fs-elevated px-3 py-1.5 text-sm text-fs-text placeholder:text-fs-muted focus:border-fs-accent focus:outline-none sm:w-80"
                />
                <select
                  aria-label={tr("机构类型")}
                  value={managerType}
                  onChange={(e) => {
                    setManagerType(e.target.value);
                    setPage(0);
                  }}
                  className="rounded-lg border border-fs-border bg-fs-elevated px-2.5 py-1.5 text-sm text-fs-text"
                >
                  {MANAGER_TYPE_OPTIONS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {tr(o.label)}
                    </option>
                  ))}
                </select>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-fs-muted">
                  <input
                    type="checkbox"
                    checked={featuredOnly}
                    onChange={(e) => {
                      setFeaturedOnly(e.target.checked);
                      setPage(0);
                    }}
                  />
                  {tr("仅重点池（明星 ∪ Top 100）")}
                </label>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-fs-muted">{tr("排序")}</span>
                <select
                  aria-label={tr("机构排序方式")}
                  value={sortBy}
                  onChange={(e) => {
                    setSortBy(e.target.value as "aum" | "holdings" | "filedAt" | "featured");
                    setPage(0);
                  }}
                  className="rounded-lg border border-fs-border bg-fs-elevated px-2.5 py-1.5 text-xs text-fs-text"
                >
                  <option value="aum">{tr("按 13F 规模")}</option>
                  <option value="featured">{tr("按精选推荐")}</option>
                  <option value="filedAt">{tr("按最新披露日")}</option>
                  <option value="holdings">{tr("按持仓条目数")}</option>
                </select>
                <span className="tabular-nums text-fs-muted">
                  {tr("共 {n} 家", { n: managerTotal })}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full whitespace-nowrap text-left text-sm">
                <thead className="border-b border-fs-border bg-fs-elevated/40 text-xs text-fs-muted">
                  <tr>
                    <th className="px-4 py-2.5">{tr("机构名称")}</th>
                    <th className="px-3 py-2.5">{tr("类型")}</th>
                    <th className="px-3 py-2.5 text-right">{tr("13F 总市值")}</th>
                    <th className="px-3 py-2.5 text-right">{tr("持仓条目")}</th>
                    <th className="px-3 py-2.5">{tr("最新报告期")}</th>
                    <th className="px-3 py-2.5">{tr("最近披露日")}</th>
                    <th className="px-3 py-2.5">{tr("CIK")}</th>
                  </tr>
                </thead>
                <tbody>
                  {managersLoading ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-sm text-fs-muted">
                        {tr("加载机构列表中…")}
                      </td>
                    </tr>
                  ) : managers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-sm text-fs-muted">
                        {tr("没有匹配的机构记录")}
                      </td>
                    </tr>
                  ) : (
                    managers.map((m) => (
                      <tr key={m.cik} className="border-t border-fs-border/60 hover:bg-fs-elevated/30">
                        <td className="px-4 py-2.5">
                          <Link
                            href={`/equity/institutions/${m.cik}`}
                            className="font-medium text-fs-text hover:text-fs-accent-text hover:underline"
                          >
                            {m.displayNameZh ?? m.displayNameEn ?? m.canonicalName}
                          </Link>
                          {m.isCurated ? (
                            <span className="ml-1.5 rounded bg-fs-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-fs-accent-text">
                              {tr("精选")}
                            </span>
                          ) : m.isFeatured ? (
                            <span className="ml-1.5 rounded bg-fs-elevated px-1.5 py-0.5 text-[10px] text-fs-muted">
                              Top 100
                            </span>
                          ) : null}
                          {m.displayNameZh && m.canonicalName !== m.displayNameZh ? (
                            <div className="max-w-xs truncate text-xs text-fs-muted">{m.canonicalName}</div>
                          ) : null}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-fs-muted">
                          {managerTypeLabel(m.managerType, tr)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                          {fmtUsdCompact(m.latestTotalValue)}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-fs-muted">
                          {m.latestHoldingsCount ?? "—"}
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-fs-muted">
                          {m.latestPeriodEnd ?? "—"}
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-fs-muted">
                          {m.latestFiledAt ?? "—"}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-xs text-fs-muted">{m.cik}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-fs-border px-4 py-3 text-xs">
              <button
                type="button"
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="rounded border border-fs-border px-2.5 py-1 disabled:opacity-40"
              >
                {tr("上一页")}
              </button>
              <span className="tabular-nums text-fs-muted">
                {page + 1} / {pageCount}
              </span>
              <button
                type="button"
                disabled={page + 1 >= pageCount}
                onClick={() => setPage((p) => p + 1)}
                className="rounded border border-fs-border px-2.5 py-1 disabled:opacity-40"
              >
                {tr("下一页")}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {/* ── Tab 2: 最新披露动态 ───────────────────────────────────────────── */}
      {tab === "filings" ? (
        <section className="rounded-xl border border-fs-border bg-fs-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-fs-border p-4">
            <div>
              <h2 className="text-base font-semibold">{tr("最新 13F 申报流水")}</h2>
              <p className="mt-0.5 text-xs text-fs-muted">
                {tr("按 SEC 披露日降序排列；标注修正报（整份重述 / 保密解禁增补）与保密声明")}
              </p>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-fs-muted">
              <input
                type="checkbox"
                checked={filingsFeaturedOnly}
                onChange={(e) => {
                  setFilingsFeaturedOnly(e.target.checked);
                  setFilingsPage(0);
                }}
              />
              {tr("仅显示重点关注机构")}
            </label>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full whitespace-nowrap text-left text-sm">
              <thead className="border-b border-fs-border bg-fs-elevated/40 text-xs text-fs-muted">
                <tr>
                  <th className="px-4 py-2.5">{tr("披露日")}</th>
                  <th className="px-3 py-2.5">{tr("机构名称")}</th>
                  <th className="px-3 py-2.5">{tr("报告期")}</th>
                  <th className="px-3 py-2.5">{tr("申报类型")}</th>
                  <th className="px-3 py-2.5 text-right">{tr("申报总市值")}</th>
                  <th className="px-3 py-2.5 text-right">{tr("条目数")}</th>
                  <th className="px-3 py-2.5">{tr("原文")}</th>
                </tr>
              </thead>
              <tbody>
                {filingsLoading ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-fs-muted">
                      {tr("加载最新披露中…")}
                    </td>
                  </tr>
                ) : filings.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-fs-muted">
                      {tr("暂无披露记录")}
                    </td>
                  </tr>
                ) : (
                  filings.map((f) => (
                    <tr key={f.accession} className="border-t border-fs-border/60 hover:bg-fs-elevated/30">
                      <td className="px-4 py-2.5 tabular-nums">{f.filedAt}</td>
                      <td className="px-3 py-2.5">
                        <Link
                          href={`/equity/institutions/${f.filerCik}?periodEnd=${f.periodEnd}`}
                          className="font-medium text-fs-text hover:text-fs-accent-text hover:underline"
                        >
                          {f.displayNameZh ?? f.displayNameEn ?? f.canonicalName}
                        </Link>
                      </td>
                      <td className="px-3 py-2.5 tabular-nums text-fs-muted">{f.periodEnd}</td>
                      <td className="px-3 py-2.5 text-xs">
                        <span className="rounded bg-fs-elevated px-1.5 py-0.5 font-mono">
                          {f.submissionType}
                        </span>
                        {f.amendmentType === "NEW HOLDINGS" ? (
                          <span className="ml-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-500">
                            {tr("新增持仓")}
                          </span>
                        ) : f.amendmentType === "RESTATEMENT" ? (
                          <span className="ml-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-500">
                            {tr("整份重述")}
                          </span>
                        ) : null}
                        {f.isConfidentialOmitted ? (
                          <span className="ml-1 rounded bg-sky-500/15 px-1.5 py-0.5 text-sky-400">
                            {tr("含保密持仓")}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                        {fmtUsdCompact(f.tableValueTotal)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-fs-muted">
                        {f.tableEntryTotal ?? "—"}
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        {f.primaryDocUrl ? (
                          <a
                            href={f.primaryDocUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-fs-accent-text hover:underline"
                          >
                            {tr("SEC 原文 ↗")}
                          </a>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-fs-border px-4 py-3 text-xs">
            <button
              type="button"
              disabled={filingsPage === 0}
              onClick={() => setFilingsPage((p) => Math.max(0, p - 1))}
              className="rounded border border-fs-border px-2.5 py-1 disabled:opacity-40"
            >
              {tr("上一页")}
            </button>
            <span className="tabular-nums text-fs-muted">
              {filingsPage + 1} / {filingsPageCount}
            </span>
            <button
              type="button"
              disabled={filingsPage + 1 >= filingsPageCount}
              onClick={() => setFilingsPage((p) => p + 1)}
              className="rounded border border-fs-border px-2.5 py-1 disabled:opacity-40"
            >
              {tr("下一页")}
            </button>
          </div>
        </section>
      ) : null}

      {/* ── Tab 3: 季度共识与行业流向 ─────────────────────────────────────── */}
      {tab === "consensus" ? (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-fs-border bg-fs-surface px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-fs-muted">
                {tr("报告期")}
                <select
                  value={consensusPeriod}
                  onChange={(e) => setConsensusPeriod(e.target.value)}
                  className="ml-2 rounded-lg border border-fs-border bg-fs-elevated px-2.5 py-1 text-sm text-fs-text"
                >
                  {(consensus?.availablePeriods ?? []).map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex rounded-lg border border-fs-border bg-fs-elevated p-0.5 text-xs">
                {(
                  [
                    ["active", tr("仅主动机构（剔除被动巨头）")],
                    ["featured", tr("重点机构池")],
                    ["all", tr("全市场 13F")],
                  ] as ["active" | "featured" | "all", string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setConsensusScope(id)}
                    className={`rounded-md px-2.5 py-1 transition ${
                      consensusScope === id
                        ? "bg-fs-accent text-white"
                        : "text-fs-muted hover:text-fs-text"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {consensus ? (
              <div className="text-xs text-fs-muted">
                {tr("本期统计机构：{n} 家", { n: consensus.filerCount })}
                {consensus.hasPrevQuarter && consensus.prevPeriodEnd
                  ? ` · ${tr("对比上期 {p}", { p: consensus.prevPeriodEnd })}`
                  : ""}
              </div>
            ) : null}
          </div>

          {consensusLoading ? (
            <p className="py-12 text-center text-sm text-fs-muted">{tr("正在聚合全市场 13F 共识…")}</p>
          ) : consensus ? (
            <>
              <section className="rounded-xl border border-fs-border bg-fs-surface p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-semibold">
                    {consensus.hasPrevQuarter
                      ? tr("GICS 11 行业机构配置权重变动（bp）")
                      : tr("GICS 11 行业机构配置权重分布（%）")}
                  </h2>
                  {!consensus.hasPrevQuarter ? (
                    <span className="text-xs text-amber-500">
                      {tr("上一相邻完整报告期尚未入库，当前展示当期静态配置与重仓排行")}
                    </span>
                  ) : null}
                </div>
                <ConsensusSectorFlowChart
                  sectors={consensus.sectorFlows}
                  showDelta={consensus.hasPrevQuarter}
                />
              </section>

              {consensus.hasPrevQuarter ? (
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                  <ConsensusTable
                    title={tr("本期机构净增持 Top 20")}
                    rows={consensus.topAdds}
                    mode="adds"
                  />
                  <ConsensusTable
                    title={tr("本期机构净减持 Top 20")}
                    rows={consensus.topTrims}
                    mode="trims"
                  />
                  <ConsensusTable
                    title={tr("热门新建仓 Top 20")}
                    rows={consensus.topNewInitiations}
                    mode="new"
                  />
                  <ConsensusTable
                    title={tr("集中清仓 Top 20")}
                    rows={consensus.topExits}
                    mode="exits"
                  />
                </div>
              ) : (
                <ConsensusTable
                  title={tr("当期机构重仓市值 Top 20")}
                  rows={consensus.topHeld}
                  mode="held"
                />
              )}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ConsensusTable({
  title,
  rows,
  mode,
}: {
  title: string;
  rows: ConsensusStockItem[];
  mode: "held" | "adds" | "trims" | "new" | "exits";
}) {
  const tr = useTr();
  return (
    <section className="overflow-hidden rounded-xl border border-fs-border bg-fs-surface">
      <div className="border-b border-fs-border bg-fs-elevated/40 px-4 py-2.5 text-sm font-semibold">
        {title}
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full whitespace-nowrap text-left text-xs sm:text-sm">
          <thead className="border-b border-fs-border text-xs text-fs-muted">
            <tr>
              <th className="px-3 py-2">{tr("标的")}</th>
              <th className="px-3 py-2">{tr("行业")}</th>
              <th className="px-3 py-2 text-right">{tr("持有机构")}</th>
              <th className="px-3 py-2 text-right">
                {mode === "new"
                  ? tr("新建家数")
                  : mode === "exits"
                    ? tr("清仓家数")
                    : mode === "held"
                      ? tr("合计市值")
                      : tr("增持/减持家数")}
              </th>
              <th className="px-3 py-2 text-right">
                {mode === "held" ? tr("总持仓") : tr("市值变动")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-fs-muted">
                  {tr("暂无记录")}
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.symbol} className="border-t border-fs-border/60 hover:bg-fs-elevated/30">
                  <td className="px-3 py-2">
                    <Link
                      href={`/equity/stocks/${encodeURIComponent(r.symbol)}?tab=institutions`}
                      className="font-semibold text-fs-accent-text hover:underline"
                    >
                      {r.symbol}
                    </Link>
                    <div className="max-w-[160px] truncate text-[11px] text-fs-muted">{r.name}</div>
                  </td>
                  <td className="px-3 py-2 text-xs text-fs-muted">
                    {r.gicsSectorZh ? tr(r.gicsSectorZh) : "—"}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.holderCount}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {mode === "new" ? (
                      <span className="text-emerald-500">+{r.newBuyers}</span>
                    ) : mode === "exits" ? (
                      <span className="text-red-400">-{r.exitedSellers}</span>
                    ) : mode === "held" ? (
                      fmtUsdCompact(r.totalValue)
                    ) : (
                      <span>
                        <span className="text-emerald-500">+{r.newBuyers + r.addBuyers}</span>
                        {" / "}
                        <span className="text-red-400">-{r.trimSellers + r.exitedSellers}</span>
                      </span>
                    )}
                  </td>
                  <td className={`px-3 py-2 text-right tabular-nums ${mode === "held" ? "" : signedColorClass(r.valueDelta)}`}>
                    {mode === "held" ? fmtUsdCompact(r.totalValue) : fmtUsdCompact(r.valueDelta)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
