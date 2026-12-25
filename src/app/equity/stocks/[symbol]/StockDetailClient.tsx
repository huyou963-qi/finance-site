"use client";

import { Link } from "@/i18n/navigation";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SectorNavChart } from "@/components/equity/SectorCharts";
import { StockEventsPanel } from "@/components/equity/StockEventsPanel";
import type { StockEvent } from "@/lib/equity/stockEvents";
import { StockFundamentalsPanel } from "@/components/equity/StockFundamentalsPanel";
import { StockInsiderTransactionsPanel } from "@/components/equity/StockInsiderTransactionsPanel";
import { StockInstitutionalHoldingsPanel } from "@/components/equity/StockInstitutionalHoldingsPanel";
import { StockOverviewPanel } from "@/components/equity/StockOverviewPanel";
import { StockSymbolSwitcher } from "@/components/equity/StockSymbolSwitcher";
import { useVisibleFeatures } from "@/hooks/useVisibleFeatures";
import {
  StockPriceChart,
  type ChartEarningsMark,
  type StockPriceBar,
} from "@/components/equity/StockPriceChart";
import { useTr } from "@/i18n/TextProvider";

type WindowRow = {
  id: string;
  labelZh: string;
  absoluteReturn: number | null;
  excessVsSpy: number | null;
  excessVsSectorEtf: number | null;
  excessVsIndustry: number | null;
};

type NavSeries = { key: string; name: string; points: { time: number; value: number }[] };

const RANGE_PRESETS = [
  { id: "3M", labelZh: "3个月", calendarDays: 92 },
  { id: "6M", labelZh: "6个月", calendarDays: 183 },
  { id: "1Y", labelZh: "1年", calendarDays: 365 },
  { id: "2Y", labelZh: "2年", calendarDays: 730 },
] as const;

const RESEARCH_TABS = [
  { id: "overview", label: "基本信息", mobileLabel: "基本" },
  { id: "prices", label: "行情走势", mobileLabel: "行情" },
  { id: "fundamentals", label: "财务基本面", mobileLabel: "财务" },
  { id: "events", label: "事件与叙事", mobileLabel: "事件" },
  { id: "insiders", label: "内部交易", mobileLabel: "内部" },
  { id: "institutions", label: "机构持仓", mobileLabel: "机构", featureId: "equity-institutions" },
] as const;
type ResearchTab = (typeof RESEARCH_TABS)[number]["id"];

type RangeId = (typeof RANGE_PRESETS)[number]["id"];

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function fmtPct(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const sign = v > 0 ? "+" : "";
  return `${sign}${(v * 100).toFixed(2)}%`;
}

function pctClass(v: number | null | undefined): string {
  if (v == null) return "text-fs-muted";
  if (v > 0) return "text-emerald-400";
  if (v < 0) return "text-red-400";
  return "text-fs-muted";
}

