"use client";

/**
 * 因子研究页（Phase 4 WS5）：/equity/factor-research。
 * 多因子选择 → IC/IR 汇总表 + 累计 IC 曲线 + 聚焦因子的五分层柱/分 regime IC/中性化对照
 * + 因子相关热力图。不用 useSearchParams（Phase 2 陷阱 1）：入口参数从 window.location 读。
 */

import { Link } from "@/i18n/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FACTOR_DEFS,
  type FactorCategory,
} from "@/lib/quant/factorRegistry";
import {
  CumulativeICChart,
  QuantileBarChart,
  type CumulativeICSeries,
} from "@/components/equity/FactorResearchCharts";
import {
  REGIME_COLOR,
  REGIME_LABEL,
  REGIME_ORDER,
  divergingColor,
  onColorInk,
  type RegimeKey,
} from "@/components/equity/regimeVisuals";
import {
  icTStatToPValue,
  multipleTestingCorrection,
  type MultipleTestingResult,
} from "@/lib/quant/robustness";
import { useTr } from "@/i18n/TextProvider";

const CATEGORY_LABELS: Record<FactorCategory, string> = {
  valuation: "估值",
  quality: "质量",
  growth: "成长",
  momentum: "动量",
  volatility: "波动",
  liquidity: "量价",
  size: "规模",
  funding: "资金面",
};
const CATEGORY_ORDER: FactorCategory[] = [
  "valuation",
  "quality",
  "growth",
  "momentum",
  "volatility",
  "liquidity",
  "size",
  "funding",
];

type ICSummary = {
  n: number;
  meanIC: number;
  stdIC: number;
  ir: number;
  irAnnualized: number;
  tStat: number;
  hitRate: number;
};
type LayeringSummary = {
  quantiles: number;
  meanGroupReturns: (number | null)[];
  // 以下为复利口径字段；sessionStorage 里可能存着旧版报告，故可选
  geomGroupReturns?: (number | null)[];
  groupNav?: (number | null)[];
  groupVol?: (number | null)[];
  meanSpread: number;
  spreadN: number;
  spreadIR: number;
};
type ICDecayPoint = {
  horizon: number;
  meanIC: number;
  ir: number;
  hitRate: number;
  n: number;
};
type FactorResult = {
  factorKey: string;
  nameZh: string;
  nameEn: string;
  category: string;
  higherIsBetter: boolean;
  quantiles: number;
  periods: { date: string; ic: number | null; n: number }[];
  cumulativeIC: number[];
  icSummary: ICSummary;
  layering: LayeringSummary;
  neutralizedIcSummary: ICSummary;
  icDecay?: ICDecayPoint[];
  icByRegime: Record<RegimeKey, ICSummary>;
};
type Report = {
  start: string;
  end: string;
  gridDates: string[];
  symbolCount: number;
  factors: FactorResult[];
  correlation: { factorKeys: string[]; matrix: (number | null)[][] };
  regimeByDate: Record<string, RegimeKey>;
  regimeAvailable: boolean;
};

const SESSION_KEY = "equityFactorResearchState.v1";

function pct(v: number | null | undefined, d = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${(v * 100).toFixed(d)}%`;
}
function signPct(v: number | null | undefined, d = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${(v * 100).toFixed(d)}%`;
}
function num(v: number | null | undefined, d = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toFixed(d);
}
function icClass(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "text-fs-muted";
  if (v > 0.005) return "text-emerald-400";
  if (v < -0.005) return "text-red-400";
  return "text-fs-muted";
}

