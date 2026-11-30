import { prisma } from "@/lib/prisma";
import { secDocumentUrl } from "./secEdgar";
import { deriveIssuerReportMetrics, withVerifiedIssuerCapex, type IssuerReport, type ReportFields, type ReportFrequency } from "./issuerFinancialReports";

export type DisplayIssuerReport = {
  start: string; end: string; filed: string; frequency: ReportFrequency; currency: string;
  taxonomy: IssuerReport["taxonomy"]; form: string; sourceUrl: string; fields: ReportFields;
  metrics: ReturnType<typeof deriveIssuerReportMetrics>;
};

export function validIssuerCik(raw: string | number | null) {
  if (raw == null || !/^\d{1,10}$/.test(String(raw))) return null;
  const cik = Number(raw);
  return cik > 0 ? cik : null;
}

/** A constant statement and bound JSON payload keep bulk writes small and idempotent. */
export async function writeIssuerReports(rows: IssuerReport[]) {
  if (!rows.length) return 0;
  return prisma.$executeRaw`
    INSERT INTO mds.issuer_financial_report AS existing
      (cik, frequency, period_start, period_end, accession, filed_at, form, currency, taxonomy, fields)
    SELECT cik, frequency, start::date, "end"::date, accession, filed::date, form, currency, taxonomy, fields
    FROM jsonb_to_recordset(${JSON.stringify(rows.map(withVerifiedIssuerCapex))}::jsonb)
      AS report(cik bigint, frequency text, start text, "end" text, accession text, filed text, form text,
        currency text, taxonomy text, fields jsonb)
    ON CONFLICT (cik, frequency, period_start, period_end, accession) DO UPDATE SET
      (filed_at, form, currency, taxonomy, fields) =
      (EXCLUDED.filed_at, EXCLUDED.form, EXCLUDED.currency, EXCLUDED.taxonomy, CASE
        WHEN (existing.filed_at, existing.form, existing.currency, existing.taxonomy)
           = (EXCLUDED.filed_at, EXCLUDED.form, EXCLUDED.currency, EXCLUDED.taxonomy)
        THEN existing.fields || EXCLUDED.fields ELSE EXCLUDED.fields END)
    WHERE (existing.filed_at, existing.form, existing.currency, existing.taxonomy, existing.fields)
      IS DISTINCT FROM (EXCLUDED.filed_at, EXCLUDED.form, EXCLUDED.currency, EXCLUDED.taxonomy, CASE
        WHEN (existing.filed_at, existing.form, existing.currency, existing.taxonomy)
           = (EXCLUDED.filed_at, EXCLUDED.form, EXCLUDED.currency, EXCLUDED.taxonomy)
        THEN existing.fields || EXCLUDED.fields ELSE EXCLUDED.fields END)
  `;
}

/** Latest complete version per duration and reporting date. Retain the other versions in storage. */
export async function readIssuerReports(rawCik: string | null): Promise<DisplayIssuerReport[]> {
  const cik = validIssuerCik(rawCik);
  if (cik == null) return [];
  const rows = await prisma.$queryRaw<Array<Omit<DisplayIssuerReport,"sourceUrl" | "metrics"> & { accession: string }>>`
    SELECT frequency, period_start::text AS start, period_end::text AS "end", filed_at::text AS filed,
      accession, form, currency, taxonomy, fields
    FROM (
      SELECT DISTINCT ON (frequency, period_end) *
      FROM mds.issuer_financial_report WHERE cik = ${BigInt(cik)}
      ORDER BY frequency, period_end DESC, filed_at DESC, accession DESC, period_start DESC
    ) latest
    ORDER BY period_end, frequency
  `;
  return rows.map(({accession, ...row}) => ({
    ...row,
    sourceUrl: secDocumentUrl(String(cik),accession,null),
    metrics: deriveIssuerReportMetrics(row.fields),
  }));
}
