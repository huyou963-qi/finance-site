import { readFile } from "node:fs/promises";
import { prisma } from "../../src/lib/prisma";
import { loadNfpVintage } from "../../src/lib/forecast/usNfp/inputs";
import { firstRelease } from "../../src/lib/forecast/usNfp/model";
import { getNfpRelease } from "../../src/lib/forecast/usNfp/releases";

async function main() {
  const path = process.argv[2];
  if (!path) throw new Error("Usage: npm run data:import-nfp-consensus -- file.json");
  const sourceRows: unknown = JSON.parse(await readFile(path, "utf8"));
  if (!Array.isArray(sourceRows) || !sourceRows.length) throw new Error("Expected an array of licensed consensus observations");
  const now = new Date();
  const { ledger } = await loadNfpVintage("PAYEMS", now);
  const rows = await Promise.all(sourceRows.map(async (row) => {
    if (!row || typeof row.month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(row.month)
        || typeof row.asOf !== "string" || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(row.asOf)
        || !Number.isFinite(row.value) || typeof row.source !== "string" || !row.source.trim()
        || typeof row.url !== "string" || new URL(row.url).protocol !== "https:") {
      throw new Error("Each row requires month, timezone-qualified asOf, value in thousands, source and HTTPS URL");
    }
    const observedAt = new Date(row.asOf);
    const schedule = await getNfpRelease(row.month);
    const vintage = firstRelease(ledger, row.month);
    const cutoff = schedule?.releaseAt ?? (vintage ? new Date(vintage.at) : null);
    if (!cutoff || !Number.isFinite(+observedAt) || observedAt > now || observedAt >= cutoff) {
      throw new Error(`[${row.month}] Observation must precede the official BLS release and be available now`);
    }
    return { targetMonth: new Date(row.month), observedAt, value: row.value as number, source: row.source.trim(), url: row.url };
  }));
  const result = await prisma.nfpConsensusObservation.createMany({ data: rows, skipDuplicates: true });
  console.log(`Imported ${result.count} consensus observations`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
