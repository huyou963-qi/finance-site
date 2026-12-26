"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale } from "next-intl";
import { useLocalePathname } from "@/i18n/navigation";
import { localizeHref } from "@/i18n/locales";
import { SectorNavChart } from "@/components/equity/SectorCharts";
import { SectorStageTransmissionPanel } from "@/components/equity/SectorStageTransmissionPanel";
import { GICS_SECTOR_DEFS } from "@/lib/equity/gicsCatalog";
import {
  isMacroAssetGroupHead,
  macroAssetGroupNameZh,
  MACRO_ASSET_CLASSES,
} from "@/lib/equity/macroAssetClasses";
import {
  SECTOR_HISTORICAL_PERIODS,
  type SectorHistoricalPeriod,
} from "@/lib/equity/sectorHistoricalPeriods";
import { stageWindowReturn } from "@/lib/equity/sectorReturns";
import { STYLE_BUCKETS } from "@/lib/equity/styleBuckets";
import type {
  SectorAggregationMode,
  SectorTransmissionMode,
} from "@/lib/equity/sectorStageTransmission";
import { useTr } from "@/i18n/TextProvider";
import { identityTr, type Tr } from "@/i18n/text";

type NavPoint = { time: number; value: number };
type ApiResponse = {
  nav?: Record<string, NavPoint[]>;
  priceSource?: string | null;
  /** SPY 最后一根日线（UTC 秒），阶段窗口右边界 */
  latestSec?: number | null;
  /** 服务端按同一阶段窗口算好的大类资产收益：stageId → assetId → 收益 */
  assetStages?: Record<string, Record<string, number | null>>;
};
type PeriodSectorRow = {
  sector: string;
  nameZh: string;
  etf: string;
  absoluteReturn: number | null;
  excessVsSpy: number | null;
};
type PeriodAssetRow = {
  id: string;
  nameZh: string;
  symbol: string;
  groupNameZh: string | null;
  proxyZh: string;
  absoluteReturn: number | null;
  excessVsSpy: number | null;
};
type PeriodReturnData = {
  spyReturn: number | null;
  sectors: PeriodSectorRow[];
  assets: PeriodAssetRow[];
  availableCount: number;
  assetAvailableCount: number;
};

/** Select Sector SPDR 的共同历史从 1998-12 开始；2099 仅作为“最新可得交易日”哨兵。 */
const CHART_HISTORY_START = "1998-12-16";
const LATEST_DATE_SENTINEL = "2099-12-31";
const CHART_STYLE_GROUPS = STYLE_BUCKETS.map((bucket) => ({
  id: bucket.id,
  label: bucket.nameZh,
  rows: bucket.sectors.map((sector) => {
    const definition = GICS_SECTOR_DEFS.find((item) => item.sector === sector)!;
    return { etf: definition.etf, label: definition.nameZh };
  }),
}));
const ALL_CHART_ETFS = [
  "SPY",
  ...CHART_STYLE_GROUPS.flatMap((group) => group.rows.map((row) => row.etf)),
];
const DEFAULT_STAGE_ID = SECTOR_HISTORICAL_PERIODS.at(-1)?.id ?? null;
/** 排名表列宽：大类资产与行业共用，首列在资产行放分组名、在行业行放名次 */
const RANK_ROW_COLS = "grid-cols-[2rem_minmax(0,1fr)_4.5rem_4.5rem]";

