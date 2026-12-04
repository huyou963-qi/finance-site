import { readFile } from "node:fs/promises";
import { prisma } from "../../src/lib/prisma";
import { evaluateNfpCandidates, type AdpIndustryObservation } from "../../src/lib/forecast/usNfp/evaluation";
import { loadNfpVintage, loadUsNfpNowcastInputs } from "../../src/lib/forecast/usNfp/inputs";

async function main() {
  const now = new Date();
  const path = process.argv[2];
  const rows: unknown = path ? JSON.parse(await readFile(path, "utf8")) : [];
  if (!Array.isArray(rows) || rows.some((row) =>
    !row || typeof row.month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(row.month)
    || typeof row.asOf !== "string" || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(row.asOf)
    || !Number.isFinite(Date.parse(row.asOf)) || Date.parse(row.asOf) > +now
    || !Number.isFinite(row.manufacturing) || (row.pulse != null && !Number.isFinite(row.pulse))
  )) throw new Error("Expected ADP manufacturing and optional Pulse as timestamped observations in thousands of jobs");
  const adp: AdpIndustryObservation[] = rows.map((row) => ({ ...row, asOf: new Date(row.asOf).toISOString() }));
  const [inputs, privatePayrolls, government, manufacturing, consensus] = await Promise.all([
    loadUsNfpNowcastInputs(now), loadNfpVintage("USPRIV", now), loadNfpVintage("USGOVT", now), loadNfpVintage("MANEMP", now),
    prisma.nfpConsensusObservation.findMany({ orderBy: [{ observedAt: "desc" }, { source: "asc" }] }),
  ]);
  console.log(JSON.stringify(evaluateNfpCandidates(inputs, {
    privatePayrolls: privatePayrolls.ledger, government: government.ledger, manufacturing: manufacturing.ledger,
  }, adp, consensus.map((row) => ({
    month: row.targetMonth.toISOString().slice(0, 10), asOf: row.observedAt.toISOString(), value: row.value,
  }))), null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