export function EquityFactorResearchClient() {
  const tr = useTr();
  const [selected, setSelected] = useState<Set<string>>(new Set(["mom12_1", "earningsYield"]));
  const [focused, setFocused] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [restored, setRestored] = useState(false);

  /**
   * 多重检验校正：同时研究 m 个因子相当于做了 m 次显著性检验，单看每个 t 值会高估显著性。
   * 由各因子 IC 的 tStat → 双尾 p 值 → Benjamini-Hochberg(FDR)/Bonferroni 校正（α=0.05）。
   * m 越大、单个因子越难通过——这是把「因子挖掘」纳入选择性过拟合防护的一环。
   */
  const mtcByFactor = useMemo(() => {
    const map = new Map<string, MultipleTestingResult>();
    if (!report) return map;
    const items = report.factors.map((f) => ({
      label: f.factorKey,
      pValue: icTStatToPValue(f.icSummary.tStat, f.icSummary.n),
    }));
    for (const r of multipleTestingCorrection(items, 0.05)) map.set(r.label, r);
    return map;
  }, [report]);

  // 还原：入口参数（?factors=a,b）优先，其次 sessionStorage
  useEffect(() => {
    try {
      const qs = new URLSearchParams(window.location.search);
      const fromUrl = qs.get("factors");
      if (fromUrl) {
        const keys = fromUrl.split(",").map((s) => s.trim()).filter(Boolean);
        if (keys.length) setSelected(new Set(keys));
      } else {
        const raw = sessionStorage.getItem(SESSION_KEY);
        if (raw) {
          const saved = JSON.parse(raw) as { selected?: string[]; report?: Report; focused?: string };
          if (saved.selected?.length) setSelected(new Set(saved.selected));
          if (saved.report) setReport(saved.report);
          if (saved.focused) setFocused(saved.focused);
        }
      }
    } catch {
      /* ignore */
    }
    setRestored(true);
  }, []);

  // 持久化（restored 后才写，避免覆盖竞态——Phase 2 陷阱 2）
  useEffect(() => {
    if (!restored) return;
    try {
      sessionStorage.setItem(
        SESSION_KEY,
        JSON.stringify({ selected: [...selected], report, focused }),
      );
    } catch {
      /* ignore */
    }
  }, [restored, selected, report, focused]);

  const toggle = useCallback((key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else if (next.size < 8) next.add(key);
      return next;
    });
  }, []);

  const run = useCallback(async () => {
    if (selected.size === 0) {
      setError(tr("请至少选择一个因子"));
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/equity/factor-research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ factorKeys: [...selected] }),
      });
      const json = (await res.json()) as { error?: string; code?: string } & Report;
      if (!res.ok) {
        const msg = json?.error ?? tr("请求失败");
        throw new Error(
          json?.code === "NEEDS_PRO" ? tr("{msg}（前往 /pricing）", { msg }) : msg,
        );
      }
      const rep = json as Report;
      setReport(rep);
      setFocused(rep.factors[0]?.factorKey ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("请求失败"));
    } finally {
      setLoading(false);
    }
  }, [selected, tr]);

  const cumSeries: CumulativeICSeries[] = useMemo(() => {
    if (!report) return [];
    return report.factors.map((f) => ({
      name: f.nameZh,
      dates: report.gridDates.slice(0, f.cumulativeIC.length),
      cumIC: f.cumulativeIC,
    }));
  }, [report]);

  const focusedFactor = useMemo(
    () => report?.factors.find((f) => f.factorKey === focused) ?? report?.factors[0] ?? null,
    [report, focused],
  );

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6">
      <header className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-lg font-semibold text-fs-text">{tr("因子研究")}</h1>
        <p className="text-sm text-fs-muted">{tr("月频截面 IC/IR、五分层、行业中性化对照与因子相关性（前向收益 = 次调仓期总收益）")}</p>
        <Link
          href="/quant/screener"
          className="ml-auto text-sm text-fs-accent-text hover:underline"
        >{tr("← 选股器")}</Link>
      </header>

      {/* 因子选择 */}
      <section className="mb-4 rounded-lg border border-fs-border p-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-sm font-medium text-fs-text">{tr("选择因子（最多 8）")}</span>
          <span className="text-xs text-fs-muted">{tr("已选")} {selected.size}</span>
        </div>
        <div className="space-y-2">
          {CATEGORY_ORDER.map((cat) => {
            const defs = FACTOR_DEFS.filter((d) => d.category === cat);
            if (!defs.length) return null;
            return (
              <div key={cat} className="flex flex-wrap items-center gap-1.5">
                <span className="w-10 shrink-0 text-xs text-fs-muted">{tr(CATEGORY_LABELS[cat])}</span>
                {defs.map((d) => {
                  const on = selected.has(d.key);
                  return (
                    <button
                      key={d.key}
                      type="button"
                      onClick={() => toggle(d.key)}
                      title={tr("{nameEn}｜{v1}｜{startYear} 起", { nameEn: d.nameEn, v1: d.higherIsBetter ? tr("越大越好") : tr("越小越好"), startYear: d.startYear })}
                      className={`rounded-md px-2 py-0.5 text-xs ring-1 transition ${
                        on
                          ? "bg-fs-accent-soft text-fs-accent-text ring-fs-accent/30"
                          : "text-fs-muted ring-fs-border hover:text-fs-text"
                      }`}
                    >
                      {tr(d.nameZh)}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            onClick={run}
            disabled={loading || selected.size === 0}
            className="rounded-md bg-fs-accent-soft px-4 py-1.5 text-sm font-medium text-fs-accent-text ring-1 ring-fs-accent/25 hover:opacity-90 disabled:opacity-50"
          >
            {loading ? tr("计算中…") : tr("运行研究")}
          </button>
          {error ? <span className="text-sm text-red-400">{error}</span> : null}
          {loading ? (
            <span className="text-xs text-fs-muted">{tr("首次全历史约 10–20 秒，请稍候…")}</span>
          ) : null}
        </div>
      </section>

      {report ? (
        <>
          <p className="mb-3 text-xs text-fs-muted">{tr("区间")}{" "}{report.start} → {report.end}{tr("｜价格宇宙")} {report.symbolCount}{" "}{tr("只｜")}{report.regimeAvailable ? tr("已接入 regime") : tr("regime 未构建（分 regime 表为空，运行 quant:build-regime）")}
          </p>

          {/* IC/IR 汇总表 */}
          <section className="mb-5 overflow-x-auto rounded-lg border border-fs-border">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="bg-fs-elevated text-xs text-fs-muted">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">{tr("因子")}</th>
                  <th className="px-3 py-2 text-right font-medium">{tr("均值 IC")}</th>
                  <th className="px-3 py-2 text-right font-medium">{tr("年化 IR")}</th>
                  <th className="px-3 py-2 text-right font-medium">{tr("t 值")}</th>
                  <th className="px-3 py-2 text-center font-medium" title={tr("多重检验校正（同时看 {length} 个因子，α=0.05）：BH=Benjamini-Hochberg(FDR)，Bonf=Bonferroni", { length: report.factors.length })}>{tr("多重检验后")}</th>
                  <th className="px-3 py-2 text-right font-medium">IC&gt;0 胜率</th>
                  <th className="px-3 py-2 text-right font-medium">{tr("行业中性 IC")}</th>
                  <th className="px-3 py-2 text-right font-medium">{tr("分层价差")}</th>
                  <th className="px-3 py-2 text-right font-medium">{tr("期数")}</th>
                </tr>
              </thead>
              <tbody>
                {report.factors.map((f) => (
                  <tr
                    key={f.factorKey}
                    onClick={() => setFocused(f.factorKey)}
                    className={`cursor-pointer border-t border-fs-border hover:bg-fs-elevated/50 ${
                      focused === f.factorKey ? "bg-fs-accent-soft/20" : ""
                    }`}
                  >
                    <td className="px-3 py-2 text-fs-text">
                      {tr(f.nameZh)}
                      <span className="ml-1 text-xs text-fs-muted">
                        {f.higherIsBetter ? "↑" : "↓"}
                      </span>
                    </td>
                    <td className={`px-3 py-2 text-right tabular-nums ${icClass(f.icSummary.meanIC)}`}>
                      {num(f.icSummary.meanIC, 4)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-fs-text">
                      {num(f.icSummary.irAnnualized)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-fs-text">
                      {num(f.icSummary.tStat)}
                    </td>
                    <td className="px-3 py-2 text-center">
                      {(() => {
                        const r = mtcByFactor.get(f.factorKey);
                        if (!r) return <span className="text-fs-muted">—</span>;
                        const title = tr("原始 p={v0}｜BH={v1}｜Bonferroni={v2}", { v0: r.pValue.toExponential(2), v1: r.bh.toExponential(2), v2: r.bonferroni.toExponential(2) });
                        if (r.bhSignificant) {
                          return (
                            <span
                              className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                                r.bonferroniSignificant
                                  ? "bg-emerald-500/15 text-emerald-400"
                                  : "bg-fs-accent-soft text-fs-accent-text"
                              }`}
                              title={tr(title)}
                            >
                              {r.bonferroniSignificant ? tr("显著✓") : tr("BH 显著")}
                            </span>
                          );
                        }
                        return (
                          <span className="rounded px-1.5 py-0.5 text-xs text-fs-muted" title={tr(title)}>{tr("不显著")}</span>
                        );
                      })()}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-fs-text">
                      {pct(f.icSummary.hitRate, 1)}
                    </td>
                    <td className={`px-3 py-2 text-right tabular-nums ${icClass(f.neutralizedIcSummary.meanIC)}`}>
                      {num(f.neutralizedIcSummary.meanIC, 4)}
                    </td>
                    <td className={`px-3 py-2 text-right tabular-nums ${icClass(f.layering.meanSpread)}`}>
                      {signPct(f.layering.meanSpread)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-fs-muted">
                      {f.icSummary.n}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="border-t border-fs-border px-3 py-2 text-xs text-fs-muted">{tr("IC = 因子 zscore 与次期收益的 Spearman 秩相关；行业中性 IC 用 sectorZscore（行业内标准化）。 两者差值 = 行业暴露对因子有效性的贡献。点击行切换下方聚焦因子。")}</p>
          </section>

          {/* 累计 IC 曲线 */}
          <section className="mb-5 rounded-lg border border-fs-border p-4">
            <h2 className="mb-2 text-sm font-medium text-fs-text">{tr("累计 IC 曲线")}</h2>
            <CumulativeICChart series={cumSeries} />
          </section>

          {/* 聚焦因子：分层 + 分 regime */}
          {focusedFactor ? (
            <section className="mb-5 grid gap-4 md:grid-cols-2">
              <div className="rounded-lg border border-fs-border p-4">
                <h2 className="mb-2 text-sm font-medium text-fs-text">
                  {tr(focusedFactor.nameZh)}：{focusedFactor.quantiles}{" "}{tr("分位组次期收益")}</h2>
                <QuantileBarChart
                  groupReturns={focusedFactor.layering.meanGroupReturns}
                  quantiles={focusedFactor.quantiles}
                />
                {focusedFactor.layering.geomGroupReturns ? (
                  <table className="mt-2 w-full text-xs">
                    <thead className="text-fs-muted">
                      <tr>
                        <th className="py-1 text-left font-medium">{tr("组")}</th>
                        <th className="py-1 text-right font-medium">{tr("算术月均")}</th>
                        <th
                          className="py-1 text-right font-medium"
                          title={tr("(∏(1+r))^(1/n)−1，含波动拖累，这才是实际能拿到的复利收益")}
                        >{tr("几何月均")}</th>
                        <th className="py-1 text-right font-medium">{tr("累计净值")}</th>
                        <th className="py-1 text-right font-medium">{tr("年化波动")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {focusedFactor.layering.meanGroupReturns.map((ar, g) => (
                        <tr key={g} className="border-t border-fs-border">
                          <td className="py-1 text-fs-muted">Q{g + 1}</td>
                          <td className="py-1 text-right tabular-nums text-fs-muted">
                            {signPct(ar)}
                          </td>
                          <td
                            className={`py-1 text-right tabular-nums ${icClass(
                              focusedFactor.layering.geomGroupReturns?.[g],
                            )}`}
                          >
                            {signPct(focusedFactor.layering.geomGroupReturns?.[g])}
                          </td>
                          <td className="py-1 text-right tabular-nums text-fs-text">
                            {num(focusedFactor.layering.groupNav?.[g], 2)}×
                          </td>
                          <td className="py-1 text-right tabular-nums text-fs-muted">
                            {pct(focusedFactor.layering.groupVol?.[g], 1)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
                <p className="mt-1 text-xs text-fs-muted">
                  Q{focusedFactor.quantiles}{tr("−Q1 价差")}{" "}
                  <span className={icClass(focusedFactor.layering.meanSpread)}>
                    {signPct(focusedFactor.layering.meanSpread)}
                  </span>{tr("（价差 IR")}{" "}{num(focusedFactor.layering.spreadIR)}{tr("）。价差符号与均值 IC 一致 = 单调有效。")}<br />{tr("柱图与「算术月均」不含波动拖累，会系统性高估高波动组；判断哪组真的更赚钱看")}<span className="text-fs-text">{tr("几何月均 / 累计净值")}</span>。
                </p>
              </div>
              <div className="rounded-lg border border-fs-border p-4">
                <h2 className="mb-2 text-sm font-medium text-fs-text">
                  {tr(focusedFactor.nameZh)}{tr("：分 regime 的均值 IC")}</h2>
                {report.regimeAvailable ? (
                  <table className="w-full text-sm">
                    <thead className="text-xs text-fs-muted">
                      <tr>
                        <th className="py-1 text-left font-medium">regime</th>
                        <th className="py-1 text-right font-medium">{tr("均值 IC")}</th>
                        <th className="py-1 text-right font-medium">{tr("期数")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {REGIME_ORDER.map((rk) => {
                        const s = focusedFactor.icByRegime[rk];
                        return (
                          <tr key={rk} className="border-t border-fs-border">
                            <td className="py-1.5">
                              <span
                                className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm align-middle"
                                style={{ background: REGIME_COLOR[rk] }}
                              />
                              <span className="align-middle text-fs-text">{tr(REGIME_LABEL[rk])}</span>
                            </td>
                            <td className={`py-1.5 text-right tabular-nums ${icClass(s.meanIC)}`}>
                              {num(s.meanIC, 4)}
                            </td>
                            <td className="py-1.5 text-right tabular-nums text-fs-muted">{s.n}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <p className="text-sm text-fs-muted">{tr("regime 未构建，运行 quant:build-regime 后可见。")}</p>
                )}
              </div>

              {focusedFactor.icDecay?.length ? (
                <div className="rounded-lg border border-fs-border p-4 md:col-span-2">
                  <h2 className="mb-2 text-sm font-medium text-fs-text">
                    {tr(focusedFactor.nameZh)}{tr("：IC 衰减曲线（信号能撑多久）")}</h2>
                  <table className="w-full text-sm">
                    <thead className="text-xs text-fs-muted">
                      <tr>
                        <th className="py-1 text-left font-medium">{tr("前瞻期")}</th>
                        <th className="py-1 text-right font-medium">{tr("均值 IC")}</th>
                        <th className="py-1 text-right font-medium">{tr("相对 1 月")}</th>
                        <th className="py-1 text-right font-medium">{tr("每期 IR")}</th>
                        <th className="py-1 text-right font-medium">IC&gt;0 胜率</th>
                        <th className="py-1 text-right font-medium">{tr("期数")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {focusedFactor.icDecay.map((d) => {
                        const base = focusedFactor.icDecay?.[0]?.meanIC ?? 0;
                        const ratio = base !== 0 ? d.meanIC / base : null;
                        return (
                          <tr key={d.horizon} className="border-t border-fs-border">
                            <td className="py-1.5 text-fs-text">{d.horizon} {tr("月")}</td>
                            <td className={`py-1.5 text-right tabular-nums ${icClass(d.meanIC)}`}>
                              {num(d.meanIC, 4)}
                            </td>
                            <td className="py-1.5 text-right tabular-nums text-fs-muted">
                              {ratio == null ? "—" : `${(ratio * 100).toFixed(0)}%`}
                            </td>
                            <td className="py-1.5 text-right tabular-nums text-fs-text">
                              {num(d.ir, 3)}
                            </td>
                            <td className="py-1.5 text-right tabular-nums text-fs-muted">
                              {pct(d.hitRate, 1)}
                            </td>
                            <td className="py-1.5 text-right tabular-nums text-fs-muted">{d.n}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <p className="mt-2 text-xs text-fs-muted">
                    衰减慢（3/6 月 IC 仍接近 1 月）说明信号寿命长，月频调仓多付的换手成本大概率
                    买不到额外收益，可考虑季频；衰减快则必须高频调仓。
                    注意 horizon&gt;1 的收益窗口互相重叠，IR 被自相关放大，只可横向比形状，
                    <span className="text-fs-text">{tr("不能当显著性用")}</span>。
                  </p>
                </div>
              ) : null}
            </section>
          ) : null}

          {/* 相关热力图 */}
          {report.correlation.factorKeys.length >= 2 ? (
            <section className="mb-5 rounded-lg border border-fs-border p-4">
              <h2 className="mb-2 text-sm font-medium text-fs-text">{tr("因子截面相关（时间平均 Pearson）")}</h2>
              <div className="overflow-x-auto">
                <table className="text-xs">
                  <thead>
                    <tr>
                      <th className="p-1" />
                      {report.correlation.factorKeys.map((k) => {
                        const def = report.factors.find((f) => f.factorKey === k);
                        return (
                          <th key={k} className="p-1 text-fs-muted" title={k}>
                            {def?.nameZh ?? k}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {report.correlation.matrix.map((row, i) => (
                      <tr key={report.correlation.factorKeys[i]}>
                        <th className="whitespace-nowrap p-1 text-right text-fs-muted">
                          {report.factors.find((f) => f.factorKey === report.correlation.factorKeys[i])?.nameZh ??
                            report.correlation.factorKeys[i]}
                        </th>
                        {row.map((v, j) => (
                          <td
                            key={j}
                            className="p-1 text-center tabular-nums"
                            style={{ background: divergingColor(v, 1), color: onColorInk(v, 1) }}
                            title={v == null ? "—" : v.toFixed(2)}
                          >
                            {v == null ? "—" : v.toFixed(2)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-fs-muted">{tr("红=正相关（因子冗余）· 蓝=负相关 · 灰≈无关。构建复合策略时避免高正相关因子叠加。")}</p>
            </section>
          ) : null}
        </>
      ) : (
        <div className="rounded-lg border border-dashed border-fs-border px-4 py-10 text-center text-sm text-fs-muted">{tr("选择因子后点击「运行研究」查看 IC/IR、分层与相关性。")}</div>
      )}
    </div>
  );
}
