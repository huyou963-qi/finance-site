/** Prepare a normalized, reviewable history package from the official SEC bulk archive. */
import { createWriteStream, readFileSync } from "node:fs";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import { openSecBulkArchive } from "../../src/lib/equity/secBulkArchive";
import { parseNasdaqSymbolDirectory } from "../../src/lib/equity/nasdaqSymbolDirectory";
import { isCommonEquityName } from "../../src/lib/equity/fundamentalsUniverse";
import { extractIssuerReports, hasRecentQuarterlyUsGaap } from "../../src/lib/equity/issuerFinancialReports";

const [archivePath, universePath, directory, output, asOf] = process.argv.slice(2);
const day = 86_400_000;

async function prepare() {
  if (!archivePath || !universePath || !directory || !output || !/^\d{4}-\d{2}-\d{2}$/.test(asOf ?? "")) {
    throw new Error("Usage: prepare-issuer-reports.ts <archive> <symbol,cik CSV> <directory> <output JSONL> <as-of date>");
  }
  const cutoff = new Date(Date.parse(asOf) - 550 * day).toISOString().slice(0,10);
  const qCutoff = new Date(Date.parse(asOf) - 457 * day).toISOString().slice(0,10);
  const source = ["nasdaqlisted.txt","otherlisted.txt"].map(file => parseNasdaqSymbolDirectory(readFileSync(join(directory,file),"utf8")));
  if (source.some(rows => rows.length < 3000)) throw new Error("Incomplete exchange lists");
  const listed = new Map(source.flat().map(row => [row.symbol,row]));
  const sec = JSON.parse(readFileSync(join(directory,"sec-tickers.json"),"utf8")) as { fields:string[]; data: Array<Array<string|number>> };
  const t = sec.fields.indexOf("ticker"), c = sec.fields.indexOf("cik");
  if (t < 0 || c < 0 || sec.data.length < 7000) throw new Error("Incomplete SEC identity list");
  const memberships = new Map<string, Set<number>>();
  for (const row of sec.data) {
    const ticker = String(row[t]).replace(".","-").toUpperCase();
    const known = memberships.get(ticker) ?? new Set<number>();
    known.add(Number(row[c])); memberships.set(ticker,known);
  }
  const byCik = new Map<number,string[]>();
  const counts: Record<string,number> = {};
  function count(status: string) { counts[status] = (counts[status] ?? 0) + 1; }
  const population = createInterface({ input: createReadStream(universePath), crlfDelay: Infinity });
  for await (const line of population) {
    if (line.replace(/^\uFEFF/, "") === "symbol,cik") continue;
    const [symbol, rawCik] = line.split(",") as [string,string];
    const cik = Number(rawCik), security = listed.get(symbol), identifiers = memberships.get(symbol);
    const depositary = security && /(?:\bAmerican (?:depository|depositary) (?:shares?|receipts?)\b|\bADSs?\s*$)/i.test(security.name)
      && !/\b(?:warrants?|rights?|preferred|notes?|debentures?)\b/i.test(security.name);
    if (!security || security.type === "ETF" || (!isCommonEquityName(security.name) && !depositary)) {
      count("listingExcludedCodes"); continue;
    }
    if (identifiers?.size !== 1 || !identifiers.has(cik)) { count("identityExcludedCodes"); continue; }
    const symbols = byCik.get(cik) ?? [];
    symbols.push(symbol); byCik.set(cik,symbols);
  }
  const archive = await openSecBulkArchive(archivePath);
  const result = createWriteStream(output, { flags: "wx" });
  const audit = createWriteStream(output + ".audit.jsonl", { flags: "wx" });
  async function write(stream: typeof result, item: object) {
    if (!stream.write(JSON.stringify(item) + "\n")) await once(stream, "drain");
  }
  try {
    for (const [cik,symbols] of byCik) {
      const key = String(cik);
      let status = "noCompanyFacts";
      if (archive.has(key)) {
        const facts = await archive.read(key);
        if (Number((facts as { cik?:number })?.cik) === cik) {
          const allowDomesticAnnual = !hasRecentQuarterlyUsGaap(facts,qCutoff,asOf);
          const reports = extractIssuerReports(facts,{asOf,allowDomesticAnnual});
          if (reports.some(report => report.end >= cutoff)) {
            await write(result,{cik,symbols,reports});
            await write(audit,{cik,symbols,status:"prepared", latest:reports.at(-1)?.end,
              periods:new Set(reports.map(r=>[r.start,r.end,r.frequency].join("|"))).size,
              frequencies:[...new Set(reports.map(r=>r.frequency))], forms:[...new Set(reports.map(r=>r.form))],
              currencies:[...new Set(reports.map(r=>r.currency))], versions:reports.length});
            count("prepared"); continue;
          }
          status = reports.length ? "stale" : "noVerifiedStructuredStatements";
        } else status = "archiveCikMismatch";
      }
      await write(audit,{cik,symbols,status}); count(status);
    }
  } finally {
    await archive.close();
    result.end(); audit.end();
    await Promise.all([once(result,"finish"),once(audit,"finish")]);
  }
  console.log(JSON.stringify({asOf,candidates:byCik.size,counts},null,2));
}
prepare().catch(error => { console.error(error); process.exitCode = 1; });
