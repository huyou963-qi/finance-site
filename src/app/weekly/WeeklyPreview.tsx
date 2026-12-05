import { Link } from "@/i18n/navigation";
import { ReadFullResearch } from "@/components/research/ReadFullResearch";
import { PreviewUsage } from "@/components/research/PreviewUsage";
import { WeeklyMarkdown } from "@/components/weekly/WeeklyMarkdown";
import { getWeeklyReportByDate, getWeeklyReportById, listWeeklyReports } from "@/lib/data/weeklyReports";
import { PUBLIC_WEEKLY_SAMPLE_DATE, weeklyPercentMoves, weeklyTakeaways } from "@/lib/research/preview";
import { getTranslations } from "next-intl/server";

export async function WeeklyPreview({ reportId, guest }: { reportId?: string; guest: boolean }) {
  const previewText = await getTranslations("researchPreview");
  const [{ reports }, sample] = await Promise.all([
    listWeeklyReports({ limit: 12 }),
    getWeeklyReportByDate(PUBLIC_WEEKLY_SAMPLE_DATE),
  ]);
  const id = reportId && /^[a-zA-Z0-9_-]{1,100}$/.test(reportId) ? reportId : undefined;
  const report = (id && id === sample?.id ? sample : id ? await getWeeklyReportById(id) : null)
    ?? (reports[0] ? await getWeeklyReportById(reports[0].id) : null);
  if (!report) return <p className="p-8 text-fs-muted">{previewText("noReports")}</p>;

  const isSample = report.id === sample?.id;
  const path = `/weekly?report=${report.id}`;
  const takeaways = weeklyTakeaways(report.bodyMarkdown, report.meta.summaryOneLiner);
  const moves = weeklyPercentMoves(report.meta.kpis);
  const scale = Math.max(0.01, ...moves.map(move => Math.abs(move.value)));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-fs-bg px-4 py-5 sm:px-6 sm:py-10">
      <main className="mx-auto max-w-4xl">
        <PreviewUsage key={report.id} kind="weekly" />
        <p className="text-sm text-fs-muted">{previewText(isSample ? "sample" : "weekly")} · <time dateTime={report.weekEnding}>{report.weekEnding}</time></p>
        <h1 className="mt-2 text-2xl font-semibold leading-tight text-fs-text sm:text-4xl">{report.meta.title}</h1>
        <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-6 text-fs-secondary sm:text-base">
          {takeaways.map(takeaway => <li key={takeaway}>{takeaway}</li>)}
        </ul>
        {moves.length > 0 ? (
          <figure className="mt-5 rounded-xl border border-fs-border p-4">
            <figcaption className="mb-3 text-sm font-semibold">{previewText("weeklyMoves")}</figcaption>
            <ul className="space-y-2">
              {moves.map(move => (
                <li key={move.label} className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-2 text-sm">
                  <span>{move.label}</span>
                  <span aria-hidden className="h-2 rounded-full bg-fs-elevated">
                    <span className={`block h-full rounded-full ${move.value < 0 ? "bg-fs-negative" : "bg-fs-accent"}`} style={{ width: `${100 * Math.abs(move.value) / scale}%` }} />
                  </span>
                  <span className="tabular-nums">{move.delta}</span>
                </li>
              ))}
            </ul>
          </figure>
        ) : (
          <dl className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {report.meta.kpis.slice(0, 6).map(kpi => <div key={kpi.label} className="rounded-lg border border-fs-border p-3 text-sm"><dt>{kpi.label}</dt><dd className="mt-1 font-medium">{kpi.value} · {kpi.delta}</dd></div>)}
          </dl>
        )}
        {sample && !isSample && <Link href={`/weekly?report=${sample.id}`} className="mt-4 inline-block text-sm text-fs-accent-text underline">{previewText("readSample")}</Link>}
        {isSample && <div className="mt-6"><WeeklyMarkdown content={report.bodyMarkdown} /></div>}
        {!isSample && <ReadFullResearch path={path} guest={guest} kind="weekly" />}
        {isSample && reports[0] && reports[0].id !== report.id && <Link href={`/weekly?report=${reports[0].id}`} className="mt-5 inline-block text-sm text-fs-accent-text underline">{previewText("seeLatest")}</Link>}
        <nav className="mt-8 border-t border-fs-border pt-4" aria-label={previewText("weeklyArchive")}>
          <h2 className="text-sm font-semibold">{previewText("weeklyArchive")}</h2>
          <ul className="mt-2 space-y-2 text-sm">
            {reports.map(item => <li key={item.id}><Link href={`/weekly?report=${item.id}`} aria-current={item.id === report.id ? "page" : undefined} className="inline-block py-1 text-fs-accent-text hover:underline"><time dateTime={item.weekEnding} className="mr-2 tabular-nums text-fs-muted">{item.weekEnding}</time>{item.meta.title}</Link></li>)}
          </ul>
        </nav>
      </main>
    </div>
  );
}
