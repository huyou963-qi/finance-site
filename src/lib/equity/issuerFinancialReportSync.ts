import { prisma } from "@/lib/prisma";
import { disclosureDays, isSecMissingIndexError } from "./dailyDisclosurePolicy";
import { fetchSecDailyIndex } from "./secEdgar";
import { fetchSecCompanyFacts } from "./secFundamentals";
import { extractIssuerReports, ISSUER_DISCLOSURE_FORMS, isReportForm, type IssuerReport } from "./issuerFinancialReports";
import { writeIssuerReports } from "./issuerFinancialReportStore";
import { fetchOriginalIssuerReports } from "./issuerReportOriginal";

const asDate = (day: string) => new Date(day + "T00:00:00Z");
const day = 86_400_000;

/** Runs under the shared disclosures advisory lock. Distinguishes transient fetch failures from untagged filings. */
export async function syncIssuerFinancialReports(through?: string, days = 7) {
  const registered = await prisma.$queryRaw<Array<{cik:bigint; domesticAnnual:boolean; domesticQuarterly:boolean}>>`
    SELECT cik, bool_or(form IN ('10-K','10-K/A')) AS "domesticAnnual",
      bool_or(form IN ('10-K','10-K/A','10-Q','10-Q/A')) AS "domesticQuarterly"
    FROM mds.issuer_financial_report GROUP BY cik
  `;
  const summary = { issuers:registered.length, newVersions:0, updatedFilings:0, retried:0, unstructured:0, failed:0 };
  if (!registered.length) return summary;
  const policy = new Map(registered.map(row => [row.cik.toString(),row]));
  const deadline = Date.now() + 6 * 60_000;
  let successfulIndexDays = 0;
  const indexErrors: Array<{ date: string; error: unknown }> = [];
  for (const date of disclosureDays(new Date(),days,through)) {
    if (Date.now() > deadline) break;
    if ([0,6].includes(asDate(date).getUTCDay())) continue;
    try {
      const filings = (await fetchSecDailyIndex(date,ISSUER_DISCLOSURE_FORMS)).filter(row => {
        const issuer = policy.get(String(Number(row.cik)));
        return issuer && isReportForm(row.form,issuer.domesticAnnual,issuer.domesticQuarterly);
      });
      if (filings.length) await prisma.issuerFinancialRefresh.createMany({skipDuplicates:true,data:filings.map(row => ({
        cik:BigInt(row.cik), accession:row.accession, form:row.form, filedAt:asDate(row.filedAt), nextAttemptAt:new Date(),
      }))});
      successfulIndexDays++;
    } catch (error) {
      indexErrors.push({ date, error });
    }
  }
  for (const { date, error } of indexErrors) {
    if (!isSecMissingIndexError(error, date, successfulIndexDays > 0)) {
      summary.failed++;
      console.warn("[issuer report index]",date,error instanceof Error ? error.message : String(error));
    }
  }
  const jobs = await prisma.issuerFinancialRefresh.findMany({where:{nextAttemptAt:{lte:new Date()}},
    orderBy:[{nextAttemptAt:"asc"},{filedAt:"desc"},{accession:"asc"}],take:60});
  const byIssuer = new Map<bigint,typeof jobs>();
  for (const job of jobs) {
    const group = byIssuer.get(job.cik) ?? [];
    group.push(job); byIssuer.set(job.cik,group);
  }
  for (const [cik,issuerJobs] of byIssuer) {
    if (Date.now() > deadline) break;
    const asOf = new Date().toISOString().slice(0,10);
    let available: IssuerReport[] = [];
    let downloadFailed = false;
    try {
      const facts = await fetchSecCompanyFacts(cik.toString(),{timeoutMs:14_000});
      if (Number((facts as {cik?:number})?.cik) !== Number(cik)) throw new Error("Company Facts CIK mismatch");
      const issuer = policy.get(cik.toString());
      available = extractIssuerReports(facts,{asOf,allowDomesticAnnual:issuer?.domesticAnnual,allowDomesticQuarterly:issuer?.domesticQuarterly});
    } catch (error) {
      downloadFailed = !(error instanceof Error && error.message === "SEC HTTP 404");
    }
    for (const job of issuerJobs) {
      if (Date.now() > deadline) break;
      const where = {cik_accession:{cik,accession:job.accession}};
      let reports = available.filter(row => row.accession === job.accession);
      let failed = downloadFailed;
      const filed = job.filedAt.toISOString().slice(0,10);
      const contemporary = (row: IssuerReport) => Date.parse(filed) - Date.parse(row.end) <= 215 * day;
      if (!reports.some(contemporary)) {
        try {
          const original = await fetchOriginalIssuerReports(Number(cik),{accession:job.accession,form:job.form,filedAt:filed});
          const byPeriod = new Map(reports.map(row => [[row.frequency,row.start,row.end].join("|"),row]));
          for (const row of original) byPeriod.set([row.frequency,row.start,row.end].join("|"),row);
          reports = [...byPeriod.values()];
        } catch (error) {
          failed ||= !(error instanceof Error && error.message === "SEC HTTP 404");
        }
      }
      if (reports.length) summary.newVersions += await writeIssuerReports(reports);
      if (reports.some(contemporary)) {
        await prisma.issuerFinancialRefresh.update({where,data:{result:"complete",nextAttemptAt:null}});
        summary.updatedFilings++;
        continue;
      }
      const attempts = job.attempts + 1;
      if (!failed && attempts >= 4) {
        await prisma.issuerFinancialRefresh.update({where,data:{attempts,result:"unstructured",nextAttemptAt:null}});
        summary.unstructured++;
      } else {
        await prisma.issuerFinancialRefresh.update({where,data:{attempts,result:failed?"fetch-failed":"waiting-xbrl",
          nextAttemptAt:new Date(Date.now() + Math.min(2 ** (attempts - 1),7) * day)}});
        summary.retried++;
        if (failed) summary.failed++;
      }
    }
  }
  return summary;
}
