import { Prisma } from "@prisma/client";
import { prisma } from "../../src/lib/prisma";
import { verifiedIssuerCapex } from "../../src/lib/equity/issuerCapexEvidence";

const proof = Prisma.sql`
  SELECT * FROM jsonb_to_recordset(${JSON.stringify(verifiedIssuerCapex)}::jsonb)
  AS v(cik bigint, accession text, filed date, currency text, taxonomy text, start date, "end" date, ocf numeric, capex numeric)
`;
const sameReport = Prisma.sql`
  r.cik = v.cik AND r.accession = v.accession AND r.filed_at = v.filed
  AND r.currency = v.currency AND r.taxonomy = v.taxonomy
  AND r.period_start = v.start AND r.period_end = v."end"
  AND r.frequency = 'FY' AND r.form = '20-F'
`;

async function main() {
  const apply = process.argv.includes("--apply");
  const result = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
    const proofStatus = await tx.$queryRaw<Array<{ cik: bigint; end: string; status: string }>>`
      WITH proof AS (${proof})
      SELECT v.cik, v."end"::text AS "end", CASE
        WHEN r.cik IS NULL THEN 'report absent'
        WHEN (r.fields->>'ocf')::numeric IS DISTINCT FROM v.ocf THEN 'operating cash mismatch'
        WHEN r.fields->>'capex' IS NULL THEN 'missing capex'
        WHEN (r.fields->>'capex')::numeric = v.capex THEN 'already verified'
        ELSE 'reported capex differs'
      END AS status
      FROM proof v LEFT JOIN mds.issuer_financial_report r ON ${sameReport}
      ORDER BY v.cik, v."end", v.filed
    `;
    const changed = apply ? await tx.$executeRaw`
      WITH proof AS (${proof})
      UPDATE mds.issuer_financial_report r
      SET fields = jsonb_set(fields, '{capex}', to_jsonb(v.capex), true)
      FROM proof v
      WHERE ${sameReport} AND (r.fields->>'ocf')::numeric = v.ocf AND r.fields->>'capex' IS NULL
    ` : 0;
    return { apply, changed, proofStatus };
  });
  const counts: Record<string, number> = {};
  for (const row of result.proofStatus) counts[row.status] = (counts[row.status] ?? 0) + 1;
  console.log(JSON.stringify({ apply: result.apply, changed: result.changed, counts }));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
