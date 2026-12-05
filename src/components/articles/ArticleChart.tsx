"use client";

import React, { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { macroPayloadToChartOption } from "@/lib/macroChartOption";
import type { ChartData } from "@/lib/market/charts";
import type { StoredChartReference } from "@/lib/market/attach";
import { useLocale, useTranslations } from "next-intl";
import { localizeHref } from "@/i18n/locales";
import { researchAuthHref } from "@/lib/auth/researchReturn";
import { trackResearch } from "@/components/research/PreviewUsage";
import { useTr } from "@/i18n/TextProvider";
const ReactECharts = dynamic(() => import("echarts-for-react"), { ssr: false });
type Response = { data: ChartData; renderMode: "live" | "snapshot"; dataCutoff: string | null; capturedAt: string; displayOptions: StoredChartReference["displayOptions"] };

type DateRange = { startDate: string; endDate: string };

export function ArticleChart({ referenceId, chartId, bookmarkPath, initialRange }: {
  referenceId?: string; chartId?: string; bookmarkPath?: string; initialRange?: DateRange;
}) {
  const tr = useTr();
  const previewText = useTranslations("researchPreview");
  const locale = useLocale();
  const [saving, setSaving] = useState(false);
  const [bookmarkStatus, setBookmarkStatus] = useState<"saved" | "error" | null>(null);
  const [result, setResult] = useState<Response | null>(null), [error, setError] = useState("");
  const [range, setRange] = useState<DateRange | null>(initialRange ?? null);
  const [start, setStart] = useState(""), [end, setEnd] = useState("");
  const [loading, setLoading] = useState(true), [retry, setRetry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true); setError("");
    const params = range ? `?${new URLSearchParams(range)}` : "";
    fetch(`/api/article-charts/${encodeURIComponent(referenceId ?? chartId ?? "")}${params}`, { signal: abort.signal, cache: "no-store" })
      .then(async r => { const body = await r.json(); if (!r.ok) throw new Error(body.error ?? tr("图表加载失败")); return body as Response; })
      .then(data => { if (abort.signal.aborted) return; setResult(data); setStart(range?.startDate ?? data.data.displayStartDate); setEnd(range?.endDate ?? data.data.displayEndDate); })
      .catch(e => { if (!abort.signal.aborted) { setError(e.message); setResult(null); } })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [referenceId, chartId, range, retry, tr]);
  const data = result?.data;
  const option = data ? macroPayloadToChartOption({ categories: data.categories, series: data.series }, { compact: true, seriesVisualMap: data.visualMap, displayConfig: data.displayConfig, slotIndex: data.slot }) : null;
  if (option && data) {
    option.tooltip = { trigger: "axis", renderMode: "richText", confine: true };
    option.dataZoom = [{ type: "inside", filterMode: "none", zoomOnMouseWheel: false }, { type: "slider", bottom: 8, height: 18 }];
    if (!Array.isArray(option.legend)) option.legend = { ...option.legend, type: "scroll", top: undefined, bottom: 34 };
    if (!Array.isArray(option.grid)) option.grid = { ...option.grid, bottom: 110 };
    if (Array.isArray(option.yAxis)) option.yAxis = option.yAxis.map((axis, i) => ({ ...axis, name: [...new Set(data.series.filter(s => (data.visualMap[s.key]?.axis === "right" ? 1 : 0) === i).map(s => s.unit ?? tr("单位未知")))].join(" / "), nameTextStyle: { fontSize: 10 } }));
  }
  async function saveChart() {
    if (!bookmarkPath || !data) return;
    const url = localizeHref(`${bookmarkPath}?${new URLSearchParams({ startDate: data.displayStartDate, endDate: data.displayEndDate })}`, locale);
    setSaving(true);
    setBookmarkStatus(null);
    try {
      const response = await fetch("/api/tools/bookmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: data.title, url }),
      });
      if (response.status === 401) {
        window.location.assign(localizeHref(researchAuthHref(url), locale));
        return;
      }
      if (!response.ok) throw new Error();
      setBookmarkStatus("saved");
      trackResearch("chart_saved", "chart");
    } catch {
      setBookmarkStatus("error");
    } finally {
      setSaving(false);
    }
  }

  return <figure className="not-prose my-6 w-full min-w-0 overflow-hidden rounded-lg border border-fs-border bg-fs-elevated p-3 sm:p-4" data-gekko-chart={referenceId ?? chartId}>
    <figcaption className="mb-2 break-words text-sm font-semibold">{data?.title ?? tr("GekkoTech 交互图表")}</figcaption>
    {loading ? <p role="status" className="py-14 text-center text-sm text-fs-muted">{tr("正在加载图表…")}</p> : error ? <div role="alert" className="py-8 text-sm text-fs-muted"><p>{error}{tr("。文章其余内容仍可阅读。")}</p><button type="button" onClick={() => setRetry(n => n + 1)} className="mt-3 rounded border border-fs-border px-3 py-2">{tr("重试图表")}</button><a href="/macro" className="ml-4 underline">{tr("打开宏观数据")}</a></div> : data && result && <>
      <p className="mb-2 text-xs text-fs-muted">{result.renderMode === "live" ? tr("实时引用 · 正文数值不会自动修改") : tr("历史快照 · 数据可见截止 {v0}", { v0: result.dataCutoff ?? result.capturedAt })} {tr("· 数据区间")} {data.categories[0] ?? tr("无")} {tr("至")} {data.categories.at(-1) ?? tr("无")}</p>
      {result.displayOptions.allowTimeRangeChange && <form className="mb-3 flex flex-wrap items-end gap-2 text-xs" onSubmit={e => { e.preventDefault(); const fields = new FormData(e.currentTarget); const startDate = String(fields.get("startDate") ?? ""), endDate = String(fields.get("endDate") ?? ""); if (startDate && endDate && startDate <= endDate) { setRange({ startDate, endDate }); setBookmarkStatus(null); } }}>
        <label className="flex min-w-0 flex-col gap-1">{tr("开始日期")}<input name="startDate" aria-label={tr("开始日期")} type="date" value={start} max={end} required onChange={e => setStart(e.target.value)} className="min-w-0 rounded border border-fs-border bg-fs-bg p-2" /></label>
        <label className="flex min-w-0 flex-col gap-1">{tr("结束日期")}<input name="endDate" aria-label={tr("结束日期")} type="date" value={end} min={start} required onChange={e => setEnd(e.target.value)} className="min-w-0 rounded border border-fs-border bg-fs-bg p-2" /></label>
        <button className="rounded border border-fs-border px-3 py-2" type="submit">{tr("查看区间")}</button>
      </form>}
      {data.series.some(s => s.data.some(v => v != null)) ? <div className="w-full min-w-0" style={{ height: `clamp(300px, 65vh, ${result.displayOptions.height}px)` }}><ReactECharts option={option!} style={{ height: "100%", width: "100%" }} notMerge /></div> : <p className="py-8 text-sm">{tr("该区间无可用数据；快照模式只能查看捕获时保存的范围。")}</p>}
      {bookmarkPath && <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void saveChart()} disabled={saving} className="rounded border border-fs-border px-3 py-2 text-sm">{previewText("saveChart")}</button>
        {bookmarkStatus && <p role="status" className="text-sm text-fs-muted">{previewText(bookmarkStatus === "saved" ? "chartSaved" : "chartSaveError")}</p>}
      </div>}
      <p className="mt-2 text-xs text-fs-muted">{tr("点击图例切换序列；触摸或悬停查看数值。缺失日期不插值。")}</p>
      {data.formulas.map(f => <p key={f} className="mt-2 break-words text-xs text-fs-muted">{tr("计算：")}{f}</p>)}
      {result.displayOptions.showLastUpdated && <p className="mt-2 text-xs text-fs-muted">{tr("最后记录的数据更新时间：")}{data.lastUpdatedAt ?? tr("未知")} {tr("· 查询时间：")}{data.retrievedAt}</p>}
      {result.displayOptions.showSource && <ul className="mt-2 space-y-1 text-xs text-fs-muted">{data.sources.map(s => <li key={s.indicatorId} className="break-words">{s.sourceUrl ? <a href={s.sourceUrl} rel="noopener noreferrer" target="_blank" className="underline">{s.name}</a> : s.name} · {String(s.provider ?? tr("来源未知"))} · {s.unit ?? tr("单位未知")} · {s.location ?? tr("地区未知")} · {s.instrumentType}</li>)}</ul>}
    </>}
  </figure>;
}
