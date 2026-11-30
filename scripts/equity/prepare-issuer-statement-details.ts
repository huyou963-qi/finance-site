/** Audit existing production versions against a local SEC Company Facts archive. */
import { createReadStream, createWriteStream } from "node:fs";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { openSecBulkArchive } from "../../src/lib/equity/secBulkArchive";
import { enrichIssuerReportFacts } from "../../src/lib/equity/issuerStatementFacts";
import type { IssuerReport } from "../../src/lib/equity/issuerFinancialReports";

const [archivePath, exportedVersions, output] = process.argv.slice(2);
async function main() {
  if (!archivePath || !exportedVersions || !output) throw new Error("Usage: <companyfacts.zip> <exported issuer versions JSONL> <patch JSONL>");
  const grouped = new Map<number, IssuerReport[]>();
  const incoming = createInterface({input:createReadStream(exportedVersions),crlfDelay:Infinity});
  for await (const line of incoming) {
    if (!line.trim()) continue;
    const row = JSON.parse(line.replace(/^\uFEFF/,"")) as IssuerReport;
    if (!Number.isSafeInteger(row.cik) || row.cik < 1 || !row.fields) throw new Error("Invalid production version");
    const rows = grouped.get(row.cik) ?? [];
    rows.push(row);
    grouped.set(row.cik, rows);
  }
  if (!grouped.size) throw new Error("Production snapshot is empty");
  const archive = await openSecBulkArchive(archivePath);
  const stream = createWriteStream(output,{flags:"wx"});
  const codes = new Map<string,number>();
  let issuers=0, versions=0, fields=0, noArchive=0;
  try {
    for (const [cik, rows] of grouped) {
      if (!archive.has(String(cik))) { noArchive++; continue; }
      const source = await archive.read(String(cik));
      const updated = enrichIssuerReportFacts(source,rows);
      let touched = false;
      for (let i=0;i<rows.length;i++) {
        const { fields: old, ...key } = rows[i];
        const add = Object.fromEntries(Object.entries(updated[i].fields).filter(([code,value]) => old[code] == null && value != null));
        if (!Object.keys(add).length) continue;
        if (!stream.write(JSON.stringify({...key, add})+"\n")) await once(stream,"drain");
        for (const code of Object.keys(add)) codes.set(code,(codes.get(code) ?? 0)+1);
        touched=true;
        versions++;
        fields+=Object.keys(add).length;
      }
      if (touched) issuers++;
    }
  } finally { await archive.close(); stream.end(); await once(stream,"finish"); }
  console.log(JSON.stringify({cohort:grouped.size,issuers,versions,fields,noArchive,byCode:Object.fromEntries(codes)},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
