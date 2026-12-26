"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useLocale } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useTr } from "@/i18n/TextProvider";
import { identityTr, type Tr } from "@/i18n/text";
import { useVisibleFeatures } from "@/hooks/useVisibleFeatures";
import type { ValuationArchetypeId, ValuationSnapshotMetric } from "@/lib/equity/industryValuationCatalog";
import type {
  IndustryCompanySnapshotsResponse,
  IndustryValuationNode,
  IndustryValuationOverviewResponse,
  SectorValuationGroup,
  SubIndustryValuationNode,
  ValuationCompanySummary,
} from "@/lib/equity/industryValuationStore";

type SearchHit =
  | {
      kind: "company";
      symbol: string;
      name: string;
      sector: SectorValuationGroup["sector"];
      sectorNameZh: string;
      industryCode: string;
      industryNameZh: string;
      subIndustryCode: string | null;
      subIndustryNameZh: string | null;
      badge: string;
    }
  | {
      kind: "subIndustry";
      sector: SectorValuationGroup["sector"];
      sectorNameZh: string;
      industryCode: string;
      industryNameZh: string;
      subIndustryCode: string;
      subIndustryNameZh: string;
      subIndustryNameEn: string;
      count: number;
      badge: string;
    }
  | {
      kind: "industry";
      sector: SectorValuationGroup["sector"];
      sectorNameZh: string;
      industryCode: string;
      industryNameZh: string;
      industryNameEn: string;
      count: number;
      badge: string;
    };

function formatMarketCap(value: number | null): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  if (value >= 1e12) return `$${(value / 1e12).toFixed(2)}T`;
  if (value >= 1e9) return `$${(value / 1e9).toFixed(1)}B`;
  if (value >= 1e6) return `$${(value / 1e6).toFixed(0)}M`;
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

function formatSnapshotMetric(
  value: number | null | undefined,
  format: ValuationSnapshotMetric["format"],
): string {
  if (value == null || !Number.isFinite(value)) return "—";
  if (format === "pct") {
    return `${(value * 100).toFixed(1)}%`;
  }
  return `${value.toFixed(1)}x`;
}

function styleText(style: IndustryValuationNode["style"], tr: Tr = identityTr): string {
  if (style === "cyclical") return tr("周期");
  if (style === "defensive") return tr("防御");
  return tr("混合");
}

function styleBadgeClass(style: IndustryValuationNode["style"]): string {
  if (style === "cyclical") return "bg-amber-500/10 text-amber-700 ring-amber-500/25";
  if (style === "defensive") return "bg-sky-500/10 text-sky-700 ring-sky-500/25";
  return "bg-violet-500/10 text-violet-700 ring-violet-500/25";
}

function ProBadge() {
  return (
    <span className="ml-1.5 inline-flex items-center rounded-sm bg-linear-to-r from-[#00c8ad] to-[#075f78] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
      Pro
    </span>
  );
}