export function StockDetailClient({
  symbol,
  name,
  sectorSlug,
  sectorNameZh,
  industrySlug,
  industryName,
  gicsSubIndustry,
}: {
  symbol: string;
  name: string;
  // 全美股未分类成分 sectorSlug/sectorNameZh 为 null
  sectorSlug: string | null;
  sectorNameZh: string | null;
  industrySlug: string | null;
  industryName: string | null;
  gicsSubIndustry: string | null;
  marketCap: number | null;
}) {
  const tr = useTr();
  const features = useVisibleFeatures();
  const canInstitutions = features.can("equity-institutions");
  const visibleTabs = useMemo(
    () => RESEARCH_TABS.filter((tab) => !("featureId" in tab) || canInstitutions),
    [canInstitutions],
  );
  const searchParams = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const [activeTab, setActiveTab] = useState<ResearchTab>(() => visibleTabs.find(tab => tab.id === requestedTab)?.id ?? "overview");
  useEffect(() => {
    setActiveTab(visibleTabs.find(tab => tab.id === requestedTab)?.id ?? "overview");
  }, [requestedTab, visibleTabs]);
  const [rangeId, setRangeId] = useState<RangeId>("1Y");
  const [windows, setWindows] = useState<WindowRow[]>([]);
  const [bars, setBars] = useState<StockPriceBar[]>([]);
  const [series, setSeries] = useState<NavSeries[]>([]);
  const [rangeReturns, setRangeReturns] = useState<{
    absoluteReturn: number | null;
    excessVsSpy: number | null;
    excessVsSectorEtf: number | null;
    excessVsIndustry: number | null;
  } | null>(null);
  const [earningsMarks, setEarningsMarks] = useState<ChartEarningsMark[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pricesActivated, setPricesActivated] = useState(() => requestedTab === "prices");

  // 切换标的时重置行情状态
  useEffect(() => {
    setWindows([]);
    setBars([]);
    setSeries([]);
    setRangeReturns(null);
    setEarningsMarks([]);
    setError(null);
    setPricesActivated(false);
  }, [symbol]);

  useEffect(() => {
    if (activeTab === "prices") setPricesActivated(true);
  }, [activeTab, symbol]);

  // K 线业绩打点：季报/年报事件（进入行情分页后才按需加载，失败静默）
  useEffect(() => {
    if (!pricesActivated) return;
    let cancelled = false;
    fetch(
      `/api/equity/stocks/${encodeURIComponent(symbol)}/events?types=earnings,annual,8k&limit=120`,
      { cache: "no-store" },
    )
      .then(async (r) => {
        if (!r.ok) return [];
        const j = (await r.json()) as {
          events?: StockEvent[];
        };
        return (j.events ?? []).filter(event => event.type !== "8k" || event.items.includes("2.02")).map((e) => {
          const parts = [e.titleZh, e.timing?.displayBasis === "company-publication" && !e.timing.publishedAt ? tr("{date} 公司原文日期，时刻/时区未知", { date: e.date }) : tr("{date} 美东", { date: e.date })];
          if (e.timing) parts.push(e.timing.displayBasis === "company-publication" ? tr("公司发布") : e.timing.displayBasis === "sec-acceptance" ? tr("SEC 接收日") : tr("仅 SEC 申报日期，时刻未知"));
          if (e.metrics?.revenueYoY != null)
            parts.push(tr("营收 {v0}", { v0: fmtPct(e.metrics.revenueYoY) }));
          if (e.metrics?.eps != null) parts.push(`GAAP EPS ${e.metrics.eps.toFixed(2)}`);
          if (e.reactionDetails) parts.push(`${e.reactionDetails.label}${e.reaction != null ? ` ${fmtPct(e.reaction)}` : ""}`);
          return { date: e.date, labelZh: parts.join(" · ") };
        });
      })
      .then((marks) => {
        if (!cancelled) setEarningsMarks(marks);
      })
      .catch(() => {
        if (!cancelled) setEarningsMarks([]);
      });
    return () => {
      cancelled = true;
    };
  }, [pricesActivated, symbol, tr]);

  const loadProfile = useCallback(async () => {
    const r = await fetch(`/api/equity/stocks/${encodeURIComponent(symbol)}/profile`, {
      cache: "no-store",
    });
    const j = (await r.json()) as { error?: string; windows?: WindowRow[] };
    if (!r.ok) throw new Error(j.error ?? tr("加载失败"));
    setWindows(j.windows ?? []);
  }, [symbol, tr]);

  const loadRange = useCallback(async () => {
    const preset = RANGE_PRESETS.find((p) => p.id === rangeId) ?? RANGE_PRESETS[2];
    const from = isoDaysAgo(preset.calendarDays);
    const to = todayIso();
    const tradingDays = Math.min(Math.ceil(preset.calendarDays * (5 / 7)) + 10, 1260);

    const [pricesRes, relRes] = await Promise.all([
      fetch(`/api/equity/stocks/${encodeURIComponent(symbol)}/prices?days=${tradingDays}`, {
        cache: "no-store",
      }),
      fetch(
        `/api/equity/stocks/${encodeURIComponent(symbol)}/relative?from=${from}&to=${to}`,
        { cache: "no-store" },
      ),
    ]);
    const pricesJson = (await pricesRes.json()) as {
      error?: string;
      bars?: StockPriceBar[];
      priceSource?: string | null;
    };
    const relJson = (await relRes.json()) as {
      error?: string;
      series?: NavSeries[];
      returns?: {
        absoluteReturn: number | null;
        excessVsSpy: number | null;
        excessVsSectorEtf: number | null;
        excessVsIndustry: number | null;
      };
    };
    if (!pricesRes.ok) throw new Error(pricesJson.error ?? tr("行情加载失败"));
    if (!relRes.ok) throw new Error(relJson.error ?? tr("相对强弱加载失败"));

    setBars(pricesJson.bars ?? []);
    setSeries(relJson.series ?? []);
    setRangeReturns(relJson.returns ?? null);
  }, [symbol, rangeId, tr]);

  useEffect(() => {
    if (!pricesActivated) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        await Promise.all([loadProfile(), loadRange()]);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : tr("加载失败"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pricesActivated, loadProfile, loadRange, tr]);


  return (
    <div className="flex w-full min-w-0 flex-1 items-stretch">
      {/* 电脑版：分页贴最左侧，整列高度，标签栏随滚动吸顶 */}
      <aside className="hidden w-36 shrink-0 border-r border-fs-border bg-fs-bg md:block">
        <ResearchTabList tabs={visibleTabs} activeTab={activeTab} onSelect={setActiveTab} variant="rail" />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col gap-4 px-3 py-3 pb-24 sm:px-4 md:pb-3">
      <header className="flex min-w-0 flex-col gap-2 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
      <div className="flex min-w-0 items-baseline gap-4 overflow-x-auto whitespace-nowrap lg:flex-1">
        <h1 className="shrink-0 text-base font-semibold text-fs-text">
          {symbol}
          <span className="ml-2 text-sm font-normal">{name}</span>
        </h1>
      <nav aria-label={tr("个股行业路径")} className="shrink-0 text-xs text-fs-muted">
        <Link href="/equity/sectors" className="hover:text-fs-accent-text">{tr("美股历史")}</Link>
        <span className="mx-1">/</span>
        {sectorSlug && sectorNameZh ? (
          <Link
            href={`/equity/sectors/${encodeURIComponent(sectorSlug)}`}
            className="hover:text-fs-accent-text"
          >
            {sectorNameZh}
          </Link>
        ) : (
          <span>{tr("未分类")}</span>
        )}
        {sectorSlug && industrySlug && industryName ? (
          <>
            <span className="mx-1">/</span>
            <Link
              href={`/equity/sectors/${encodeURIComponent(sectorSlug)}/industries/${encodeURIComponent(industrySlug)}`}
              className="hover:text-fs-accent-text"
            >
              {industryName}
            </Link>
          </>
        ) : null}
        {gicsSubIndustry && gicsSubIndustry !== industryName ? <><span className="mx-1">/</span><span>{gicsSubIndustry}</span></> : null}
      </nav>
      </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <StockSymbolSwitcher currentSymbol={symbol} />
          <Link
            href={`/markets?symbol=${encodeURIComponent(symbol)}`}
            className="text-xs text-fs-accent-text hover:underline"
          >{tr("在行情工作台打开 →")}</Link>
        </div>
      </header>

        <div id={`stock-research-panel-${activeTab}`} role="tabpanel" aria-labelledby={`stock-research-tab-${activeTab}`} tabIndex={0} className="min-w-0">
      {activeTab === "overview" ? (
        <StockOverviewPanel
          symbol={symbol}
          onSwitchToFundamentals={() => setActiveTab("fundamentals")}
        />
      ) : null}
      {activeTab === "prices" ? <div className="flex min-w-0 flex-col gap-4">
      {error ? (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          {error}
        </div>
      ) : null}

      <section className="overflow-x-auto rounded-md border border-fs-border">
        <div className="border-b border-fs-border bg-fs-elevated/40 px-3 py-2 text-sm font-medium">{tr("区间收益（个股 vs 基准）")}</div>
        <table className="min-w-full whitespace-nowrap text-left text-sm">
          <thead className="text-xs text-fs-muted">
            <tr>
              <th className="px-3 py-2">{tr("窗口")}</th>
              <th className="px-3 py-2 text-right">{tr("绝对收益")}</th>
              <th className="px-3 py-2 text-right">{tr("相对 SPY")}</th>
              <th className="px-3 py-2 text-right">{tr("相对 Sector ETF")}</th>
              <th className="px-3 py-2 text-right">{tr("相对 Industry 等权")}</th>
            </tr>
          </thead>
          <tbody>
            {windows.map((w) => (
              <tr key={w.id} className="border-t border-fs-border/60">
                <td className="px-3 py-2 text-fs-text">{tr(w.labelZh)}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${pctClass(w.absoluteReturn)}`}>
                  {loading ? "…" : fmtPct(w.absoluteReturn)}
                </td>
                <td className={`px-3 py-2 text-right tabular-nums ${pctClass(w.excessVsSpy)}`}>
                  {loading ? "…" : fmtPct(w.excessVsSpy)}
                </td>
                <td
                  className={`px-3 py-2 text-right tabular-nums ${pctClass(w.excessVsSectorEtf)}`}
                >
                  {loading ? "…" : fmtPct(w.excessVsSectorEtf)}
                </td>
                <td
                  className={`px-3 py-2 text-right tabular-nums ${pctClass(w.excessVsIndustry)}`}
                >
                  {loading ? "…" : fmtPct(w.excessVsIndustry)}
                </td>
              </tr>
            ))}
            {!loading && windows.length === 0 ? (
              <tr className="border-t border-fs-border/60">
                <td colSpan={5} className="px-3 py-3 text-center text-fs-muted">{tr("暂无数据")}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>

      <section className="rounded-md border border-fs-border">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-fs-border bg-fs-elevated/40 px-3 py-2">
          <span className="text-sm font-medium">{tr("走势")}</span>
          <div className="flex items-center gap-1">
            {RANGE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setRangeId(p.id)}
                className={`rounded px-2 py-0.5 text-xs transition-colors ${
                  rangeId === p.id
                    ? "bg-fs-accent/20 text-fs-accent-text"
                    : "text-fs-muted hover:text-fs-text"
                }`}
              >
                {tr(p.labelZh)}
              </button>
            ))}
          </div>
        </div>
        <div className="px-2 py-2">
          {bars.length >= 2 ? (
            <StockPriceChart bars={bars} earningsMarks={earningsMarks} />
          ) : (
            <div className="flex h-40 items-center justify-center text-sm text-fs-muted">
              {loading ? tr("加载中…") : tr("暂无行情数据")}
            </div>
          )}
        </div>
      </section>

      <section className="rounded-md border border-fs-border">
        <div className="border-b border-fs-border bg-fs-elevated/40 px-3 py-2 text-sm font-medium">{tr("相对强弱（归一化净值，起点=100）")}</div>
        {rangeReturns ? (
          <div className="grid grid-cols-2 gap-2 px-3 pt-3 sm:grid-cols-4">
            <div className="rounded-md border border-fs-border bg-fs-elevated/40 px-3 py-2">
              <div className="text-[11px] text-fs-muted">{tr("区间绝对收益")}</div>
              <div
                className={`mt-0.5 text-sm font-medium ${pctClass(rangeReturns.absoluteReturn)}`}
              >
                {fmtPct(rangeReturns.absoluteReturn)}
              </div>
            </div>
            <div className="rounded-md border border-fs-border bg-fs-elevated/40 px-3 py-2">
              <div className="text-[11px] text-fs-muted">{tr("相对 SPY")}</div>
              <div className={`mt-0.5 text-sm font-medium ${pctClass(rangeReturns.excessVsSpy)}`}>
                {fmtPct(rangeReturns.excessVsSpy)}
              </div>
            </div>
            <div className="rounded-md border border-fs-border bg-fs-elevated/40 px-3 py-2">
              <div className="text-[11px] text-fs-muted">{tr("相对 Sector ETF")}</div>
              <div
                className={`mt-0.5 text-sm font-medium ${pctClass(rangeReturns.excessVsSectorEtf)}`}
              >
                {fmtPct(rangeReturns.excessVsSectorEtf)}
              </div>
            </div>
            <div className="rounded-md border border-fs-border bg-fs-elevated/40 px-3 py-2">
              <div className="text-[11px] text-fs-muted">{tr("相对 Industry 等权")}</div>
              <div
                className={`mt-0.5 text-sm font-medium ${pctClass(rangeReturns.excessVsIndustry)}`}
              >
                {fmtPct(rangeReturns.excessVsIndustry)}
              </div>
            </div>
          </div>
        ) : null}
        <div className="px-2 py-2">
          {series.length >= 2 ? (
            <SectorNavChart
              series={series.map((s) => ({ name: s.name, data: s.points }))}
            />
          ) : (
            <div className="flex h-40 items-center justify-center text-sm text-fs-muted">
              {loading ? tr("加载中…") : tr("暂无对比数据")}
            </div>
          )}
        </div>
      </section>

      </div> : null}
      {activeTab === "fundamentals" ? <StockFundamentalsPanel symbol={symbol} /> : null}
      {activeTab === "events" ? <StockEventsPanel symbol={symbol} /> : null}
      {activeTab === "insiders" ? <StockInsiderTransactionsPanel symbol={symbol} /> : null}
      {activeTab === "institutions" && features.can("equity-institutions") ? (
        <StockInstitutionalHoldingsPanel
          symbol={symbol}
          onSwitchToInsiders={() => setActiveTab("insiders")}
        />
      ) : null}
        </div>
      </div>

      {/* 手机版：分页固定在屏幕底部（内容列已留出 pb-24） */}
      <nav
        aria-label={tr("个股研究分页")}
        className="fixed inset-x-0 bottom-0 z-40 border-t border-fs-border bg-fs-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        <ResearchTabList tabs={visibleTabs} activeTab={activeTab} onSelect={setActiveTab} variant="bottom" />
      </nav>
    </div>
  );
}

/**
 * 个股研究分页。rail = 电脑版左侧竖排；bottom = 手机版底部横排。
 * 两处同时在 DOM 里（CSS 切换显隐），按钮 id 只给 rail，供 tabpanel 的 aria-labelledby 引用。
 */
function ResearchTabList({
  tabs,
  activeTab,
  onSelect,
  variant,
}: {
  tabs: readonly (typeof RESEARCH_TABS)[number][];
  activeTab: ResearchTab;
  onSelect: (tab: ResearchTab) => void;
  variant: "rail" | "bottom";
}) {
  const tr = useTr();
  const rail = variant === "rail";
  const idPrefix = rail ? "stock-research-tab" : "stock-research-tab-m";
  return (
    <div
      role="tablist"
      aria-label={tr("个股研究分页")}
      aria-orientation={rail ? "vertical" : "horizontal"}
      className={
        rail
          ? "sticky top-0 flex flex-col gap-1 p-2"
          : tabs.length >= 6
            ? "grid grid-cols-6"
            : tabs.length === 5
              ? "grid grid-cols-5"
              : "grid grid-cols-4"
      }
    >
      {tabs.map((tab, index) => {
        const selected = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            id={`${idPrefix}-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-label={rail ? undefined : tr(tab.label)}
            aria-controls={`stock-research-panel-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelect(tab.id)}
            onKeyDown={(event) => {
              const prevKey = rail ? "ArrowUp" : "ArrowLeft";
              const nextKey = rail ? "ArrowDown" : "ArrowRight";
              let next = index;
              if (event.key === nextKey) next = (index + 1) % tabs.length;
              else if (event.key === prevKey) next = (index + tabs.length - 1) % tabs.length;
              else if (event.key === "Home") next = 0;
              else if (event.key === "End") next = tabs.length - 1;
              else return;
              event.preventDefault();
              onSelect(tabs[next].id);
              document.getElementById(`${idPrefix}-${tabs[next].id}`)?.focus();
            }}
            className={
              rail
                ? `min-h-11 rounded px-3 py-2 text-left text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-fs-accent ${selected ? "bg-fs-accent-soft font-medium text-fs-accent-text" : "text-fs-muted hover:bg-fs-elevated hover:text-fs-text"}`
                : `flex min-h-14 items-center justify-center border-t-2 px-1 text-[11px] leading-tight transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-fs-accent ${selected ? "border-fs-accent font-medium text-fs-accent-text" : "border-transparent text-fs-muted"}`
            }
          >
            {rail ? tr(tab.label) : tr(tab.mobileLabel)}
          </button>
        );
      })}
    </div>
  );
}
