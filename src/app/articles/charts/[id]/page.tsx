import { ArticleChart } from "@/components/articles/ArticleChart";
import { parseChartRouteId } from "@/lib/market/schema";
import { notFound } from "next/navigation";
import { researchReturnPath } from "@/lib/auth/researchReturn";
import { PUBLIC_RESEARCH_CHART_ID } from "@/lib/research/preview";
import { PreviewUsage } from "@/components/research/PreviewUsage";
import { getServerTr } from "@/i18n/serverText";
export async function generateMetadata() {
  const tr = await getServerTr();
  return { title: tr("系统图表预览"), robots: { index: false, follow: false } };
}
export default async function ChartPreview({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ startDate?: string; endDate?: string }>;
}) {
  const tr = await getServerTr();
  const chartId = parseChartRouteId((await params).id);
  if (!chartId) notFound();
  const bookmarkPath = `/articles/charts/${encodeURIComponent(chartId)}`;
  const { startDate, endDate } = await searchParams;
  const rangePath = startDate && endDate && researchReturnPath(`${bookmarkPath}?${new URLSearchParams({ startDate, endDate })}`);
  const initialRange = rangePath && rangePath.includes("?") && startDate && endDate ? { startDate, endDate } : undefined;
  return <main className="mx-auto w-full max-w-4xl px-4 py-6"><a className="text-sm underline" href="/macro">{tr("返回宏观数据")}</a>{chartId === PUBLIC_RESEARCH_CHART_ID && <PreviewUsage kind="chart" />}<ArticleChart chartId={chartId} bookmarkPath={bookmarkPath} initialRange={initialRange} /></main>;
}