function pct(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${value > 0 ? "+" : ""}${(value * 100).toFixed(1)}%`;
}

function valueClass(value: number | null | undefined) {
  if (value == null) return "text-fs-muted";
  return value >= 0 ? "text-emerald-400" : "text-red-400";
}

function periodEnd(period: SectorHistoricalPeriod, tr: Tr = identityTr) {
  return period.end === LATEST_DATE_SENTINEL ? tr("最新交易日") : period.end;
}

function dateStartSec(date: string) {
  return Date.parse(`${date}T00:00:00Z`) / 1000;
}

/** 阶段右边界：钉在最新可得交易日上，与服务端算大类资产时用的是同一个值。 */
function dateEndSec(date: string, latestSec: number | null) {
  const requested = Date.parse(`${date}T23:59:59Z`) / 1000;
  return Math.min(requested, latestSec ?? Date.now() / 1000);
}

function validStageId(value: string | null): string | null {
  return value && SECTOR_HISTORICAL_PERIODS.some((period) => period.id === value)
    ? value
    : null;
}

function validMode(value: string | null): SectorTransmissionMode {
  return value === "realized" ? "realized" : "asOf";
}

function validAggregation(value: string | null): SectorAggregationMode {
  return value === "capWeighted" ? "capWeighted" : "median";
}

/**
 * 从同一份完整净值序列计算阶段收益，避免为 30 张卡重复请求 30 次历史数据。
 * ETF 晚于阶段上市（XLRE 2015-10、XLC 2018-06）时首尾无法同时贴住阶段边界，
 * `stageWindowReturn` 严格返回 null，不把局部区间冒充整段阶段收益。
 */
function navReturn(
  points: NavPoint[] | undefined,
  period: SectorHistoricalPeriod,
  latestSec: number | null,
) {
  return stageWindowReturn(
    points,
    dateStartSec(period.start),
    dateEndSec(period.end, latestSec),
  );
}

function derivePeriodData(
  payload: ApiResponse | null,
  period: SectorHistoricalPeriod,
): PeriodReturnData {
  const nav = payload?.nav;
  const latestSec = payload?.latestSec ?? null;
  const spyReturn = navReturn(nav?.SPY, period, latestSec);
  const assetRow = payload?.assetStages?.[period.id];
  const assets: PeriodAssetRow[] = MACRO_ASSET_CLASSES.map((asset, index) => {
    const absoluteReturn = assetRow?.[asset.id] ?? null;
    return {
      id: asset.id,
      nameZh: asset.nameZh,
      symbol: asset.symbol,
      groupNameZh: isMacroAssetGroupHead(index) ? macroAssetGroupNameZh(asset.group) : null,
      proxyZh: asset.proxyZh,
      absoluteReturn,
      excessVsSpy:
        absoluteReturn != null && spyReturn != null ? absoluteReturn - spyReturn : null,
    };
  });
  const sectors = GICS_SECTOR_DEFS.map((definition) => {
    const absoluteReturn = navReturn(nav?.[definition.etf], period, latestSec);
    return {
      sector: definition.sector,
      nameZh: definition.nameZh,
      etf: definition.etf,
      absoluteReturn,
      excessVsSpy:
        absoluteReturn != null && spyReturn != null ? absoluteReturn - spyReturn : null,
    };
  }).sort((left, right) => {
    if (left.excessVsSpy == null && right.excessVsSpy == null) return left.etf.localeCompare(right.etf);
    if (left.excessVsSpy == null) return 1;
    if (right.excessVsSpy == null) return -1;
    return right.excessVsSpy - left.excessVsSpy;
  });
  return {
    spyReturn,
    sectors,
    assets,
    availableCount: sectors.filter((row) => row.absoluteReturn != null).length,
    assetAvailableCount: assets.filter((row) => row.absoluteReturn != null).length,
  };
}

/** 草图布局：上方可选行业主图，下方为横向滚动的细颗粒历史阶段研究卡。 */
export function HistoricalSectorRotation() {
  const tr = useTr();
  const locale = useLocale();
  const router = useRouter();
  const pathname = useLocalePathname();
  const searchParams = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    validStageId(searchParams.get("stage")) ?? DEFAULT_STAGE_ID,
  );
  const [transmissionMode, setTransmissionMode] = useState<SectorTransmissionMode>(() =>
    validMode(searchParams.get("mode")),
  );
  const [aggregation, setAggregation] = useState<SectorAggregationMode>(() =>
    validAggregation(searchParams.get("aggregation")),
  );
  const [selectedSectorSlug, setSelectedSectorSlug] = useState<string | null>(() =>
    searchParams.get("sector"),
  );
  const [chartData, setChartData] = useState<ApiResponse | null>(null);
  const [chartLoading, setChartLoading] = useState(true);
  const [chartError, setChartError] = useState<string | null>(null);
  const [selectedEtfs, setSelectedEtfs] = useState<string[]>(ALL_CHART_ETFS);
  const period = selectedId
    ? SECTOR_HISTORICAL_PERIODS.find((item) => item.id === selectedId) ?? null
    : null;

  useEffect(() => {
    setSelectedId(validStageId(searchParams.get("stage")) ?? DEFAULT_STAGE_ID);
    setTransmissionMode(validMode(searchParams.get("mode")));
    setAggregation(validAggregation(searchParams.get("aggregation")));
    setSelectedSectorSlug(searchParams.get("sector"));
  }, [searchParams]);

  const replaceResearchParams = useCallback(
    (next: {
      stage?: string | null;
      sector?: string | null;
      mode?: SectorTransmissionMode | null;
      aggregation?: SectorAggregationMode | null;
    }) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(next)) {
        if (value == null || value === "") params.delete(key);
        else params.set(key, value);
      }
      const query = params.toString();
      const target = localizeHref(query ? `${pathname}?${query}` : pathname, locale);
      router.replace(target, { scroll: false });
    },
    [locale, pathname, router, searchParams],
  );

  const selectStage = useCallback(
    (stageId: string) => {
      setSelectedId(stageId);
      replaceResearchParams({ stage: stageId, mode: transmissionMode, aggregation });
    },
    [aggregation, replaceResearchParams, transmissionMode],
  );

  const clearStage = useCallback(() => {
    setSelectedId(DEFAULT_STAGE_ID);
    setSelectedSectorSlug(null);
    setTransmissionMode("asOf");
    setAggregation("median");
    replaceResearchParams({ stage: DEFAULT_STAGE_ID, sector: null, mode: null, aggregation: null });
  }, [replaceResearchParams]);

  const changeMode = useCallback(
    (mode: SectorTransmissionMode) => {
      setTransmissionMode(mode);
      replaceResearchParams({ mode, stage: selectedId });
    },
    [replaceResearchParams, selectedId],
  );

  const changeAggregation = useCallback(
    (nextAggregation: SectorAggregationMode) => {
      setAggregation(nextAggregation);
      replaceResearchParams({ aggregation: nextAggregation, stage: selectedId });
    },
    [replaceResearchParams, selectedId],
  );

  const changeSector = useCallback(
    (slug: string, etf: string) => {
      setSelectedSectorSlug(slug);
      setSelectedEtfs((previous) => [...new Set([...previous, "SPY", etf])]);
      replaceResearchParams({
        sector: slug,
        stage: selectedId,
        mode: transmissionMode,
        aggregation,
      });
    },
    [aggregation, replaceResearchParams, selectedId, transmissionMode],
  );

  useEffect(() => {
    let cancelled = false;
    setChartLoading(true);
    setChartError(null);
    fetch(
      `/api/equity/sector-returns?from=${CHART_HISTORY_START}&to=${LATEST_DATE_SENTINEL}&nav=1&assets=1`,
      { cache: "no-store" },
    )
      .then(async (response) => {
        if (response.ok) return response.json();
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error || tr("历史行情加载失败"));
      })
      .then((payload: ApiResponse) => {
        if (!cancelled) setChartData(payload);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setChartData(null);
        setChartError(error instanceof Error ? error.message : tr("历史行情加载失败"));
      })
      .finally(() => {
        if (!cancelled) setChartLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tr]);

  const chartRows = useMemo(
    () => [
      { etf: "SPY", label: tr("标普 500") },
      ...CHART_STYLE_GROUPS.flatMap((group) => group.rows),
    ],
    [tr],
  );

  const chartSeries = useMemo(() => {
    if (!chartData?.nav) return [];
    return chartRows
      .filter((row) => selectedEtfs.includes(row.etf))
      .map((row) => ({
        name: `${row.label} · ${row.etf}`,
        data: chartData.nav?.[row.etf] ?? [],
      }))
      .filter((row) => row.data.length > 1);
  }, [chartData, chartRows, selectedEtfs]);

  const latestChartDate = useMemo(() => {
    const lastPoint = chartData?.nav?.SPY?.at(-1);
    return lastPoint ? new Date(lastPoint.time * 1000).toISOString().slice(0, 10) : null;
  }, [chartData?.nav]);

  const periodData = useMemo(
    () =>
      Object.fromEntries(
        SECTOR_HISTORICAL_PERIODS.map((item) => [
          item.id,
          derivePeriodData(chartData, item),
        ]),
      ) as Record<string, PeriodReturnData>,
    [chartData],
  );

  const toggleEtf = (etf: string) => {
    setSelectedEtfs((previous) =>
      previous.includes(etf)
        ? previous.length > 1
          ? previous.filter((item) => item !== etf)
          : previous
        : [...previous, etf],
    );
  };

  return (
    <section className="overflow-hidden rounded-xl border border-fs-border bg-fs-elevated/20 xl:min-h-0 xl:flex-1">
      <div className="grid xl:h-full xl:min-h-0 xl:grid-cols-[18rem_minmax(0,1fr)]">
        <aside className="flex min-h-0 flex-col border-b border-fs-border bg-fs-bg/25 xl:h-full xl:border-b-0 xl:border-r">
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {SECTOR_HISTORICAL_PERIODS.slice().reverse().map((item) => {
              const stageNumber = SECTOR_HISTORICAL_PERIODS.findIndex((entry) => entry.id === item.id) + 1;
              const active = item.id === selectedId;
              return (
                <button key={item.id} type="button" onClick={() => selectStage(item.id)} aria-pressed={active} className={`w-full border-b border-fs-border px-2.5 py-2.5 text-left transition last:border-b-0 ${active ? "bg-fs-accent-soft text-fs-accent-text" : "text-fs-muted hover:bg-fs-elevated/60 hover:text-fs-text"}`}>
                  <span className="block text-[11px] font-semibold">{tr("阶段")} {String(stageNumber).padStart(2, "0")} · {item.start} → {periodEnd(item, tr)}</span>
                  <span className="mt-1 block text-xs font-semibold leading-5">{tr(item.label)}</span>
                </button>
              );
            })}
          </div>
        </aside>

        <div className="flex min-w-0 flex-col xl:min-h-0 xl:overflow-y-auto">
        {period ? (() => {
          const data = periodData[period.id];
          return (
            <div className="min-w-0 p-3 sm:p-4">
              <div className="grid items-stretch gap-3 xl:grid-cols-[minmax(0,1.05fr)_minmax(24rem,0.95fr)]">
                <article className="h-full rounded-lg bg-fs-bg/45 p-3 sm:p-4">
                  <div className="border-l-2 border-fs-accent/60 pl-3">
                    <p className="text-base font-bold text-fs-text">{tr("宏观主线")}</p>
                    <p className="mt-1 text-sm leading-6 text-fs-text">{tr(period.macro)}</p>
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-x-5 gap-y-3 rounded-lg border border-fs-border bg-fs-elevated/30 p-3 text-xs">
                    <div><dt className="text-fs-muted">{tr("增长")}</dt><dd className="mt-1 font-medium text-fs-text">{tr(period.regime.growth)}</dd></div>
                    <div><dt className="text-fs-muted">{tr("通胀")}</dt><dd className="mt-1 font-medium text-fs-text">{tr(period.regime.inflation)}</dd></div>
                    <div><dt className="text-fs-muted">{tr("政策")}</dt><dd className="mt-1 font-medium text-fs-text">{tr(period.regime.policy)}</dd></div>
                    <div><dt className="text-fs-muted">{tr("信用")}</dt><dd className="mt-1 font-medium text-fs-text">{tr(period.regime.credit)}</dd></div>
                  </dl>
                  <div className="mt-4">
                    <h3 className="text-xs font-medium text-fs-text">{tr("关键事件与影响")}</h3>
                    <ol className="mt-2 space-y-2.5">
                      {period.events.map((event) => <li key={`${event.date}-${event.title}`} className="grid grid-cols-[5.5rem_1fr] gap-2 text-xs leading-5"><span className="tabular-nums text-fs-muted">{event.date}</span><span className="text-fs-text"><strong className="font-medium">{tr(event.title)}</strong><span className="text-fs-muted"> · {tr(event.impact)}</span></span></li>)}
                    </ol>
                  </div>
                  <div className="mt-4 rounded-lg border border-fs-border bg-fs-elevated/25 p-3">
                    <p className="text-[11px] font-bold text-fs-text">{tr("行业传导机制：为什么会强 / 弱")}</p>
                    <p className="mt-1 text-xs leading-5 text-fs-text">{tr(period.mechanism)}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-1"><span className="mr-1 text-[10px] text-fs-muted">{tr("理论受益")}</span>{period.expectedLeaders.map((leader) => <span key={leader} className="rounded bg-fs-accent-soft px-1.5 py-0.5 text-[10px] text-fs-accent-text">{tr(leader)}</span>)}</div>
                  </div>
                  {period.caveat ? <p className="mt-2 text-[10px] leading-4 text-amber-800">{tr("注：")}{tr(period.caveat)}</p> : null}
                </article>

                <article className="flex h-full flex-col rounded-lg bg-fs-bg/45 p-3">
                  <div className="overflow-hidden rounded-lg border border-fs-border">
                    <div className={`grid ${RANK_ROW_COLS} items-center bg-fs-elevated/65 px-2.5 py-2 text-[10px] text-fs-muted`}><span>{tr("排名")}</span><span>{tr("大类资产 / 行业指数")}</span><span className="text-right">{tr("收益")}</span><span className="text-right">{tr("超额")}</span></div>
                    <p className="border-t border-fs-border/70 bg-fs-bg/30 px-2.5 py-1 text-[10px] text-fs-muted">{tr("大类资产 · 阶段一阶影响先落在利率、信用、实物与汇率上")}</p>
                    <ol>{data.assets.map((row) => <li key={row.id} title={`${tr(row.nameZh)} · ${tr(row.proxyZh)}`} className={`grid ${RANK_ROW_COLS} items-center border-t border-fs-border/55 px-2.5 py-1.5 text-xs`}><span className="truncate text-[9px] text-fs-muted">{tr(row.groupNameZh ?? "")}</span><span className="truncate text-fs-text">{tr(row.nameZh)} <span className="text-fs-muted">{row.symbol}</span></span><span className={`text-right tabular-nums ${valueClass(row.absoluteReturn)}`}>{pct(row.absoluteReturn)}</span><span className={`text-right tabular-nums ${valueClass(row.excessVsSpy)}`}>{pct(row.excessVsSpy)}</span></li>)}</ol>
                    <p className="border-t border-fs-border/70 bg-fs-bg/30 px-2.5 py-1 text-[10px] text-fs-muted">{tr("美股 · 基准与 11 个行业")}</p>
                    <div className={`grid ${RANK_ROW_COLS} items-center border-t border-fs-border/70 px-2.5 py-2 text-xs`}><span className="text-fs-muted">—</span><span className="text-fs-text">{tr("标普 500")} <span className="text-fs-muted">SPY</span></span><span className={`text-right font-medium tabular-nums ${valueClass(data.spyReturn)}`}>{pct(data.spyReturn)}</span><span className="text-right text-fs-muted">{tr("基准")}</span></div>
                    <ol>{data.sectors.map((row, rank) => <li key={row.sector} className={`grid ${RANK_ROW_COLS} items-center border-t border-fs-border/55 px-2.5 py-1.5 text-xs`}><span className="tabular-nums text-fs-muted">{row.absoluteReturn == null ? "—" : rank + 1}</span><span className="truncate text-fs-text">{tr(row.nameZh)} <span className="text-fs-muted">{row.etf}</span></span><span className={`text-right tabular-nums ${valueClass(row.absoluteReturn)}`}>{pct(row.absoluteReturn)}</span><span className={`text-right tabular-nums ${valueClass(row.excessVsSpy)}`}>{pct(row.excessVsSpy)}</span></li>)}</ol>
                    <p className="border-t border-fs-border/70 px-2.5 py-1.5 text-[10px] text-fs-muted">{tr("可比样本 行业")} {data.availableCount}{tr("/11 · 大类资产")} {data.assetAvailableCount}/{MACRO_ASSET_CLASSES.length} {tr("· “—”表示该代理在此阶段尚未存在或首尾未贴住阶段边界")}</p>
                  </div>
                </article>
              </div>
            </div>
          );
        })() : null}

      <details className="order-2 border-b border-fs-border bg-fs-bg/20">
        <summary className="cursor-pointer px-4 py-2.5 text-xs font-medium text-fs-text sm:px-5">{tr("查看完整历史行情轨迹与行业 ETF 对比")}</summary>
      <div className="border-t border-fs-border px-3 py-3 sm:px-5">
        <div className="mb-3 flex min-h-7 flex-wrap items-center gap-x-3 gap-y-2" aria-label={tr("主图行业选择")}>
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-medium text-fs-muted">{tr("基准")}</span>
            {(() => {
              const active = selectedEtfs.includes("SPY");
              return <button type="button" onClick={() => toggleEtf("SPY")} className={`rounded px-2 py-1 text-xs font-medium transition ${active ? "bg-fs-accent-soft text-fs-accent-text ring-1 ring-fs-accent/30" : "bg-fs-elevated/50 text-fs-muted hover:text-fs-text"}`} aria-pressed={active}>SPY</button>;
            })()}
          </div>
          {CHART_STYLE_GROUPS.map((group) => <div key={group.id} className="flex items-center gap-1.5 border-l border-fs-border pl-3"><span className="text-[10px] font-medium text-fs-muted">{tr(group.label)}</span>{group.rows.map((row) => { const active = selectedEtfs.includes(row.etf); return <button key={row.etf} type="button" onClick={() => toggleEtf(row.etf)} className={`rounded px-2 py-1 text-xs font-medium transition ${active ? "bg-fs-accent-soft text-fs-accent-text ring-1 ring-fs-accent/30" : "bg-fs-elevated/50 text-fs-muted hover:text-fs-text"}`} aria-pressed={active} title={`${row.label} ${row.etf}`}>{row.etf}</button>; })}</div>)}
          <span className="ml-auto text-[10px] text-fs-muted">{tr("数据源：")}{chartData?.priceSource ?? tr("前复权 ETF 日线")}</span>
        </div>
        {chartLoading ? (
          <div className="flex h-[336px] items-center justify-center text-sm text-fs-muted">{tr("正在加载完整历史行情…")}</div>
        ) : chartSeries.length ? (
          <SectorNavChart
            series={chartSeries}
            height={336}
            showDataZoom
            zoomWindow={
              period
                ? {
                    start: period.start,
                    end:
                      period.end === LATEST_DATE_SENTINEL
                        ? latestChartDate ?? new Date().toISOString().slice(0, 10)
                        : period.end,
                  }
                : null
            }
          />
        ) : (
          <div className="flex h-[336px] flex-col items-center justify-center gap-1 text-sm text-fs-muted">
            <span>{chartError ?? tr("暂无可绘制的 ETF 时间序列。")}</span>
            <span className="text-xs">{tr("请确认数据库已回填 SPY 与 Sector SPDR 的历史日线。")}</span>
          </div>
        )}
      </div>
      </details>

      <div className="order-1 border-b border-fs-border bg-fs-elevated/15">
        <SectorStageTransmissionPanel
          stageId={selectedId}
          mode={transmissionMode}
          aggregation={aggregation}
          selectedSectorSlug={selectedSectorSlug}
          onModeChange={changeMode}
          onAggregationChange={changeAggregation}
          onSectorChange={changeSector}
          onClearStage={clearStage}
        />
      </div>

      <footer className="order-3 border-t border-fs-border px-4 py-2 text-[11px] leading-4 text-fs-muted sm:px-5">{tr("口径：SPY、Sector SPDR ETF 与大类资产代理均取前复权日线（含分红的总收益），按阶段内首尾可得交易日计算总收益；超额 = 该行 收益 − SPY 收益。首尾样本必须贴住阶段边界（容差 15 天且不超过窗口的 20%），否则记为不可比，不用局部区间冒充整段阶段。大类资产的债券与 TIPS 用回溯更长的指数基金净值代理（TLT/LQD/HYG 等 ETF 2002–2007 才上市，会整段缺失前若干阶段），黄金、原油自 2000-08 起。阶段依据 NBER 周期、FOMC 政策、信用事件与市场主线转折划分，不按事后赢家反推边界，也不把序列存在前的缺失期补造成历史结论。")}</footer>
        </div>
      </div>
    </section>
  );
}