export function SubIndustryValuationView() {
  const tr = useTr();
  const locale = useLocale();
  const params = useSearchParams();
  const features = useVisibleFeatures();

  const [overview, setOverview] = useState<IndustryValuationOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);

  const [activeSector, setActiveSector] = useState<string>(() => params.get("sector") ?? "Information Technology");
  const [expandedSectors, setExpandedSectors] = useState<Set<string>>(
    () => new Set([params.get("sector") ?? "Information Technology", "Financials", "Health Care"]),
  );
  const [selectedIndustryCode, setSelectedIndustryCode] = useState<string>(
    () => params.get("industry") ?? "453010",
  );
  const [archetypeFilter, setArchetypeFilter] = useState<ValuationArchetypeId | "all">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedSymbol, setHighlightedSymbol] = useState<string | null>(null);
  const [focusedSubCode, setFocusedSubCode] = useState<string | null>(null);

  const [snapshotsCache, setSnapshotsCache] = useState<Record<string, Record<string, Record<string, number | null>>>>({});
  const [snapshotLoadingCode, setSnapshotLoadingCode] = useState<string | null>(null);

  const initialIndustryParam = params.get("industry");
  const initialIndustryRef = useRef(initialIndustryParam);
  initialIndustryRef.current = initialIndustryParam;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetch("/api/equity/industry-valuation", { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        const payload = (await res.json()) as IndustryValuationOverviewResponse & { error?: string };
        if (!res.ok) throw new Error(payload.error || tr("无法读取子行业估值数据，请稍后重试"));
        return payload;
      })
      .then((payload) => {
        if (controller.signal.aborted) return;
        setOverview(payload);
        const allInds = payload.sectors.flatMap((s) => s.industries);
        const requested = initialIndustryRef.current;
        const hit = (requested ? allInds.find((i) => i.code === requested) : null)
          ?? allInds.find((i) => i.code === "453010")
          ?? allInds[0];
        if (hit) {
          setSelectedIndustryCode(hit.code);
          setActiveSector(hit.sector);
          setExpandedSectors((prev) => new Set([...prev, hit.sector]));
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(e instanceof Error ? e.message : tr("无法读取子行业估值数据，请稍后重试"));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [retrySeq, tr]);

  // 判断某个三级行业是否命中当前的估值原型筛选（含其下属四级子行业覆盖）
  const industryMatchesFilter = useCallback(
    (ind: IndustryValuationNode, filter: ValuationArchetypeId | "all") => {
      if (filter === "all") return true;
      if (ind.valuation.archetype.id === filter) return true;
      return ind.subIndustries.some((s) => s.valuation.archetype.id === filter);
    },
    [],
  );

  const filteredSectors = useMemo(() => {
    if (!overview) return [];
    return overview.sectors
      .map((sec) => {
        const industries = sec.industries.filter((ind) => industryMatchesFilter(ind, archetypeFilter));
        const constituentCount = industries.reduce((acc, i) => acc + i.constituentCount, 0);
        return { ...sec, industries, constituentCount };
      })
      .filter((sec) => sec.industries.length > 0);
  }, [overview, archetypeFilter, industryMatchesFilter]);

  // 当切换估值原型筛选导致当前选中的三级行业不在筛选结果内时，自动跳到第一个命中的行业
  useEffect(() => {
    if (!filteredSectors.length) return;
    const allVisible = filteredSectors.flatMap((s) => s.industries);
    if (!allVisible.some((i) => i.code === selectedIndustryCode)) {
      const first = allVisible[0]!;
      setSelectedIndustryCode(first.code);
      setActiveSector(first.sector);
      setExpandedSectors((prev) => new Set([...prev, first.sector]));
    }
  }, [filteredSectors, selectedIndustryCode]);

  const selectedIndustry = useMemo(() => {
    if (!overview) return null;
    for (const sec of overview.sectors) {
      const hit = sec.industries.find((i) => i.code === selectedIndustryCode);
      if (hit) return hit;
    }
    return overview.sectors[0]?.industries[0] ?? null;
  }, [overview, selectedIndustryCode]);

  // 按需读取当前选中三级行业的公司实时估值快照
  useEffect(() => {
    const code = selectedIndustry?.code;
    if (!code || snapshotsCache[code] !== undefined) return;
    if (selectedIndustry.constituentCount === 0) {
      setSnapshotsCache((prev) => ({ ...prev, [code]: {} }));
      return;
    }
    const controller = new AbortController();
    setSnapshotLoadingCode(code);
    fetch(`/api/equity/industry-valuation?industryCode=${encodeURIComponent(code)}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (r) => {
        if (!r.ok) return null;
        return (await r.json()) as IndustryCompanySnapshotsResponse;
      })
      .then((res) => {
        if (!controller.signal.aborted && res) {
          setSnapshotsCache((prev) => ({ ...prev, [code]: res.metricsBySymbol }));
        }
      })
      .catch(() => {
        /* 快照失败时表格平缓显示占位符，不影响浏览估值框架与跳转模板 */
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setSnapshotLoadingCode((cur) => (cur === code ? null : cur));
        }
      });
    return () => controller.abort();
  }, [selectedIndustry, snapshotsCache]);

  // 统计每种估值原型涵盖的三级行业数量（含四级覆盖）
  const archetypeCounts = useMemo(() => {
    const counts = new Map<ValuationArchetypeId, number>();
    if (!overview) return counts;
    for (const sec of overview.sectors) {
      for (const ind of sec.industries) {
        const used = new Set<ValuationArchetypeId>([ind.valuation.archetype.id]);
        for (const sub of ind.subIndustries) used.add(sub.valuation.archetype.id);
        for (const id of used) counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
    return counts;
  }, [overview]);

  // 全局即时检索（股票代码、公司名称、三级行业中英文、四级子行业中英文）
  const searchHits = useMemo<SearchHit[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !overview) return [];
    const hits: SearchHit[] = [];

    for (const sec of overview.sectors) {
      for (const ind of sec.industries) {
        if (
          ind.nameZh.toLowerCase().includes(q) ||
          ind.nameEn.toLowerCase().includes(q) ||
          ind.code.includes(q)
        ) {
          hits.push({
            kind: "industry",
            sector: sec.sector,
            sectorNameZh: sec.nameZh,
            industryCode: ind.code,
            industryNameZh: ind.nameZh,
            industryNameEn: ind.nameEn,
            count: ind.constituentCount,
            badge: ind.valuation.archetype.badge,
          });
        }
        for (const sub of ind.subIndustries) {
          if (
            sub.nameZh.toLowerCase().includes(q) ||
            sub.nameEn.toLowerCase().includes(q) ||
            sub.code.includes(q)
          ) {
            hits.push({
              kind: "subIndustry",
              sector: sec.sector,
              sectorNameZh: sec.nameZh,
              industryCode: ind.code,
              industryNameZh: ind.nameZh,
              subIndustryCode: sub.code,
              subIndustryNameZh: sub.nameZh,
              subIndustryNameEn: sub.nameEn,
              count: sub.companies.length,
              badge: sub.valuation.archetype.badge,
            });
          }
          for (const comp of sub.companies) {
            if (
              comp.symbol.toLowerCase().includes(q) ||
              comp.name.toLowerCase().includes(q)
            ) {
              hits.push({
                kind: "company",
                symbol: comp.symbol,
                name: comp.name,
                sector: sec.sector,
                sectorNameZh: sec.nameZh,
                industryCode: ind.code,
                industryNameZh: ind.nameZh,
                subIndustryCode: sub.code,
                subIndustryNameZh: sub.nameZh,
                badge: sub.valuation.archetype.badge,
              });
            }
          }
        }
      }
    }

    // 股票代码精确匹配优先
    hits.sort((a, b) => {
      const aExact = a.kind === "company" && a.symbol.toLowerCase() === q ? 0 : a.kind === "company" && a.symbol.toLowerCase().startsWith(q) ? 1 : 2;
      const bExact = b.kind === "company" && b.symbol.toLowerCase() === q ? 0 : b.kind === "company" && b.symbol.toLowerCase().startsWith(q) ? 1 : 2;
      return aExact - bExact;
    });

    return hits.slice(0, 12);
  }, [overview, searchQuery]);

  const selectHit = (hit: SearchHit) => {
    setArchetypeFilter("all");
    setActiveSector(hit.sector);
    setExpandedSectors((prev) => new Set([...prev, hit.sector]));
    setSelectedIndustryCode(hit.industryCode);
    setHighlightedSymbol(hit.kind === "company" ? hit.symbol : null);
    setFocusedSubCode(
      hit.kind === "subIndustry"
        ? hit.subIndustryCode
        : hit.kind === "company"
          ? hit.subIndustryCode
          : null,
    );
    setSearchQuery("");
  };

  const toggleSectorExpand = (sector: string) => {
    setExpandedSectors((prev) => {
      const next = new Set(prev);
      if (next.has(sector)) next.delete(sector);
      else next.add(sector);
      return next;
    });
  };

  const onSelectSectorMobile = (sector: string) => {
    setActiveSector(sector);
    const sec = filteredSectors.find((s) => s.sector === sector);
    if (sec && sec.industries.length > 0 && !sec.industries.some((i) => i.code === selectedIndustryCode)) {
      setSelectedIndustryCode(sec.industries[0]!.code);
    }
    setHighlightedSymbol(null);
    setFocusedSubCode(null);
  };

  const canStockData = features.can("equity-stock-data");
  const stockDataLocked = features.locked("equity-stock-data");
  const canMarkets = features.can("markets");

  if (error) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
      >
        <span>{tr(error)}</span>
        <button
          type="button"
          className="min-h-11 rounded border border-red-300 px-3"
          onClick={() => setRetrySeq((v) => v + 1)}
        >
          {tr("重试")}
        </button>
      </div>
    );
  }

  if (loading || !overview || !selectedIndustry) {
    return (
      <div role="status" className="py-16 text-center text-sm text-fs-muted">
        {tr("正在加载 GICS 子行业估值框架与标普 500 成分…")}
      </div>
    );
  }

  const currentSnapshots = snapshotsCache[selectedIndustry.code] ?? null;
  const isSnapshotLoading = snapshotLoadingCode === selectedIndustry.code && !currentSnapshots;
  const mobileSectorGroup =
    filteredSectors.find((s) => s.sector === activeSector) ?? filteredSectors[0] ?? null;

  const renderCompanyRows = (
    companies: ValuationCompanySummary[],
    snapshotMetrics: readonly [ValuationSnapshotMetric, ValuationSnapshotMetric, ValuationSnapshotMetric],
  ) => {
    return (
      <div className="divide-y divide-fs-border/70">
        <div className="hidden grid-cols-[minmax(180px,2fr)_minmax(80px,0.9fr)_repeat(3,minmax(82px,1fr))] gap-3 bg-fs-elevated/60 px-3.5 py-2 text-xs font-medium text-fs-muted sm:grid">
          <span>{tr("公司")}</span>
          <span className="text-right">{tr("总市值")}</span>
          {snapshotMetrics.map((m) => (
            <span key={m.indicatorId} className="text-right">
              {tr(m.shortLabel)}
            </span>
          ))}
        </div>
        {companies.map((comp) => {
          const snap = currentSnapshots?.[comp.symbol];
          const isHighlighted = highlightedSymbol === comp.symbol;
          const stockHref = `/equity/stocks/${encodeURIComponent(comp.symbol)}?tab=fundamentals`;
          return (
            <div
              key={comp.symbol}
              className={`grid grid-cols-3 items-center gap-2 px-3 py-2.5 text-sm transition-colors sm:grid-cols-[minmax(180px,2fr)_minmax(80px,0.9fr)_repeat(3,minmax(82px,1fr))] sm:gap-3 sm:px-3.5 ${
                isHighlighted ? "bg-fs-accent-soft/60 ring-1 ring-inset ring-fs-accent" : "hover:bg-fs-elevated/30"
              }`}
            >
              <div className="col-span-3 flex items-baseline justify-between gap-2 min-w-0 sm:col-span-1 sm:block">
                <div className="min-w-0 truncate">
                  {canMarkets ? (
                    <Link
                      href={stockHref}
                      className="inline-flex min-h-9 items-center gap-2 text-fs-accent-text hover:underline sm:min-h-0"
                    >
                      <strong className="font-semibold">{comp.symbol}</strong>
                      <span className="truncate text-xs text-fs-text">{comp.name}</span>
                    </Link>
                  ) : (
                    <span className="text-fs-text">
                      <strong>{comp.symbol}</strong>{" "}
                      <span className="text-xs text-fs-muted">{comp.name}</span>
                    </span>
                  )}
                </div>
                <span className="shrink-0 text-xs font-medium tabular-nums text-fs-muted sm:hidden">
                  {formatMarketCap(comp.marketCap)}
                </span>
              </div>

              <div className="hidden text-right tabular-nums text-fs-text sm:block">
                {formatMarketCap(comp.marketCap)}
              </div>

              {snapshotMetrics.map((m) => (
                <div key={m.indicatorId} className="text-left tabular-nums text-fs-text sm:text-right">
                  <span className="block text-[11px] text-fs-muted sm:hidden">{tr(m.shortLabel)}</span>
                  <span className="text-xs sm:text-sm">
                    {isSnapshotLoading ? "…" : formatSnapshotMetric(snap?.[m.indicatorId], m.format)}
                  </span>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    );
  };

  const renderSubIndustryBlock = (sub: SubIndustryValuationNode) => {
    const isFocused = focusedSubCode === sub.code;
    const subArch = sub.valuation.archetype;
    const matchesArchetypeFilter =
      archetypeFilter === "all" || subArch.id === archetypeFilter || selectedIndustry.valuation.archetype.id === archetypeFilter;
    if (!matchesArchetypeFilter) return null;

    return (
      <section
        key={sub.code}
        className={`overflow-hidden rounded-lg border bg-fs-bg transition ${
          isFocused
            ? "border-fs-accent ring-2 ring-fs-accent/25"
            : sub.valuation.isOverridden
              ? "border-amber-500/40"
              : "border-fs-border"
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-fs-border bg-fs-elevated/45 px-3.5 py-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-fs-text">
                {locale === "en" ? sub.nameEn : tr(sub.nameZh)}
              </h3>
              {locale !== "en" ? (
                <span className="text-xs text-fs-muted">{sub.nameEn}</span>
              ) : null}
              <span className="rounded bg-fs-elevated px-1.5 py-0.5 font-mono text-[11px] text-fs-muted">
                {sub.code}
              </span>
              <span className="text-xs text-fs-muted">
                {tr("{count} 家标普 500 公司", { count: sub.companies.length })}
              </span>
            </div>

            {sub.valuation.isOverridden ? (
              <div className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-xs leading-relaxed text-fs-text">
                <div className="flex flex-wrap items-center gap-1.5 font-medium text-amber-800">
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[11px]">
                    {tr("子行业专属估值覆盖")}
                  </span>
                  <span>
                    {tr(subArch.name)}（{tr(subArch.primaryMethod)}）
                  </span>
                </div>
                {sub.valuation.customNote ? (
                  <p className="mt-1 text-fs-muted">{tr(sub.valuation.customNote)}</p>
                ) : null}
              </div>
            ) : null}
          </div>

          {canStockData ? (
            <Link
              href={sub.stockDataHref}
              className="inline-flex min-h-9 shrink-0 items-center rounded-md border border-fs-border bg-fs-bg px-3 text-xs font-medium text-fs-accent-text hover:bg-fs-accent-soft"
            >
              {sub.valuation.isOverridden
                ? tr("套用「{badge}」子行业模板 →", { badge: tr(subArch.badge) })
                : tr("在股票数据中对比该子行业 →")}
              {stockDataLocked ? <ProBadge /> : null}
            </Link>
          ) : null}
        </div>

        {sub.companies.length > 0 ? (
          renderCompanyRows(sub.companies, subArch.snapshotMetrics)
        ) : (
          <p className="px-3.5 py-4 text-xs text-fs-muted">
            {tr("当前标普 500 暂无该四级子行业成分股；仍可点击右上角跳转股票数据套用该子行业估值模板并手动添加其他美股标的。")}
          </p>
        )}
      </section>
    );
  };

  const mainArch = selectedIndustry.valuation.archetype;

  return (
    <div className="flex flex-col gap-4">
      {/* 顶部全局搜索 + 9 大估值原型筛选条 */}
      <div className="flex flex-col gap-3 rounded-lg border border-fs-border bg-fs-elevated/35 p-3 sm:p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={tr("搜股票代码（如 NVDA、JPM、PLD、MMC）或中英文子行业名称，快速定位估值法…")}
              aria-label={tr("搜索股票或子行业估值法")}
              className="min-h-11 w-full rounded-md border border-fs-border bg-fs-bg px-3 text-base text-fs-text outline-none focus-visible:ring-2 focus-visible:ring-fs-accent sm:min-h-10 sm:text-sm"
            />
            {searchQuery.trim() ? (
              <div className="absolute inset-x-0 top-full z-40 mt-1 max-h-80 overflow-y-auto rounded-lg border border-fs-border bg-fs-bg shadow-xl">
                {searchHits.length === 0 ? (
                  <p className="px-3 py-3 text-xs text-fs-muted">
                    {tr("未找到匹配的标普 500 公司或 GICS 子行业")}
                  </p>
                ) : (
                  <ul className="divide-y divide-fs-border">
                    {searchHits.map((hit, idx) => (
                      <li key={`${hit.kind}-${idx}`}>
                        <button
                          type="button"
                          onClick={() => selectHit(hit)}
                          className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-fs-elevated"
                        >
                          <div className="min-w-0 flex-1">
                            {hit.kind === "company" ? (
                              <>
                                <strong className="text-sm font-semibold text-fs-text">{hit.symbol}</strong>
                                <span className="ml-2 text-fs-muted">{hit.name}</span>
                                <span className="ml-2 text-[11px] text-fs-muted">
                                  · {tr(hit.sectorNameZh)} / {tr(hit.industryNameZh)}
                                  {hit.subIndustryNameZh ? ` / ${tr(hit.subIndustryNameZh)}` : ""}
                                </span>
                              </>
                            ) : hit.kind === "subIndustry" ? (
                              <>
                                <span className="rounded bg-fs-elevated px-1.5 py-0.5 text-[10px] text-fs-muted">
                                  {tr("四级子行业")}
                                </span>
                                <strong className="ml-1.5 text-sm font-medium text-fs-text">
                                  {locale === "en" ? hit.subIndustryNameEn : tr(hit.subIndustryNameZh)}
                                </strong>
                                <span className="ml-2 text-fs-muted">
                                  {tr(hit.sectorNameZh)} · {hit.count} {tr("家")}
                                </span>
                              </>
                            ) : (
                              <>
                                <span className="rounded bg-fs-elevated px-1.5 py-0.5 text-[10px] text-fs-muted">
                                  {tr("三级行业")}
                                </span>
                                <strong className="ml-1.5 text-sm font-medium text-fs-text">
                                  {locale === "en" ? hit.industryNameEn : tr(hit.industryNameZh)}
                                </strong>
                                <span className="ml-2 text-fs-muted">
                                  {tr(hit.sectorNameZh)} · {hit.count} {tr("家")}
                                </span>
                              </>
                            )}
                          </div>
                          <span className="shrink-0 rounded bg-fs-accent-soft px-2 py-0.5 text-[11px] font-medium text-fs-accent-text">
                            {tr(hit.badge)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
          </div>

          <div className="shrink-0 text-xs text-fs-muted">
            {tr("GICS 11 大行业 · 74 三级行业 · 163 四级子行业 · 已覆盖 {count} 家标普 500 成分", {
              count: overview.totalClassifiedCompanies,
            })}
          </div>
        </div>

        {/* 估值原型筛选胶囊 */}
        <div
          role="group"
          aria-label={tr("按估值方法筛选子行业")}
          className="flex gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0"
        >
          <button
            type="button"
            onClick={() => setArchetypeFilter("all")}
            className={`min-h-9 shrink-0 rounded-full px-3 text-xs font-medium transition sm:min-h-7 ${
              archetypeFilter === "all"
                ? "bg-fs-accent text-white"
                : "border border-fs-border bg-fs-bg text-fs-muted hover:bg-fs-elevated hover:text-fs-text"
            }`}
          >
            {tr("全部估值方法")}（74）
          </button>
          {overview.archetypes.map((arch) => {
            const count = archetypeCounts.get(arch.id) ?? 0;
            const active = archetypeFilter === arch.id;
            return (
              <button
                key={arch.id}
                type="button"
                onClick={() => setArchetypeFilter(active ? "all" : arch.id)}
                className={`min-h-9 shrink-0 rounded-full px-3 text-xs font-medium transition sm:min-h-7 ${
                  active
                    ? "bg-fs-accent text-white"
                    : "border border-fs-border bg-fs-bg text-fs-text hover:bg-fs-elevated"
                }`}
                title={tr(arch.primaryMethod)}
              >
                {tr(arch.badge)}
                <span className={`ml-1 text-[11px] ${active ? "text-white/85" : "text-fs-muted"}`}>
                  ({count})
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 手机端导航（< 768px）：11 大行业横向胶囊 + 三级行业下拉选择器 */}
      <div className="flex flex-col gap-2.5 md:hidden">
        <div
          role="tablist"
          aria-label={tr("选择 GICS 一级大行业")}
          className="flex gap-1.5 overflow-x-auto pb-1"
        >
          {filteredSectors.map((sec) => {
            const active = mobileSectorGroup?.sector === sec.sector;
            return (
              <button
                key={sec.sector}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectSectorMobile(sec.sector)}
                className={`min-h-10 shrink-0 rounded-md px-3 text-xs font-medium transition ${
                  active
                    ? "bg-fs-accent-soft font-semibold text-fs-accent-text ring-1 ring-fs-accent/40"
                    : "border border-fs-border bg-fs-bg text-fs-muted"
                }`}
              >
                {tr(sec.nameZh)} · {sec.etf}（{sec.constituentCount}）
              </button>
            );
          })}
        </div>

        {mobileSectorGroup ? (
          <label className="flex flex-col gap-1 text-xs text-fs-muted">
            <span>{tr("选择子行业（GICS 三级行业）")}</span>
            <select
              aria-label={tr("选择子行业（GICS 三级行业）")}
              value={selectedIndustry.code}
              onChange={(e) => {
                setSelectedIndustryCode(e.target.value);
                setHighlightedSymbol(null);
                setFocusedSubCode(null);
              }}
              className="min-h-11 w-full rounded-md border border-fs-border bg-fs-bg px-3 text-base text-fs-text outline-none focus-visible:ring-2 focus-visible:ring-fs-accent"
            >
              {mobileSectorGroup.industries.map((ind) => (
                <option key={ind.code} value={ind.code}>
                  {locale === "en" ? ind.nameEn : tr(ind.nameZh)} · {tr(ind.valuation.archetype.badge)}（{ind.constituentCount}）
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {/* 桌面双栏主工作台：左侧 11 大行业手风琴树 + 右侧估值方法论与四级子行业公司卡片 */}
      <div className="grid min-w-0 gap-5 md:grid-cols-[290px_minmax(0,1fr)] lg:grid-cols-[320px_minmax(0,1fr)]">
        {/* 左侧桌面端行业树 */}
        <aside
          aria-label={tr("GICS 11 大行业与子行业导航")}
          className="hidden max-h-[calc(100vh-140px)] overflow-y-auto rounded-lg border border-fs-border bg-fs-bg md:sticky md:top-16 md:block"
        >
          <div className="divide-y divide-fs-border">
            {filteredSectors.map((sec) => {
              const isOpen = expandedSectors.has(sec.sector) || archetypeFilter !== "all";
              const hasActiveChild = sec.industries.some((i) => i.code === selectedIndustry.code);
              return (
                <div key={sec.sector}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => toggleSectorExpand(sec.sector)}
                    className={`flex min-h-10 w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold transition hover:bg-fs-elevated ${
                      hasActiveChild ? "bg-fs-elevated/60 text-fs-text" : "text-fs-text"
                    }`}
                  >
                    <span className="min-w-0 truncate">
                      {tr(sec.nameZh)}
                      <span className="ml-1.5 font-mono text-[11px] font-normal text-fs-muted">
                        {sec.etf}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-normal text-fs-muted">
                      <span>{sec.constituentCount} {tr("家")}</span>
                      <span aria-hidden>{isOpen ? "▾" : "▸"}</span>
                    </span>
                  </button>
                  {isOpen ? (
                    <ul className="border-t border-fs-border/60 bg-fs-elevated/20 py-1">
                      {sec.industries.map((ind) => {
                        const selected = ind.code === selectedIndustry.code;
                        const hasOverride = ind.subIndustries.some((s) => s.valuation.isOverridden);
                        return (
                          <li key={ind.code}>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedIndustryCode(ind.code);
                                setActiveSector(sec.sector);
                                setHighlightedSymbol(null);
                                setFocusedSubCode(null);
                              }}
                              className={`flex w-full flex-col gap-1 px-3.5 py-2 text-left text-xs transition ${
                                selected
                                  ? "border-l-2 border-fs-accent bg-fs-accent-soft/75 font-medium text-fs-accent-text"
                                  : "text-fs-text hover:bg-fs-elevated"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="min-w-0 truncate">
                                  {locale === "en" ? ind.nameEn : tr(ind.nameZh)}
                                </span>
                                <span className="shrink-0 tabular-nums text-[11px] text-fs-muted">
                                  {ind.constituentCount}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="rounded bg-fs-bg/90 px-1.5 py-0.5 text-[10px] font-medium text-fs-muted ring-1 ring-fs-border">
                                  {tr(ind.valuation.archetype.badge)}
                                </span>
                                {hasOverride ? (
                                  <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-700">
                                    {tr("含细分差异")}
                                  </span>
                                ) : null}
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </div>
              );
            })}
          </div>
        </aside>

        {/* 右侧主详情区 */}
        <div className="flex min-w-0 flex-col gap-4">
          {/* 三级行业估值方法论主卡片 */}
          <section className="rounded-lg border border-fs-border bg-fs-bg p-4 sm:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-fs-muted">
                  <span>
                    {tr(selectedIndustry.sectorNameZh)} · {selectedIndustry.etf}
                  </span>
                  <span>/</span>
                  <span className="font-mono">{selectedIndustry.code}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ring-1 ${styleBadgeClass(selectedIndustry.style)}`}
                  >
                    {styleText(selectedIndustry.style, tr)}
                  </span>
                  <span>
                    {tr("{subCount} 个四级子行业 · {compCount} 家标普 500 成分", {
                      subCount: selectedIndustry.subIndustries.length,
                      compCount: selectedIndustry.constituentCount,
                    })}
                  </span>
                </div>
                <h2 className="mt-1.5 text-xl font-semibold tracking-tight text-fs-text">
                  {locale === "en" ? selectedIndustry.nameEn : tr(selectedIndustry.nameZh)}
                </h2>
                {locale !== "en" ? (
                  <p className="mt-0.5 text-xs text-fs-muted">{selectedIndustry.nameEn}</p>
                ) : null}
              </div>

              {canStockData ? (
                <Link
                  href={selectedIndustry.stockDataHref}
                  className="inline-flex min-h-11 w-full shrink-0 items-center justify-center rounded-md bg-fs-accent px-4 text-sm font-medium text-white shadow-xs transition hover:opacity-95 sm:min-h-10 sm:w-auto"
                >
                  {tr("在股票数据中套用「{badge}」模板跟踪 →", { badge: tr(mainArch.badge) })}
                  {stockDataLocked ? <ProBadge /> : null}
                </Link>
              ) : null}
            </div>

            {/* 核心方法对比栏 */}
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-md border border-fs-accent/30 bg-fs-accent-soft/35 p-3">
                <p className="text-[11px] font-medium text-fs-accent-text">{tr("首选估值方法")}</p>
                <p className="mt-1 text-sm font-semibold text-fs-text">{tr(mainArch.primaryMethod)}</p>
                <p className="mt-1 text-xs text-fs-muted">
                  {tr("对应跟踪模板：")}
                  <span className="font-medium text-fs-text">{tr(mainArch.templateName)}</span>
                </p>
              </div>
              <div className="rounded-md border border-fs-border bg-fs-elevated/40 p-3">
                <p className="text-[11px] font-medium text-fs-muted">{tr("辅助交叉核验")}</p>
                <p className="mt-1 text-sm font-medium text-fs-text">{tr(mainArch.secondaryMethod)}</p>
                <p className="mt-1 text-xs text-fs-muted">
                  {tr("估值原型：")}
                  <span>{tr(mainArch.name)}</span>
                </p>
              </div>
            </div>

            {/* 行业个性化提示 + 通用商业会计逻辑 + 避坑指南 */}
            <div className="mt-4 space-y-2.5 text-xs leading-6">
              {selectedIndustry.valuation.customNote ? (
                <div className="rounded-md bg-fs-elevated/70 px-3 py-2 text-fs-text">
                  <strong className="font-semibold text-fs-accent-text">{tr("行业定价要点：")}</strong>
                  {tr(selectedIndustry.valuation.customNote)}
                </div>
              ) : null}
              <p className="text-fs-muted">
                <strong className="text-fs-text">{tr("适用逻辑：")}</strong>
                {tr(mainArch.rationale)}
              </p>
              <p className="text-fs-muted">
                <strong className="text-amber-700">{tr("常见估值陷阱：")}</strong>
                {tr(mainArch.pitfalls)}
              </p>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-fs-muted">{tr("核心跟踪指标：")}</span>
                {mainArch.keyDrivers.map((driver) => (
                  <span
                    key={driver}
                    className="rounded-full border border-fs-border bg-fs-elevated/50 px-2.5 py-0.5 text-[11px] text-fs-text"
                  >
                    {tr(driver)}
                  </span>
                ))}
              </div>
            </div>
          </section>

          {/* 下属 4 级子行业与标普 500 成分公司列表 */}
          <div className="flex flex-col gap-3.5">
            {selectedIndustry.subIndustries.map(renderSubIndustryBlock)}

            {selectedIndustry.unclassifiedCompanies.length > 0 ? (
              <section className="overflow-hidden rounded-lg border border-fs-border bg-fs-bg">
                <div className="border-b border-fs-border bg-fs-elevated/45 px-3.5 py-2.5 text-xs font-medium text-fs-muted">
                  {tr("其他同行业成分股")}（{selectedIndustry.unclassifiedCompanies.length}）
                </div>
                {renderCompanyRows(selectedIndustry.unclassifiedCompanies, mainArch.snapshotMetrics)}
              </section>
            ) : null}
          </div>

          <p className="text-xs leading-6 text-fs-muted">
            {tr("注：一期公司池涵盖标普 500 成分股（按最新总市值降序），表中 3 项估值与经营快照指标随子行业估值原型自动适配，并与「股票数据」工作台共用同一套 SEC 财报与日线复权计算口径。点击「套用模板跟踪」即可一键载入该子行业全部成分股与完整 11–12 列财务估值跟踪表及历史趋势图。")}
          </p>
        </div>
      </div>
    </div>
  );
}
